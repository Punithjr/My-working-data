'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, scryptSync } = require('node:crypto');
const { caseworkerAccess } = require('./caseworkerAccess.cjs');

async function request(access, method, path, { body, cookie, origin } = {}) {
  const headers = { host: 'office.example', cookie, origin };
  const req = { method, path, body, get: name => headers[name] };
  const res = {
    code: 200,
    set() {},
    status(code) { this.code = code; return this; },
    sendStatus(code) { this.code = code; },
    cookie(name, token, options) { this.session = { cookie: name + '=' + token, options }; },
    clearCookie() {},
    json(payload) { this.payload = payload; },
  };
  await access(req, res, () => { res.forwarded = true; });
  return res;
}

test('caseworker sessions gate office routes and cannot perform admin operations', async () => {
  const salt = randomBytes(16);
  const password = 'a synthetic test password';
  const access = caseworkerAccess({
    NODE_ENV: 'production',
    BEO_CASEWORKER_USERNAME: 'operator',
    BEO_CASEWORKER_PASSWORD_HASH: salt.toString('hex') + ':' + scryptSync(password, salt, 64).toString('hex'),
  });
  assert.equal((await request(access, 'GET', '/letters')).code, 401);
  assert.equal((await request(access, 'POST', '/auth/login', {
    body: { username: 'other-user', password },
  })).code, 401);
  const login = await request(access, 'POST', '/auth/login', {
    origin: 'https://office.example',
    body: { username: 'operator', password, role: 'Administrator' },
  });
  assert.equal(login.payload.user.role, 'Case Worker');
  assert.equal(login.session.options.httpOnly, true);
  assert.equal(login.session.options.secure, true);
  const { cookie } = login.session;
  assert.equal((await request(access, 'GET', '/letters', { cookie })).forwarded, true);
  assert.equal((await request(access, 'DELETE', '/FILES-ALL/', { cookie })).code, 403);
  assert.equal((await request(access, 'POST', '/letters', { cookie, origin: 'https://other.example' })).code, 403);
  assert.equal((await request(access, 'POST', '/auth/logout', { cookie })).code, 204);
  assert.equal((await request(access, 'GET', '/letters', { cookie })).code, 401);
});

test('missing configuration denies login', async () => {
  assert.equal((await request(caseworkerAccess({}), 'POST', '/auth/login')).code, 503);
});
