import { test } from 'node:test';
import assert from 'node:assert/strict';
import { postgresConfig } from '../server/postgres.js';
import { createImageStore } from '../server/images.js';
import { connectStore } from '../server/store.js';
import { mockR2 } from './support/cloud.js';
import { passwordHash, verifyPassword } from '../server/security.js';

test('Neon configuration requires TLS certificate validation and bounded pool', () => {
  const config = postgresConfig('postgresql://user:password@sample-pooler.neon.tech/travel?sslmode=require&channel_binding=require');
  assert.equal(new URL(config.connectionString).searchParams.has('sslmode'), false);
  assert.equal(config.ssl.rejectUnauthorized, true);
  assert.equal(config.enableChannelBinding, true);
  assert.equal(config.max, 5);
  assert.throws(() => postgresConfig('not-a-url'), /DATABASE_URL/);
});

test('application requires Neon and R2 configuration', async () => {
  await assert.rejects(connectStore({ databaseUrl: '' }), /DATABASE_URL/);
  await assert.rejects(createImageStore({ r2: { endpoint: '', bucket: '', accessKeyId: '', secretAccessKey: '' } }), /R2 cần/);
});

test('custom admin password is hashed and preserves backslashes', async () => {
  const password = 'admin' + String.fromCharCode(92).repeat(2);
  const hash = await passwordHash(password);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('admin', hash), false);
  await assert.rejects(passwordHash(''), /không được trống/);
});

test('R2 listing follows pagination, filters unrelated keys and preserves paths', async () => {
  const remote = await mockR2();
  const images = await createImageStore({ r2: remote.config });
  const trip = { id: 1, slug: 'alpha' };
  try {
    await images.put(trip, 'aaaa.webp', Buffer.from('a'));
    await images.put(trip, 'bbbb.webp', Buffer.from('b'));
    remote.objects.set('trips/1/uploads/other.txt', Buffer.from('unrelated'));
    remote.objects.set('trips/2/uploads/cccc.webp', Buffer.from('other trip'));
    remote.objects.set('other/cccc.webp', Buffer.from('unrelated'));
    const files = await images.list(trip);
    assert.deepEqual(files.map(file => file.url), ['/uploads/alpha/aaaa.webp', '/uploads/alpha/bbbb.webp']);
    await images.remove(trip, 'aaaa.webp');
    assert.equal(remote.objects.has('trips/1/uploads/aaaa.webp'), false);
    assert.equal(remote.objects.has('trips/2/uploads/cccc.webp'), true);
    assert.equal(remote.objects.has('other/cccc.webp'), true);
  } finally { images.close(); await remote.close(); }
});
