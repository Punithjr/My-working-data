'use strict';

const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } = require('node:crypto');
const JSZip = require('jszip');
const { verifiedFiles } = require('./backup.cjs');

const MAGIC = Buffer.from('BEO-GMAIL-1');
const MAX_ARCHIVE_BYTES = 18 * 1024 * 1024;
const MAX_SOURCE_BYTES = 80 * 1024 * 1024;
const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const MANIFEST = 'backup-manifest.json';

function seal(bytes, password) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(password, salt, 32), iv);
  cipher.setAAD(MAGIC);
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), ciphertext]);
}

function unseal(bytes, password) {
  const offset = MAGIC.length;
  if (bytes.length <= offset + 44 || !bytes.subarray(0, offset).equals(MAGIC)) throw new Error('Invalid encrypted backup');
  const salt = bytes.subarray(offset, offset + 16);
  const iv = bytes.subarray(offset + 16, offset + 28);
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(password, salt, 32), iv);
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(bytes.subarray(offset + 28, offset + 44));
  return Buffer.concat([decipher.update(bytes.subarray(offset + 44)), decipher.final()]);
}

async function archiveBackup(folder, password) {
  const records = verifiedFiles(folder);
  const zip = new JSZip();
  let total = 0;
  for (const [relative, expected] of records) {
    const file = path.join(folder, relative);
    total += (await fs.stat(file)).size;
    if (total > MAX_SOURCE_BYTES) throw new Error('Backup is too large for the Gmail export');
    const bytes = await fs.readFile(file);
    if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('Backup changed while being packaged');
    zip.file(relative.split(path.sep).join('/'), bytes, { createFolders: false });
  }
  zip.file(MANIFEST, JSON.stringify({ version: 1, files: Array.from(records, ([relative, sha256]) => ({ path: relative, sha256 })) }));
  const sealed = seal(await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), password);
  if (sealed.length > MAX_ARCHIVE_BYTES) throw new Error('Encrypted backup exceeds the Gmail export size limit');
  return sealed;
}

async function recoverBackup(file, destination, password) {
  if ((await fs.stat(file)).size > MAX_ARCHIVE_BYTES) throw new Error('Encrypted backup exceeds the supported size');
  const zip = await JSZip.loadAsync(unseal(await fs.readFile(file), password));
  const folder = path.resolve(destination);
  const temporary = await fs.mkdtemp(folder + '.partial-');
  try {
    let total = 0;
    for (const entry of Object.values(zip.files)) {
      const parts = entry.name.split('/');
      if (entry.dir || entry.unsafeOriginalName !== entry.name ||
          parts.some(part => !part || part === '..' || part === '.' || /[\\:]/.test(part))) {
        throw new Error('Invalid path in encrypted backup');
      }
      const file = path.join(temporary, ...parts);
      await fs.mkdir(path.dirname(file), { recursive: true });
      const data = await entry.async('nodebuffer');
      total += data.length;
      if (total > MAX_SOURCE_BYTES + 1024 * 1024) throw new Error('Unpacked backup exceeds the supported size');
      await fs.writeFile(file, data, { flag: 'wx' });
    }
    verifiedFiles(temporary);
    try {
      await fs.lstat(folder);
      throw new Error('Choose a new recovery destination');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await fs.rename(temporary, folder);
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

async function googleRequest(url, options) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error('Google API request failed (HTTP ' + response.status + ')');
  return response.json();
}

async function authorize(client, email) {
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  let finish;
  const codePromise = new Promise(resolve => { finish = resolve; });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname !== '/oauth2callback' || url.searchParams.get('state') !== state) {
      res.writeHead(404).end();
      return;
    }
    const code = url.searchParams.get('code');
    res.writeHead(code ? 200 : 400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
      .end('Return to the E-Office backup window.');
    finish(code);
  });
  let timeout;
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const redirect = 'http://127.0.0.1:' + server.address().port + '/oauth2callback';
    const login = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    login.search = new URLSearchParams({
      client_id: client.client_id, redirect_uri: redirect, response_type: 'code',
      scope: 'openid email ' + GMAIL_SCOPE, login_hint: email, state,
      code_challenge_method: 'S256',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    console.log('Open this Google sign-in link in your browser:\n' + login);
    timeout = setTimeout(() => finish(null), 180000);
    const code = await codePromise;
    if (!code) throw new Error('Google authorization was declined or expired');
    const body = new URLSearchParams({
      code, client_id: client.client_id, client_secret: client.client_secret,
      redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier,
    });
    const token = await googleRequest('https://oauth2.googleapis.com/token', { method: 'POST', body });
    if (!token.access_token) throw new Error('Google returned no access token');
    return token.access_token;
  } finally {
    clearTimeout(timeout);
    server.closeAllConnections();
    server.close();
  }
}

async function sendToSameAccount(token, email, attachment, request = googleRequest) {
  const headers = { Authorization: 'Bearer ' + token };
  const identity = await request('https://openidconnect.googleapis.com/v1/userinfo', { headers });
  if (identity.email_verified !== true || identity.email?.toLowerCase() !== email) {
    throw new Error('Select the Gmail account configured as your E-Office caseworker login');
  }
  const boundary = 'beo-' + randomBytes(12).toString('hex');
  const base64 = attachment.toString('base64').match(/.{1,76}/g).join('\r\n');
  const message = [
    'From: ' + email, 'To: ' + email, 'Subject: E-Office encrypted backup',
    'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="' + boundary + '"', '',
    '--' + boundary, 'Content-Type: text/plain; charset=UTF-8', '',
    'This attachment contains an encrypted E-Office backup. Keep the recovery passphrase separately.', '',
    '--' + boundary, 'Content-Type: application/octet-stream; name="OfficeData.beobackup"',
    'Content-Disposition: attachment; filename="OfficeData.beobackup"', 'Content-Transfer-Encoding: base64', '',
    base64, '--' + boundary + '--', '',
  ].join('\r\n');
  const result = await request('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: Buffer.from(message).toString('base64url') }),
  });
  if (!result.id) throw new Error('Gmail did not return a delivery message ID');
  return result.id;
}

async function main([mode, source, destination]) {
  const password = process.env.BEO_BACKUP_PASSPHRASE;
  if (!password || password.length < 16) throw new Error('Set BEO_BACKUP_PASSPHRASE to a unique passphrase of at least 16 characters');
  if (!source || !destination) throw new Error('Usage: send <verified backup> <Google OAuth desktop JSON> | recover <encrypted file> <new folder>');
  if (mode === 'recover') {
    await recoverBackup(source, destination, password);
    console.log('Encrypted backup recovered and verified');
    return;
  }
  if (mode !== 'send') throw new Error('Expected send or recover');
  const email = process.env.BEO_CASEWORKER_USERNAME?.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9.+-]*@gmail\.com$/.test(email || '')) {
    throw new Error('Configure the E-Office caseworker username as the Gmail address that will receive the backup');
  }
  const { installed: client } = JSON.parse(await fs.readFile(destination, 'utf8'));
  if (!client?.client_id || !client.client_secret) throw new Error('Google OAuth Desktop app configuration is required');
  const attachment = await archiveBackup(await fs.realpath(source), password);
  const token = await authorize(client, email);
  const result = await sendToSameAccount(token, email, attachment);
  console.log('Encrypted backup sent to the verified caseworker Gmail. Message ID:', result);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { archiveBackup, recoverBackup, sendToSameAccount };
