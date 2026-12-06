import { PGlite } from '@electric-sql/pglite';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server.js';
import { openPostgresStore } from '../../server/postgres.js';

// SQL chạy trên PostgreSQL WASM thật; adapter có giao diện pg.Pool để không cần tài khoản Neon trong test.
export function postgresPool(directory) {
  const engine = new PGlite(directory);
  const query = async (sql, values) => {
    if (!values && sql.split(';').filter(part => part.trim()).length > 1) return engine.exec(sql);
    const result = await engine.query(sql, values);
    return { rows: result.rows, rowCount: result.affectedRows };
  };
  return { query, connect: async () => ({ query, release() {} }), end: () => engine.close(), on() {} };
}

// Server S3 tối giản để kiểm tra SDK ký/gửi request, stream ảnh và phân trang mà không đụng bucket thật.
export async function mockR2() {
  const objects = new Map();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const key = decodeURIComponent(url.pathname.replace(/^\/travel-test\//, ''));
    if (req.method === 'GET' && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') || '';
      const keys = [...objects.keys()].filter(key => key.startsWith(prefix)).sort();
      const offset = Number(url.searchParams.get('continuation-token') || 0);
      const page = keys.slice(offset, offset + 1);
      const truncated = offset + page.length < keys.length;
      res.setHeader('Content-Type', 'application/xml');
      return res.end(`<?xml version="1.0"?><ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>travel-test</Name><IsTruncated>${truncated}</IsTruncated>${truncated ? `<NextContinuationToken>${offset + 1}</NextContinuationToken>` : ''}${page.map(key => `<Contents><Key>${key}</Key><Size>${objects.get(key).length}</Size><LastModified>2026-12-06T00:00:00.000Z</LastModified></Contents>`).join('')}</ListBucketResult>`);
    }
    if (req.method === 'PUT') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      objects.set(key, Buffer.concat(chunks)); res.setHeader('ETag', '"test-etag"');
      return res.end();
    }
    if (req.method === 'DELETE') { objects.delete(key); res.statusCode = 204; return res.end(); }
    if (req.method === 'GET' && objects.has(key)) {
      res.setHeader('Content-Type', 'image/webp'); res.setHeader('Content-Length', objects.get(key).length); res.setHeader('ETag', '"test-etag"');
      return res.end(objects.get(key));
    }
    res.statusCode = 404; res.setHeader('Content-Type', 'application/xml');
    res.end('<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>');
  });
  server.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  return { objects,
    config: { endpoint: 'http://127.0.0.1:' + server.address().port, bucket: 'travel-test', accessKeyId: 'test-access', secretAccessKey: 'test-secret', publicBase: '' },
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

// Fixture tự đóng server, DB, mock R2 và xóa thư mục tạm kể cả khi setup/test thất bại.
export async function createTestApp({ password = 'test-password-1234' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'travel-test-'));
  let remote, store, app, server, closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    const errors = [];
    for (const dispose of [
      () => server?.listening ? new Promise(resolve => server.close(resolve)) : undefined,
      () => app ? app.locals.close() : store?.close(),
      () => remote?.close(),
      () => rm(directory, { recursive: true, force: true }),
    ]) {
      try { await dispose(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Không dọn được hết tài nguyên test');
  };
  try {
    remote = await mockR2();
    store = await openPostgresStore('', postgresPool(join(directory, 'postgres')));
    const closeStore = store.close;
    let storeClosed = false;
    store.close = async () => { if (!storeClosed) { storeClosed = true; await closeStore(); } };
    app = await createApp({ store, publicOrigin: '', r2: remote.config, username: 'admin', password });
    const closeApp = app.locals.close;
    let appClosed = false;
    app.locals.close = async () => { if (!appClosed) { appClosed = true; await closeApp(); } };
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    return { app, server, remote, directory, close, origin: 'http://127.0.0.1:' + server.address().port };
  } catch (error) { await close(); throw error; }
}
