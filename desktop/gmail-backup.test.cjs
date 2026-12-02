'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { archiveBackup, recoverBackup, sendToSameAccount } = require('./gmail-backup.cjs');

test('a verified backup survives encrypted email attachment recovery', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'beo-gmail-test-'));
  try {
    const office = path.join(root, 'office');
    const backup = path.join(root, 'backup');
    const encrypted = path.join(root, 'OfficeData.beobackup');
    const recovered = path.join(root, 'recovered');
    await fs.mkdir(path.join(office, 'data'), { recursive: true });
    const content = 'synthetic Kannada record ನಮಸ್ಕಾರ';
    await fs.writeFile(path.join(office, 'data', 'sample.txt'), content);
    execFileSync(process.execPath, [path.join(__dirname, 'backup.cjs'), 'backup', backup, office]);
    const passphrase = 'this is a synthetic test passphrase';
    const archive = await archiveBackup(backup, passphrase);
    assert.equal(archive.includes(Buffer.from(content)), false);
    await fs.writeFile(encrypted, archive);
    await assert.rejects(recoverBackup(encrypted, recovered, 'an incorrect passphrase'));
    await assert.rejects(fs.stat(recovered), { code: 'ENOENT' });
    await recoverBackup(encrypted, recovered, passphrase);
    assert.equal(await fs.readFile(path.join(recovered, 'data', 'sample.txt'), 'utf8'), content);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('delivery targets only the OAuth-verified caseworker Gmail', async () => {
  const email = 'caseworker@gmail.com';
  let deliveryCount = 0;
  const request = async (url, options) => {
    if (url.endsWith('/userinfo')) return { email, email_verified: true };
    deliveryCount++;
    const raw = Buffer.from(JSON.parse(options.body).raw, 'base64url').toString('utf8');
    assert.match(raw, /^From: caseworker@gmail\.com\r\nTo: caseworker@gmail\.com\r\n/);
    return { id: 'test-message' };
  };
  await assert.rejects(sendToSameAccount('test-token', 'other@gmail.com', Buffer.from('encrypted'), request));
  assert.equal(deliveryCount, 0);
  assert.equal(await sendToSameAccount('test-token', email, Buffer.from('encrypted'), request), 'test-message');
  assert.equal(deliveryCount, 1);
});
