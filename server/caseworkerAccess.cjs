'use strict';

const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const deriveKey = promisify(scrypt);
const SESSION_MS = 8 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 60 * 1000;
const COOKIE = 'beo_caseworker';

function caseworkerAccess(env = process.env) {
  const username = env.BEO_CASEWORKER_USERNAME?.trim().toLowerCase();
  const passwordHash = /^([0-9a-f]{32}):([0-9a-f]{128})$/.exec(env.BEO_CASEWORKER_PASSWORD_HASH || '');
  const configured = Boolean(username && passwordHash);
  const secure = env.NODE_ENV === 'production' && env.BEO_DESKTOP !== '1';
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure, path: '/api' };
  const sessions = new Map();
  let loginWindowStart = 0;
  let loginAttempts = 0;

  return async function access(req, res, next) {
    res.set('Cache-Control', 'no-store');
    const route = req.path.toLowerCase().replace(/\/+$/, '');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.get('origin');
      const expectedOrigin = (secure ? 'https://' : 'http://') + req.get('host');
      if (req.get('sec-fetch-site') === 'cross-site' || (origin && origin !== expectedOrigin)) {
        return res.status(403).json({ message: 'Request origin denied.' });
      }
    }

    const now = Date.now();
    for (const [key, session] of sessions) {
      if (session.expires <= now) sessions.delete(key);
    }
    const token = (req.get('cookie') || '').match(/(?:^|;\s*)beo_caseworker=([a-f0-9]{64})(?:;|$)/)?.[1];
    const session = sessions.get(token);

    if (req.method === 'POST' && route === '/auth/login') {
      if (!configured) return res.status(503).json({ message: 'Caseworker account setup is required.' });
      if (now - loginWindowStart >= LOGIN_WINDOW_MS) {
        loginWindowStart = now;
        loginAttempts = 0;
      }
      if (loginAttempts >= 8) return res.status(429).json({ message: 'Try signing in again in one minute.' });
      loginAttempts++;
      const supplied = req.body?.password;
      if (typeof supplied !== 'string' || supplied.length > 256) {
        return res.status(401).json({ message: 'Invalid credentials.' });
      }
      let key;
      try {
        key = await deriveKey(supplied, Buffer.from(passwordHash[1], 'hex'), 64);
      } catch {
        return res.status(500).json({ message: 'Sign-in unavailable.' });
      }
      if (!timingSafeEqual(key, Buffer.from(passwordHash[2], 'hex')) ||
          typeof req.body?.username !== 'string' || req.body.username.trim().toLowerCase() !== username) {
        return res.status(401).json({ message: 'Invalid credentials.' });
      }
      const user = {
        id: 'configured-caseworker',
        username,
        displayName: env.BEO_CASEWORKER_DISPLAY_NAME?.trim() || 'ವಿಷಯ ನಿರ್ವಾಹಕರು',
        role: 'Case Worker',
        designation: 'ವಿಷಯ ನಿರ್ವಾಹಕರು',
        authProvider: 'password',
        loginTime: new Date(now).toISOString(),
      };
      if (session) sessions.delete(token);
      const freshToken = randomBytes(32).toString('hex');
      sessions.set(freshToken, { user, expires: now + SESSION_MS });
      res.cookie(COOKIE, freshToken, { ...cookieOptions, maxAge: SESSION_MS });
      return res.json({ success: true, user });
    }

    if (req.method === 'POST' && route === '/auth/logout') {
      if (session) sessions.delete(token);
      res.clearCookie(COOKIE, cookieOptions);
      return res.sendStatus(204);
    }
    if (!session) return res.status(401).json({ message: 'Caseworker sign-in required.' });

    if (req.method === 'GET' && route === '/auth/session') return res.json({ user: session.user });
    if (/^\/(auth|users|data)(\/|$)/.test(route) ||
        /^\/(letters-all|files-all|employees-all|reset-demo|seed-demo|employees\/seed|schools\/reset|memorandum\/users|memorandum\/backup\/(reset|restore))$/.test(route)) {
      return res.status(403).json({ message: 'This operation is unavailable to caseworkers.' });
    }

    return next();
  };
}

module.exports = { caseworkerAccess };
