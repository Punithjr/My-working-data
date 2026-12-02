'use strict';

const { readFileSync } = require('node:fs');
const { randomBytes, scryptSync } = require('node:crypto');

const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
if (password.length < 16 || password.length > 256) {
  console.error('Provide a password of 16–256 characters on standard input.');
  process.exit(1);
}
const salt = randomBytes(16);
const key = scryptSync(password, salt, 64);
console.log(salt.toString('hex') + ':' + key.toString('hex'));
