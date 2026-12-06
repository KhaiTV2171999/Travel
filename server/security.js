import { randomBytes, scrypt as deriveKey, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { fail } from './validation.js';
const scrypt = promisify(deriveKey);
export const hashToken = value => createHash('sha256').update(value).digest('hex');

export async function passwordHash(password) {
  if (typeof password !== 'string' || !password.trim() || password.length > 256) fail('ADMIN_PASSWORD không được trống và tối đa 256 ký tự');
  const salt = randomBytes(16).toString('hex');
  const hash = await scrypt(password, salt, 64);
  return `${salt}:${hash.toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  if (typeof password !== 'string' || password.length > 256) return false;
  const [salt, saved] = encoded.split(':');
  const actual = await scrypt(password, salt, 64);
  return timingSafeEqual(actual, Buffer.from(saved, 'hex'));
}

export async function bootstrapAdmin(store, username, password) {
  if (await store.firstAdmin()) return;
  if (!username || username.length > 100) fail('Cần ADMIN_USERNAME (tối đa 100 ký tự)');
  await store.addAdmin(username, await passwordHash(password));
}

export function sessions(store, secure) {
  const cookieName = 'travel_admin';
  const cookieOptions = { httpOnly: true, sameSite: 'strict', secure, path: '/' };
  return {
    async create(res, username) {
      await store.pruneSessions(Date.now());
      const token = randomBytes(32).toString('hex');
      const csrf = randomBytes(32).toString('hex');
      await store.saveSession(hashToken(token), csrf, username, Date.now() + 8 * 3600000);
      res.cookie(cookieName, token, { ...cookieOptions, maxAge: 8 * 3600000 });
      return { username, csrf };
    },
    async read(req) {
      const token = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
      return await store.findSession(hashToken(token), Date.now()) || null;
    },
    async require(req, res, next) {
      req.admin = await this.read(req);
      if (!req.admin) fail('Vui lòng đăng nhập admin', 401);
      if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-csrf-token'] !== req.admin.csrf) fail('Phiên không hợp lệ, hãy tải lại trang', 403);
      next();
    },
    async destroy(req, res) {
      await store.removeSession(req.admin.token_hash);
      res.clearCookie(cookieName, cookieOptions);
    },
  };
}
