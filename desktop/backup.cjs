// Run while the desktop application is closed.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const MANIFEST = 'backup-manifest.json';

function files(root, prefix = '') {
  return fs.readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) return files(path.join(root, entry.name), relative);
    if (entry.isFile()) return [relative];
    throw new Error('Unsupported file type in backup: ' + relative);
  });
}

function digest(file) {
  const hash = createHash('sha256');
  const descriptor = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(64 * 1024);
    for (let size; (size = fs.readSync(descriptor, buffer)) > 0;) {
      hash.update(buffer.subarray(0, size));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(descriptor);
  }
}

function verifiedFiles(root) {
  if (!fs.lstatSync(path.join(root, MANIFEST)).isFile()) {
    throw new Error('Backup manifest must be a regular file');
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, MANIFEST), 'utf8'));
  if (manifest.version !== 1 || !Array.isArray(manifest.files)) {
    throw new Error('Unsupported backup manifest');
  }
  const recorded = new Map();
  for (const item of manifest.files) {
    if (typeof item?.path !== 'string' || !/^[0-9a-f]{64}$/.test(item.sha256)) {
      throw new Error('Malformed backup manifest entry');
    }
    const parts = item.path.split(/[\\/]/);
    if (path.isAbsolute(item.path) || parts.some(part => !part || part === '.' || part === '..' || part.includes(':'))) {
      throw new Error('Invalid backup manifest path');
    }
    const relative = path.join(...parts);
    if (relative === MANIFEST || recorded.has(relative)) throw new Error('Duplicate or reserved backup path');
    recorded.set(relative, item.sha256);
  }
  const actual = files(root).filter(relative => relative !== MANIFEST);
  if (actual.length !== recorded.size) throw new Error('Backup file count does not match manifest');
  for (const relative of actual) {
    if (digest(path.join(root, relative)) !== recorded.get(relative)) {
      throw new Error('Invalid or modified backup: ' + relative);
    }
  }
  return recorded;
}

function copy(from, to, relative) {
  const output = path.join(to, relative);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.copyFileSync(path.join(from, relative), output, fs.constants.COPYFILE_EXCL);
  return output;
}

function canonicalFolder(folder) {
  if (fs.existsSync(folder)) return fs.realpathSync(folder);
  return path.join(fs.realpathSync(path.dirname(folder)), path.basename(folder));
}

function isWithin(parent, child) {
  const relative = path.relative(parent, child);
  return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

function main([mode, target, source]) {
  if (mode === 'verify' && target && !source) {
    console.log('Backup verified. Files:', verifiedFiles(fs.realpathSync(target)).size);
    return;
  }
  if (!['backup', 'restore'].includes(mode) || !target || !source) {
    throw new Error('Usage: backup <destination> <OfficeData> | verify <backup> | restore <backup> <empty destination>');
  }
  const backup = canonicalFolder(path.resolve(target));
  const office = canonicalFolder(path.resolve(source));
  if (isWithin(backup, office) || isWithin(office, backup)) throw new Error('Backup and data folders must be separate');

  const destination = mode === 'backup' ? backup : office;
  const exists = fs.existsSync(destination);
  if (exists && (mode === 'backup' || fs.readdirSync(destination).length > 0)) {
    throw new Error('Destination already contains files or was already used');
  }
  const temporary = fs.mkdtempSync(destination + '.partial-');
  try {
    if (mode === 'backup') {
      const records = files(office).map(relative => ({
        path: relative,
        sha256: digest(copy(office, temporary, relative)),
      }));
      fs.writeFileSync(path.join(temporary, MANIFEST), JSON.stringify({
        version: 1, createdAt: new Date().toISOString(), files: records,
      }, null, 2), { flag: 'wx' });
      verifiedFiles(temporary);
    } else {
      for (const [relative, expected] of verifiedFiles(backup)) {
        if (digest(copy(backup, temporary, relative)) !== expected) {
          throw new Error('Backup changed during restore: ' + relative);
        }
      }
    }
    if (exists) fs.rmdirSync(destination);
    fs.renameSync(temporary, destination);
    console.log(mode === 'backup' ? 'Backup created and verified:' : 'Restore completed:', destination);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { verifiedFiles };
