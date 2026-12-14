import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import sharp from 'sharp';
import { closed } from '../server/validation.js';
import { openPostgresStore } from '../server/postgres.js';
import { postgresPool, createTestApp } from './support/cloud.js';

test('API, admin, uploads, imports and persistence (PostgreSQL + R2)', async t => {
  const fixture = await createTestApp();
  t.after(fixture.close);
  const { app, server, remote, directory: dir, origin: base } = fixture;
  const trip = await app.locals.store.createTrip({ slug: 'alpha', groupName: 'Nhóm A', name: 'Chuyến A' });
  let cookie = '', csrf = '', imageUrl = '', memberId;
  const request = async (path, options = {}, authenticated = false) => {
    if (path === '/api') path = '/api/trips/alpha';
    else if (/^\/api\/admin\/(?:data|info|records|uploads|export|import)(?:\/|$)/.test(path)) path = '/api/admin/trips/alpha' + path.slice('/api/admin'.length);
    const response = await fetch(base + path, { ...options, headers: {
      ...(authenticated ? { Cookie: cookie, 'X-CSRF-Token': csrf } : {}),
      ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...options.headers,
    } });
    const body = await response.json();
    return { status: response.status, body, response };
  };
    await t.test('health check confirms the app and database are available', async () => {
      const health = await request('/healthz');
      assert.equal(health.status, 200);
      assert.deepEqual(health.body, { ok: true, data: { status: 'ok' } });
      assert.equal(health.response.headers.get('cache-control'), 'no-store');
    });
    await t.test('private files and admin operations are protected', async () => {
      for (const path of ['/api/admin/data', '/api/admin/uploads', '/api/admin/export']) assert.equal((await request(path)).status, 401);
      for (const path of ['/.env', '/data/travel.sqlite', '/server.js', '/package.json', '/server/security.js']) assert.equal((await request(path)).status, 404);
      assert.equal((await request('/api/admin/records/members', { method: 'POST', body: '{}' })).status, 401);
      assert.equal((await request('/api/admin/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'wrong' }) })).status, 401);
      assert.equal((await request('/api/admin/login', { method: 'POST', headers: { Origin: 'https://attacker.example' }, body: '{}' })).status, 403);
      const login = await request('/api/admin/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'test-password-1234' }) });
      assert.equal(login.status, 200);
      cookie = login.response.headers.get('set-cookie').split(';')[0]; csrf = login.body.data.csrf;
      assert.match(login.response.headers.get('set-cookie'), /HttpOnly/);
      assert.match(login.response.headers.get('set-cookie'), /SameSite=Strict/);
      assert.equal((await request('/api/admin/info', { method: 'PUT', headers: { Cookie: cookie }, body: '{}' })).status, 403);
    });
    await t.test('public registration cannot set verified payments or room', async () => {
      const result = await request('/api', { method: 'POST', body: JSON.stringify({ action: 'register', data: { name: 'Nguyễn Văn An', family: true, adults: 1, children: 2, paid: 9000000, room: 'VIP' } }) });
      assert.equal(result.status, 200);
      const member = result.body.data[0]; memberId = member.id;
      assert.equal(member.adults, 1); assert.equal(member.children, 2); assert.equal(member.paid, 0); assert.equal(member.room, '');
      assert.equal((await request('/api', { method: 'POST', body: JSON.stringify({ action: 'register', data: { name: ' nguyen van an ' } }) })).status, 409);
      assert.equal((await request('/api', { method: 'POST', body: JSON.stringify({ action: 'register', data: { name: 'Other', family: true, adults: -1 } }) })).status, 400);
    });
    await t.test('admin editing and public payment claims use the stored fee', async () => {
      let info = (await request('/api/admin/data', {}, true)).body.data.info;
      info = { ...info, tam_thu: 2000000, ngay_di: '2027-01-01', ngay_ve: '2027-01-03' };
      assert.equal((await request('/api/admin/info', { method: 'PUT', body: JSON.stringify(info) }, true)).status, 200);
      const claim = await request('/api', { method: 'POST', body: JSON.stringify({ action: 'markPaid', data: { name: 'Nguyễn Văn An', paid: true, amount: 1 } }) });
      assert.equal(claim.body.data[0].claimed, 4000000); assert.equal(claim.body.data[0].paid, 0);
      const member = claim.body.data[0];
      assert.equal((await request('/api/admin/records/members/' + memberId, { method: 'PUT', body: JSON.stringify({ ...member, room: '102', paid: 4000000 }) }, true)).status, 200);
      const pub = (await request('/api')).body.data;
      assert.equal(pub.info.ngay_di, '01/01/2027'); assert.equal(pub.members[0].room, '102'); assert.equal(pub.members[0].paid, 4000000);
    });
    await t.test('collection table: columns, cells and members stay in sync', async () => {
      const paidNow = async () => (await request('/api')).body.data.members.find(m => m.id === memberId).paid;
      const base0 = await paidNow(); // số nhập tay từ trước được giữ nguyên
      const post = (path, body) => request('/api/admin/records/' + path, { method: 'POST', body: JSON.stringify(body) }, true);
      const col = await post('collects', { name: 'Tiền cọc' });
      assert.equal(col.status, 201);
      assert.equal((await post('collects', { name: ' tien coc ' })).status, 409);
      const cell = await post('receipts', { member: ' nguyễn văn an ', item: 'tien coc', amount: 500000 });
      assert.equal(cell.status, 201); assert.equal(cell.body.data.member, 'Nguyễn Văn An'); assert.equal(cell.body.data.item, 'Tiền cọc');
      assert.equal(await paidNow(), base0 + 500000);
      assert.equal((await post('receipts', { member: 'Nguyễn Văn An', item: 'Tiền cọc', amount: 1 })).status, 409);
      assert.equal((await post('receipts', { member: 'Người lạ', item: 'Tiền cọc', amount: 1 })).status, 400);
      assert.equal((await post('receipts', { member: 'Nguyễn Văn An', item: 'Cột lạ', amount: 1 })).status, 400);
      assert.equal((await post('receipts', { member: 'Nguyễn Văn An', item: 'Tiền cọc', amount: 0 })).status, 400);
      assert.equal((await request('/api/admin/records/receipts', { method: 'POST', body: JSON.stringify({ member: 'Nguyễn Văn An', item: 'Tiền cọc', amount: 5 }) })).status, 401);
      const edit = await request('/api/admin/records/receipts/' + cell.body.data.id, { method: 'PUT', body: JSON.stringify({ member: 'Nguyễn Văn An', item: 'Tiền cọc', amount: 300000 }) }, true);
      assert.equal(edit.status, 200); assert.equal(await paidNow(), base0 + 300000);
      assert.equal((await request('/api/admin/records/collects/' + col.body.data.id, { method: 'PUT', body: JSON.stringify({ name: 'Cọc' }) }, true)).status, 200);
      const pub = (await request('/api/trips/alpha?action=collect')).body.data;
      assert.equal(pub.collects[0].name, 'Cọc'); assert.equal(pub.receipts[0].item, 'Cọc');
      const member = (await request('/api')).body.data.members.find(m => m.id === memberId);
      const rename = name => request('/api/admin/records/members/' + memberId, { method: 'PUT', body: JSON.stringify({ ...member, name }) }, true);
      assert.equal((await rename('Nguyễn Văn Ân')).status, 200);
      assert.equal((await request('/api/trips/alpha?action=collect')).body.data.receipts[0].member, 'Nguyễn Văn Ân');
      assert.equal((await rename('Nguyễn Văn An')).status, 200);
      assert.equal((await request('/api/admin/records/collects/' + col.body.data.id, { method: 'DELETE' }, true)).status, 200);
      assert.equal(await paidNow(), base0);
      assert.equal((await request('/api/trips/alpha?action=collect')).body.data.receipts.length, 0);
      const again = await post('collects', { name: 'Đợt 1' }); await post('receipts', { member: 'Nguyễn Văn An', item: 'Đợt 1', amount: 100 });
      assert.equal((await request('/api/admin/records/members/' + memberId, { method: 'DELETE' }, true)).status, 200);
      assert.equal((await request('/api/trips/alpha?action=collect')).body.data.receipts.length, 0);
      assert.equal((await request('/api/admin/records/collects/' + again.body.data.id, { method: 'DELETE' }, true)).status, 200);
      await post('members', { ...member, id: undefined, paid: base0 });
    });
    await t.test('image validation, conversion, references and deletion', async () => {
      const invalid = await request('/api/admin/uploads', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: Buffer.from('<script>not an image</script>') }, true);
      assert.equal(invalid.status, 400);
      const svg = await request('/api/admin/uploads', { method: 'POST', headers: { 'Content-Type': 'image/svg+xml' }, body: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>') }, true);
      assert.equal(svg.status, 400);
      const buffer = await sharp({ create: { width: 100, height: 60, channels: 3, background: '#338877' } }).png().toBuffer();
      assert.equal((await request('/api/admin/uploads', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: buffer })).status, 401);
      const uploaded = await request('/api/admin/uploads', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: buffer }, true);
      assert.equal(uploaded.status, 201); imageUrl = uploaded.body.data.url;
      assert.match(imageUrl, /^\/uploads\/alpha\/[a-f0-9-]+\.webp$/);
      const image = await fetch(base + imageUrl);
      assert.equal(image.status, 200); assert.match(image.headers.get('content-type'), /image\/webp/);
      assert.equal((await sharp(Buffer.from(await image.arrayBuffer())).metadata()).width, 100);
      const large = await sharp({ create: { width: 1000, height: 500, channels: 3, background: '#338877' } }).png().toBuffer();
      const largeUrl = (await request('/api/admin/uploads', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: large }, true)).body.data.url;
      for (const [query, height] of [['?w=240', 240], ['?w=240', 240], ['?w=7', 500], ['', 500]]) {
        const thumb = await fetch(base + largeUrl + query);
        assert.equal((await sharp(Buffer.from(await thumb.arrayBuffer())).metadata()).height, height, 'thumbnail ' + query);
      }
      assert.equal((await request('/api/admin/uploads/' + largeUrl.split('/').at(-1), { method: 'DELETE' }, true)).status, 200);
      assert.equal((await fetch(base + largeUrl + '?w=240')).status, 404, 'deleted image has no cached thumbnail');
      const saved = await request('/api/admin/records/gallery', { method: 'POST', body: JSON.stringify({ name: 'Test photo', url: imageUrl }) }, true);
      assert.equal(saved.status, 201);
      const library = await request('/api/admin/uploads', {}, true);
      assert.equal(library.body.data[0].used, true);
      const removePath = '/api/admin/uploads/' + imageUrl.split('/').at(-1);
      assert.equal((await request(removePath, { method: 'DELETE' }, true)).status, 409);
      assert.equal((await request('/api/admin/records/gallery/' + saved.body.data.id, { method: 'DELETE' }, true)).status, 200);
      assert.equal((await request(removePath, { method: 'DELETE' }, true)).status, 200);
      assert.equal((await fetch(base + imageUrl)).status, 404);
      assert.equal(remote.objects.size, 0);
      assert.equal(existsSync(join(dir, 'uploads')), false, 'R2 creates no local uploads directory');
    });
    await t.test('all content types can be managed and unsafe URLs are rejected', async () => {
      const records = {
        guide: { title: 'Đồi chè', content: 'Săn mây', image: 'https://drive.google.com/file/d/abcdef/view' },
        food: { title: 'Bánh căn' }, hotel: { title: 'Khách sạn', phone: '0901234567' },
        schedule: { day: 'Ngày 1', activity: 'Khởi hành', time: '05:30' },
        budget: { item: 'Xe', amount: 100000 }, expenses: { date: '2027-01-01', item: 'Ăn sáng', amount: 200000 },
        comments: { name: 'An', content: '<script>alert(1)</script>' },
      };
      for (const [kind, record] of Object.entries(records)) {
        const created = await request('/api/admin/records/' + kind, { method: 'POST', body: JSON.stringify(record) }, true);
        assert.equal(created.status, 201, kind);
        const edited = await request('/api/admin/records/' + kind + '/' + created.body.data.id, { method: 'PUT', body: JSON.stringify({ ...created.body.data }) }, true);
        assert.equal(edited.status, 200, kind);
      }
      for (const image of ['javascript:alert(1)', 'data:image/svg+xml,anything', '//attacker.example/image.jpg', '/data/travel.sqlite']) {
        assert.equal((await request('/api/admin/records/gallery', { method: 'POST', body: JSON.stringify({ name: 'Unsafe', url: image }) }, true)).status, 400);
      }
      assert.equal((await request('/api/admin/records/__proto__', { method: 'POST', body: '{}' }, true)).status, 404);
      assert.equal((await request('/api/admin/records/budget/9999999', { method: 'DELETE' }, true)).status, 404);
    });
    await t.test('trips isolate members, content, payments, images, imports and availability', async () => {
      const adminB = '/api/admin/trips/beta';
      assert.equal((await request('/api/admin/trips', { method: 'POST', body: JSON.stringify({ slug: 'beta', groupName: 'Nhóm B', name: 'Chuyến B' }) }, true)).status, 201);
      assert.equal((await request('/api/admin/trips', { method: 'POST', body: JSON.stringify({ slug: 'alpha', groupName: 'Trùng', name: 'Trùng' }) }, true)).status, 409);
      const signup = await request('/api/trips/beta', { method: 'POST', body: JSON.stringify({ action: 'register', data: { name: 'Nguyễn Văn An' } }) });
      assert.equal(signup.status, 200, 'same member name can register in a different trip');
      assert.equal(signup.body.data.length, 1);
      assert.equal(signup.body.data[0].paid, 0);
      assert.equal((await request('/api/trips/beta')).body.data.schedule.length, 0);
      assert.equal((await request('/api/trips/beta')).body.data.comments.length, 0);
      assert.equal((await request('/api/trips/beta')).body.data.expenses.length, 0);
      const memberA = (await request('/api')).body.data.members[0];
      assert.equal((await request(adminB + '/records/members/' + memberA.id, { method: 'PUT', body: JSON.stringify(memberA) }, true)).status, 404);
      assert.equal((await request(adminB + '/records/members/' + memberA.id, { method: 'DELETE' }, true)).status, 404);
      const buffer = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#338877' } }).png().toBuffer();
      const photo = (await request('/api/admin/uploads', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: buffer }, true)).body.data.url;
      const photoName = photo.split('/').at(-1);
      assert.equal((await request(adminB + '/uploads', {}, true)).body.data.length, 0);
      assert.equal((await fetch(base + '/uploads/beta/' + photoName)).status, 404);
      assert.equal((await request(adminB + '/records/gallery', { method: 'POST', body: JSON.stringify({ name: 'Wrong trip photo', url: photo }) }, true)).status, 400);
      const beforeA = (await request('/api/admin/data', {}, true)).body.data;
      const dataB = (await request(adminB + '/data', {}, true)).body.data;
      assert.equal((await request(adminB + '/info', { method: 'PUT', body: JSON.stringify({ ...dataB.info, anh_qr: photo }) }, true)).status, 400);
      assert.equal((await request(adminB + '/import', { method: 'POST', body: JSON.stringify({ ...dataB, info: { ...dataB.info, anh_bia: photo } }) }, true)).status, 400);
      dataB.info.ten_chuyen_di = 'B được sửa'; dataB.info.tam_thu = 1000;
      assert.equal((await request(adminB + '/import', { method: 'POST', body: JSON.stringify(dataB) }, true)).status, 200);
      assert.deepEqual((await request('/api/admin/data', {}, true)).body.data, beforeA, 'import changes only the selected trip');
      const claimB = await request('/api/trips/beta', { method: 'POST', body: JSON.stringify({ action: 'markPaid', data: { name: 'Nguyễn Văn An', paid: true } }) });
      assert.equal(claimB.body.data[0].claimed, 1000);
      assert.equal((await request('/api')).body.data.members[0].claimed, 4000000);
      assert.equal((await request(adminB + '/uploads/' + photoName, { method: 'DELETE' }, true)).status, 200);
      assert.equal((await fetch(base + photo)).status, 200, 'deleting a key in B never deletes A image');
      const tripA = { slug: 'alpha', groupName: 'Nhóm A', name: beforeA.info.ten_chuyen_di, active: false };
      assert.equal((await request('/api/admin/trips/alpha', { method: 'PUT', body: JSON.stringify(tripA) }, true)).status, 200);
      assert.equal((await request('/api')).status, 404);
      assert.equal((await request('/api', { method: 'POST', body: JSON.stringify({ action: 'comment', data: { name: 'A', content: 'Closed' } }) })).status, 404);
      assert.equal((await fetch(base + photo)).status, 404);
      assert.equal((await request('/api/trips/beta')).status, 200);
      assert.equal((await request('/api/admin/data', {}, true)).status, 200, 'admin can manage a closed trip');
      await request('/api/admin/trips/alpha', { method: 'PUT', body: JSON.stringify({ ...tripA, active: true }) }, true);
      await request('/api/admin/uploads/' + photoName, { method: 'DELETE' }, true);
      assert.equal((await fetch(base + '/api')).status, 404, 'no unscoped public data endpoint');
      assert.equal((await fetch(base + '/api/admin/data', { headers: { Cookie: cookie } })).status, 404, 'no unscoped admin content endpoint');
    });
    await t.test('deadline is enforced server side and import failure rolls back', async () => {
      const backup = (await request('/api/admin/export', {}, true)).body;
      const info = { ...backup.info, han_dang_ky: '2020-01-01' };
      await request('/api/admin/info', { method: 'PUT', body: JSON.stringify(info) }, true);
      assert.equal((await request('/api')).body.data.closed, true);
      assert.equal((await request('/api', { method: 'POST', body: JSON.stringify({ action: 'register', data: { name: 'Too late' } }) })).status, 400);
      const bad = structuredClone(backup); bad.members.push({ ...bad.members[0] });
      assert.equal((await request('/api/admin/import', { method: 'POST', body: JSON.stringify(bad) }, true)).status, 409);
      assert.equal((await request('/api/admin/data', {}, true)).body.data.info.han_dang_ky, '2020-01-01');
      assert.equal((await request('/api/admin/import', { method: 'POST', body: JSON.stringify(backup) }, true)).status, 200);
      const restored = (await request('/api/admin/data', {}, true)).body.data;
      assert.equal(restored.members.length, 1); assert.equal(restored.info.han_dang_ky, '');
      assert.equal(restored.comments[0].content, backup.comments[0].content);
      // File from the old Google Apps Script API.
      const legacy = structuredClone(backup); legacy.info.tam_thu = '2.000.000'; legacy.info.ngay_di = '01/01/2027';
      legacy.expenses[0].date = '01/01/2027';
      assert.equal((await request('/api/admin/import', { method: 'POST', body: JSON.stringify({ ok: true, data: legacy }) }, true)).status, 200);
    });
    await t.test('logout revokes session', async () => {
      assert.equal((await request('/api/admin/logout', { method: 'POST' }, true)).status, 200);
      assert.equal((await request('/api/admin/data', {}, true)).status, 401);
    });
  await t.test('data persists after reopening PostgreSQL', async () => {
    await new Promise(resolve => server.close(resolve));
    await app.locals.close();
    const reopened = await openPostgresStore('', postgresPool(join(dir, 'postgres')));
    try {
      const scoped = reopened.forTrip(await reopened.trip('alpha'));
      assert.equal((await scoped.list('members')).length, 1);
      assert.equal((await scoped.list('members'))[0].paid, 4000000);
    } finally { await reopened.close(); }
  });
});

test('registration closes at the end of the day in Vietnam', () => {
  assert.equal(closed({ han_dang_ky: '' }), false);
  assert.equal(closed({ han_dang_ky: '2000-01-01' }), true);
  assert.equal(closed({ han_dang_ky: '2099-12-31' }), false);
});
