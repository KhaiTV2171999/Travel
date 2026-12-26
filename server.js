import express from 'express';
import { rateLimit } from 'express-rate-limit';
import sharp from 'sharp';
import { randomUUID } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { connectStore } from './server/store.js';
import { createImageStore, imageName } from './server/images.js';
import { bootstrapAdmin, sessions, verifyPassword } from './server/security.js';
import { closed, fail, norm } from './server/validation.js';
import { originConfig } from './server/origins.js';

const root = dirname(fileURLToPath(import.meta.url));
const ok = (res, data) => res.json({ ok: true, data });

export async function createApp(options = {}) {
  const { origins, secureCookies } = originConfig(options);
  const hops = Number(process.env.TRUST_PROXY_HOPS || 0);
  if (!Number.isSafeInteger(hops) || hops < 0) throw new Error('TRUST_PROXY_HOPS phải là số nguyên không âm');
  const images = options.images || await createImageStore({ r2: options.r2 });
  let store;
  try {
    store = await connectStore(options);
    await bootstrapAdmin(store, options.username ?? process.env.ADMIN_USERNAME ?? 'admin', options.password ?? process.env.ADMIN_PASSWORD);
  } catch (error) { images.close(); if (store) await store.close(); throw error; }
  const auth = sessions(store, secureCookies);
  const app = express();
  app.disable('x-powered-by');
  if (hops) app.set('trust proxy', hops);
  app.locals.store = store;
  app.locals.close = async () => { images.close(); await store.close(); };
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    if (req.path.startsWith('/api')) res.set('Cache-Control', 'no-store');
    if (req.path.startsWith('/admin')) {
      res.set('Cache-Control', 'no-store');
      res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https: http:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.get('origin');
      const allowed = origins.size ? origins.has(origin) : origin === `${req.protocol}://${req.get('host')}`;
      if ((origin && !allowed) || req.get('sec-fetch-site') === 'cross-site') fail('Không cho phép gửi yêu cầu từ website khác', 403);
    }
    next();
  });
  app.use(express.json({ limit: '8mb', type: ['application/json', 'text/plain'] }));
  const limiter = (limit, windowMs) => rateLimit({ limit, windowMs, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ ok: false, error: 'Bạn thao tác quá nhanh, vui lòng thử lại sau' }) });
  const resolveTrip = includeInactive => async (req, res, next) => {
    req.trip = await store.trip(req.params.slug, includeInactive);
    req.tripStore = store.forTrip(req.trip);
    next();
  };
  const publicBase = '/api/trips/:slug';
  const adminBase = '/api/admin/trips/:slug';

  app.get('/healthz', async (req, res) => {
    await store.health();
    res.set('Cache-Control', 'no-store');
    ok(res, { status: 'ok' });
  });
  app.use(publicBase, resolveTrip(false));
  app.get(publicBase, async (req, res) => {
    const action = req.query.action || 'data';
    if (action === 'data') return ok(res, await req.tripStore.publicData());
    if (['members', 'comments', 'expenses', 'collect'].includes(action)) {
      if (action === 'expenses') return ok(res, (await req.tripStore.publicData()).expenses);
      if (action === 'collect') return ok(res, { collects: await req.tripStore.list('collects'), receipts: await req.tripStore.list('receipts') });
      const rows = await req.tripStore.list(action);
      return ok(res, action === 'comments' ? rows.slice(0, 200) : rows);
    }
    fail('Yêu cầu không hợp lệ');
  });
  app.post(publicBase, limiter(40, 60000), async (req, res) => {
    const store = req.tripStore;
    const { action, data = {} } = req.body || {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Dữ liệu không hợp lệ');
    if (action === 'register') {
      if (closed(await store.info())) fail('Đã hết hạn đăng ký');
      await store.save('members', { name: data.name, family: data.family, adults: data.adults, children: data.children, note: data.note });
      return ok(res, await store.list('members'));
    }
    if (action === 'comment') {
      await store.save('comments', { name: data.name, content: data.content });
      return ok(res, (await store.list('comments')).slice(0, 200));
    }
    if (action === 'markPaid') {
      if (typeof data.paid !== 'boolean') fail('Trạng thái nộp tiền không hợp lệ');
      const member = (await store.list('members')).find(m => norm(m.name) === norm(data.name));
      if (!member) fail('Không tìm thấy thành viên', 404);
      const info = await store.info();
      const per = info.thuc_te || info.tam_thu;
      if (data.paid && !per) fail('Chưa có số tiền Tạm thu');
      await store.claimPayment(member.id, data.paid ? (1 + member.adults) * per : 0);
      return ok(res, await store.list('members'));
    }
    fail('Yêu cầu không hợp lệ');
  });
  app.post('/api/admin/login', limiter(10, 15 * 60000), async (req, res) => {
    if (!req.is('application/json')) fail('Cần gửi dữ liệu JSON', 415);
    const { username, password } = req.body || {};
    const admin = typeof username === 'string' ? await store.admin(username) : null;
    const fallback = admin || await store.firstAdmin();
    const valid = await verifyPassword(password, fallback.password_hash);
    if (!admin || !valid) fail('Tên đăng nhập hoặc mật khẩu không đúng', 401);
    ok(res, await auth.create(res, username));
  });
  app.use('/api/admin', auth.require.bind(auth));
  app.get('/api/admin/session', (req, res) => ok(res, { username: req.admin.username, csrf: req.admin.csrf }));
  app.post('/api/admin/logout', async (req, res) => { await auth.destroy(req, res); ok(res, null); });
  app.get('/api/admin/trips', async (req, res) => ok(res, await store.trips()));
  app.post('/api/admin/trips', async (req, res) => ok(res.status(201), await store.createTrip(req.body)));
  app.put(adminBase, async (req, res) => ok(res, await store.updateTrip(req.params.slug, req.body)));
  app.use(adminBase, resolveTrip(true));
  app.get(adminBase + '/data', async (req, res) => ok(res, await req.tripStore.snapshot()));
  app.put(adminBase + '/info', async (req, res) => ok(res, await req.tripStore.saveInfo(req.body)));
  app.post(adminBase + '/records/:kind', async (req, res) => ok(res.status(201), await req.tripStore.save(req.params.kind, req.body)));
  app.put(adminBase + '/records/:kind/:id', async (req, res) => ok(res, await req.tripStore.save(req.params.kind, req.body, req.params.id)));
  app.delete(adminBase + '/records/:kind/:id', async (req, res) => { await req.tripStore.remove(req.params.kind, req.params.id); ok(res, null); });
  app.get(adminBase + '/export', async (req, res) => {
    res.attachment(req.trip.slug + '-' + new Date().toISOString().slice(0, 10) + '.json');
    res.json({ version: 1, ...await req.tripStore.snapshot() });
  });
  app.post(adminBase + '/import', async (req, res) => { await req.tripStore.importData(req.body); ok(res, await req.tripStore.snapshot()); });

  app.post(adminBase + '/uploads', limiter(30, 60000), express.raw({ type: 'image/*', limit: '10mb' }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) fail('Vui lòng chọn ảnh JPEG, PNG, WebP hoặc GIF');
    let buffer;
    try {
      const image = sharp(req.body, { limitInputPixels: 40000000, failOn: 'warning' });
      const metadata = await image.metadata();
      if (!['jpeg', 'png', 'webp', 'gif'].includes(metadata.format)) fail('Chỉ hỗ trợ JPEG, PNG, WebP và GIF');
      buffer = await image.rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).webp({ quality: 85 }).toBuffer();
    } catch { fail('Ảnh không hợp lệ hoặc vượt 40 megapixel. Chỉ hỗ trợ JPEG, PNG, WebP và GIF'); }
    const filename = randomUUID() + '.webp';
    await images.put(req.trip, filename, buffer);
    ok(res.status(201), { url: '/uploads/' + req.trip.slug + '/' + filename, size: buffer.length });
  });
  const mediaRefs = async tripStore => {
    const snapshot = await tripStore.snapshot();
    const refs = new Set();
    for (const record of [snapshot.info, ...Object.values(snapshot).filter(Array.isArray).flat()]) {
      for (const value of Object.values(record)) {
        if (typeof value !== 'string') continue;
        try {
          const path = new URL(value, 'http://local').pathname;
          if (/^\/uploads\/[a-z0-9-]+\/[a-f0-9-]+\.webp$/.test(path)) refs.add(path);
        } catch { /* Không phải đường dẫn ảnh. */ }
      }
    }
    return refs;
  };
  app.get(adminBase + '/uploads', async (req, res) => {
    const [refs, files] = await Promise.all([mediaRefs(req.tripStore), images.list(req.trip)]);
    ok(res, files.map(file => ({ ...file, used: refs.has(file.url) })).sort((a, b) => b.modified.localeCompare(a.modified)));
  });
  app.delete(adminBase + '/uploads/:name', async (req, res) => {
    const name = req.params.name;
    if (!imageName.test(name)) fail('Tên file không hợp lệ');
    if ((await mediaRefs(req.tripStore)).has('/uploads/' + req.trip.slug + '/' + name)) fail('Ảnh đang được sử dụng. Hãy gỡ ảnh khỏi nội dung trước khi xóa', 409);
    await images.remove(req.trip, name);
    ok(res, null);
  });
  app.get('/uploads/:slug/:name', resolveTrip(false), async (req, res) => {
    if (!imageName.test(req.params.name)) fail('Không tìm thấy ảnh', 404);
    await images.serve(req, res, req.trip, req.params.name, Number(req.query.w));
  });
  app.get(['/', '/index.html'], (req, res) => res.sendFile(join(root, 'join.html')));
  app.get(['/t/:slug', '/t/:slug/'], async (req, res) => {
    try { await store.trip(req.params.slug); }
    catch (error) { if (error.status === 404) return res.status(404).sendFile(join(root, 'join.html')); throw error; }
    res.sendFile(join(root, 'index.html'));
  });
  for (const file of ['styles.css', 'app.js', 'join.js', 'estimate.js']) {
    app.get('/' + file, (req, res) => res.sendFile(join(root, file), { maxAge: 0 }));
  }
  app.get('/assets/travel-landscape.webp', (req, res) => res.sendFile(join(root, 'assets', 'travel-landscape.webp')));
  app.get(['/admin', '/admin/'], (req, res) => res.sendFile(join(root, 'admin/index.html')));
  for (const file of ['admin.js', 'sheet.js', 'collect.js', 'admin.css', 'schema.js']) app.get('/admin/' + file, (req, res) => res.sendFile(join(root, 'admin', file)));
  app.use((req, res) => res.status(404).json({ ok: false, error: 'Không tìm thấy trang' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    let status = error.status || 500;
    let message = status < 500 ? error.message : 'Có lỗi trên server';
    if (error.type === 'entity.too.large') { status = 413; message = 'File quá lớn (ảnh tối đa 10 MB, JSON tối đa 8 MB)'; }
    if (error.type === 'entity.parse.failed') { status = 400; message = 'JSON không hợp lệ'; }
    if (status >= 500) console.error(error.message);
    res.status(status).json({ ok: false, error: message });
  });
  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const app = await createApp();
    const host = process.env.HOST || (process.env.RENDER === 'true' ? '0.0.0.0' : '127.0.0.1');
    const port = Number(process.env.PORT || 3000);
    const server = app.listen(port, host, () => console.log(`Travel: http://${host}:${port}\nAdmin: http://${host}:${port}/admin`));
    const shutdown = () => server.close(async () => { await app.locals.close(); process.exit(0); });
    process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
  } catch (error) { console.error('Không khởi động được:', error.message); process.exitCode = 1; }
}
