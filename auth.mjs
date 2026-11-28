import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const cookieName = 'voice_session';
const sessionSeconds = 90 * 24 * 60 * 60;
const maxFailures = 10;
const attemptWindowMs = 60_000;

function hash(value) {
  return createHash('sha256').update(value).digest();
}

export function createPasswordAccess(password) {
  const passwordHash = hash(password);
  const signingKey = scryptSync(password, 'voice-session-v1', 32);
  let failures = 0;
  let attemptWindowEnd = 0;

  function checkPassword(attempt) {
    if (typeof attempt !== 'string' || !attempt) return 'invalid';
    const now = Date.now();
    if (now >= attemptWindowEnd) {
      attemptWindowEnd = now + attemptWindowMs;
      failures = 0;
    }
    if (failures >= maxFailures) return 'limited';
    if (timingSafeEqual(hash(attempt), passwordHash)) return 'valid';
    failures++;
    return 'invalid';
  }

  function signature(value) {
    return createHmac('sha256', signingKey).update(value).digest('base64url');
  }

  function hasSession(cookieHeader = '') {
    for (const cookie of cookieHeader.split(';')) {
      const entry = cookie.trim();
      if (!entry.startsWith(cookieName + '=')) continue;
      const token = entry.slice(cookieName.length + 1);
      const match = /^(\d{10}\.[\w-]{22})\.([\w-]{43})$/.exec(token);
      if (!match || Number(match[1].split('.')[0]) <= Date.now() / 1000) continue;
      if (timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(match[1])))) return true;
    }
    return false;
  }

  function sessionCookie(secure) {
    const expires = Math.floor(Date.now() / 1000) + sessionSeconds;
    const value = expires + '.' + randomBytes(16).toString('base64url');
    return cookieName + '=' + value + '.' + signature(value)
      + '; Path=/; Max-Age=' + sessionSeconds + '; HttpOnly; SameSite=Lax'
      + (secure ? '; Secure' : '');
  }

  function checkApiCredentials(authorization = '') {
    const match = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization);
    if (!match) return 'invalid';
    const credentials = Buffer.from(match[1], 'base64').toString('utf8');
    if (!credentials.startsWith('voice:')) return 'invalid';
    return checkPassword(credentials.slice('voice:'.length));
  }

  return { checkPassword, hasSession, sessionCookie, checkApiCredentials };
}
