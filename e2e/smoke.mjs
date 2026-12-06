import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { createTestApp, createTestFrontend } from '../test/support/cloud.js';

const password = randomBytes(16).toString('hex');
const vercel = process.argv.includes('--vercel');
const fixture = await (vercel ? createTestFrontend : createTestApp)({ password });
const screenshots = process.argv.includes('--screenshots');
const capture = async (page, name) => {
  if (!screenshots) return;
  await mkdir(resolve('test-results'), { recursive: true });
  await page.screenshot({ path: resolve('test-results', name), fullPage: true });
};
let browser;
try {
  browser = await chromium.launch({ ...(process.env.PW_EXECUTABLE_PATH ? { executablePath: process.env.PW_EXECUTABLE_PATH } : { channel: 'chrome' }), headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const go = async (key, label) => {
    if (page.viewportSize().width <= 760) await page.locator('#pageSelect').selectOption(key);
    else await page.locator('#navigation').getByRole('button', { name: label, exact: true }).click();
    await page.locator('#pageTitle').getByText(label, { exact: true }).waitFor();
  };
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = fixture.origin;
  await page.goto(origin + '/admin');
  await page.getByLabel('Tên đăng nhập', { exact: true }).fill('admin');
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Đăng nhập →' }).click();
  await page.locator('#workspace').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: '+ Tạo chuyến đi', exact: true }).click();
  await page.getByLabel('Tên nhóm', { exact: true }).fill('Nhóm A');
  await page.getByLabel('Tên chuyến đi', { exact: true }).fill('Du lịch Đà Lạt');
  await page.getByLabel('Mã chuyến đi', { exact: false }).fill('alpha');
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await page.locator('#pageTitle').getByText('Tổng quan', { exact: true }).waitFor();
  await go('info', 'Thông tin chuyến đi');
  await page.getByLabel('Tên chuyến đi', { exact: true }).fill('Du lịch Đà Lạt — kiểm thử');
  await page.getByLabel('Địa điểm', { exact: true }).fill('Đà Lạt, Lâm Đồng');
  await page.getByLabel('Tạm thu / người lớn (đ)', { exact: true }).fill('2500000');
  const image = await sharp({ create: { width: 1000, height: 650, channels: 3, background: '#438475' } }).png().toBuffer();
  await page.locator('[data-image-field="anh_bia"]').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: image });
  await page.getByText('Đã tải ảnh. Bấm lưu để sử dụng trong nội dung.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Lưu thông tin chuyến đi' }).click();
  await page.getByText('Đã lưu thông tin chuyến đi', { exact: true }).waitFor();
  await go('members', 'Thành viên');
  await page.getByRole('button', { name: '+ Thêm mới' }).click();
  await page.getByLabel('Tên', { exact: true }).fill('Nguyễn Văn An');
  await page.getByLabel('Xếp phòng', { exact: true }).fill('102');
  await page.getByLabel('Đã nhận / xác nhận (đ)', { exact: true }).fill('2500000');
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await page.locator('#records').getByText('Nguyễn Văn An', { exact: true }).waitFor();
  await go('gallery', 'Album ảnh');
  await page.locator('#albumUpload').setInputFiles([{ name: 'Da Lat.png', mimeType: 'image/png', buffer: image }, { name: 'Ho Xuan Huong.png', mimeType: 'image/png', buffer: image }]);
  await page.getByText('Đã tải 2/2 ảnh', { exact: true }).waitFor();
  assert.equal(await page.locator('#records tbody tr').count(), 2);
  await go('expenses', 'Chi tiêu');
  await page.getByRole('button', { name: '+ Thêm mới' }).click();
  await page.getByLabel('Nội dung', { exact: true }).fill('Ăn sáng');
  await page.getByLabel('Số tiền (đ)', { exact: true }).fill('100000');
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await page.locator('#records').getByText('Ăn sáng', { exact: true }).waitFor();
  await go('overview', 'Tổng quan');
  await capture(page, 'admin-desktop.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, 'admin-mobile.png');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'admin fits mobile width');
  const publicContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const visitor = await publicContext.newPage();
  visitor.on('pageerror', error => errors.push(error.message));
  const legacyQrRequests = [];
  visitor.on('request', request => { if (/\/qr(?:-card)?\.jpg(?:\?|$)/.test(request.url())) legacyQrRequests.push(request.url()); });
  await visitor.goto(origin);
  await visitor.getByLabel('Mã chuyến đi', { exact: true }).fill('not-a-real-trip');
  await visitor.getByRole('button', { name: 'Vào chuyến đi →', exact: true }).click();
  await visitor.locator('#joinError').getByText('Không tìm thấy chuyến đi', { exact: false }).waitFor();
  await visitor.getByLabel('Mã chuyến đi', { exact: true }).fill('alpha');
  await visitor.getByRole('button', { name: 'Vào chuyến đi →', exact: true }).click();
  await visitor.waitForURL(origin + '/t/alpha');
  await visitor.locator('#hero h1').waitFor();
  assert.match(await visitor.locator('#hero h1').textContent(), /Đà Lạt/);
  assert.equal(await visitor.locator('#hero img').evaluate(img => img.complete && img.naturalWidth > 0), true);
  await visitor.locator('[data-tab="pay"]').click();
  assert.equal(await visitor.locator('#payBox .qr').count(), 0, 'no default QR when not configured');
  await visitor.getByText('Chưa có mã QR chuyển khoản.', { exact: false }).waitFor();

  // Người tổ chức tải QR của mình lên, lưu và gỡ ảnh trong admin.
  await go('info', 'Thông tin chuyến đi');
  await page.getByLabel('Ngân hàng', { exact: true }).fill('MB');
  await page.getByLabel('Số tài khoản', { exact: true }).fill('0123456789');
  await page.getByLabel('Chủ tài khoản', { exact: true }).fill('TAI KHOAN KIEM THU');
  await page.locator('[data-image-field="anh_qr"]').setInputFiles({ name: 'my-qr.png', mimeType: 'image/png', buffer: image });
  await page.locator('[data-upload-status="anh_qr"]').getByText('Đã tải ảnh. Bấm lưu để sử dụng trong nội dung.', { exact: true }).waitFor();
  const saveInfo = async () => {
    const response = page.waitForResponse(response => /\/api\/admin\/trips\/[^/]+\/info$/.test(response.url()) && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Lưu thông tin chuyến đi' }).click();
    assert.equal((await response).status(), 200);
    await page.waitForFunction(() => !document.querySelector('#infoForm button[type=submit]').disabled);
  };
  await saveInfo();
  await visitor.reload();
  await visitor.locator('#hero h1').waitFor();
  await visitor.locator('[data-tab="pay"]').click();
  const qr = visitor.getByRole('img', { name: 'Mã QR nhận tiền', exact: true });
  await qr.waitFor();
  assert.match(await qr.getAttribute('src'), /^\/uploads\/.+\.webp$/);
  await qr.evaluate(image => image.decode());
  await page.getByLabel('Ảnh QR chuyển khoản', { exact: true }).fill('');
  await saveInfo();
  await visitor.reload();
  await visitor.locator('#hero h1').waitFor();
  await visitor.locator('[data-tab="pay"]').click();
  assert.equal(await visitor.locator('#payBox .qr').count(), 0, 'removed QR does not fall back to old image');
  await visitor.getByText('Bạn có thể chuyển khoản bằng thông tin tài khoản bên dưới.', { exact: false }).waitFor();
  assert.deepEqual(legacyQrRequests, [], 'no requests for removed QR assets');
  await visitor.locator('[data-tab="list"]').click();
  await visitor.locator('#tab-list').getByText('Nguyễn Văn An', { exact: true }).waitFor();
  await capture(visitor, 'public-mobile.png');
  await visitor.locator('[data-tab="register"]').click();
  await visitor.locator('#regForm input[name="name"]').fill('Trần Bình');
  await visitor.locator('#regForm button[type="submit"]').click();
  await visitor.locator('#tab-list').getByText('Trần Bình', { exact: true }).waitFor();
  assert.equal(await visitor.evaluate(() => localStorage.getItem('alpha:travel_name')), 'Trần Bình');
  await go('trips', 'Quản lý chuyến đi');
  await page.getByRole('button', { name: '+ Tạo chuyến đi', exact: true }).click();
  await page.getByLabel('Tên nhóm', { exact: true }).fill('Nhóm B');
  await page.getByLabel('Tên chuyến đi', { exact: true }).fill('Nha Trang nhóm B');
  await page.getByLabel('Mã chuyến đi', { exact: false }).fill('beta');
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await page.locator('#pageTitle').getByText('Tổng quan', { exact: true }).waitFor();
  await go('members', 'Thành viên');
  assert.equal(await page.locator('#records tbody tr').count(), 0);
  await go('gallery', 'Album ảnh');
  assert.equal(await page.locator('#records tbody tr').count(), 0);
  await visitor.goto(origin + '/t/beta');
  await visitor.locator('#hero h1').waitFor();
  assert.equal(await visitor.locator('#tripGroup').textContent(), 'Nhóm B');
  assert.equal(await visitor.evaluate(() => localStorage.getItem('beta:travel_name')), null);
  await visitor.locator('[data-tab="register"]').click();
  await visitor.locator('#regForm input[name="name"]').fill('Trần Bình');
  await visitor.locator('#regForm button[type="submit"]').click();
  await visitor.locator('#tab-list').getByText('Trần Bình', { exact: true }).waitFor();
  assert.equal(await visitor.locator('#tab-list').getByText('Nguyễn Văn An', { exact: true }).count(), 0);
  await page.locator('#tripSelect').selectOption('alpha');
  await page.locator('#pageTitle').getByText('Tổng quan', { exact: true }).waitFor();
  await go('members', 'Thành viên');
  assert.equal(await page.locator('#records tbody tr').count(), 2);
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `admin member list fits ${width}px`);
    await visitor.setViewportSize({ width, height: 900 });
    assert.equal(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `public member list fits ${width}px`);
    if (width < 900) {
      assert.equal(await visitor.locator('.bottom-nav button:not(.nav-brand)').evaluateAll(buttons => buttons.every(button => {
        const box = button.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.width >= 40 && box.height >= 44;
      })), true, `all six navigation targets fit and are tappable at ${width}px`);
    }
  }
  await go('trips', 'Quản lý chuyến đi');
  await page.locator('[data-edit-trip="beta"]').click();
  await page.getByLabel('Mở link cho nhóm truy cập', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await page.locator('#pageTitle').getByText('Tổng quan', { exact: true }).waitFor();
  assert.equal((await visitor.goto(origin + '/t/beta')).status(), vercel ? 200 : 404);
  if (vercel) await visitor.locator('#errorMsg').getByText('Không tìm thấy chuyến đi', { exact: false }).waitFor();
  else await visitor.getByText('Chuyến đi không tồn tại hoặc đã đóng.', { exact: false }).waitFor();
  assert.equal((await visitor.goto(origin + '/t/alpha')).status(), 200);
  await visitor.locator('#hero h1').waitFor();
  const tripStore = fixture.app.locals.store.forTrip(await fixture.app.locals.store.trip('alpha'));
  for (let index = 0; index < 12; index++) {
    await tripStore.save('guide', { title: 'Destination ' + index, content: 'A long description for the trip. '.repeat(15) });
    await tripStore.save('schedule', { day: 'Day 1', time: '09:00', activity: 'Activity ' + index, note: 'Schedule notes. '.repeat(10) });
    await tripStore.save('comments', { name: 'Member ' + index, content: 'A message in the trip discussion. '.repeat(10) });
  }
  await visitor.reload();
  await visitor.locator('#hero h1').waitFor();
  const assertFrame = async tab => {
    const frame = await visitor.evaluate(tab => {
      const rect = element => { const box = element.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, height: box.height }; };
      const panel = document.querySelector('#tab-' + tab);
      return { viewport: innerHeight, pageHeight: document.documentElement.scrollHeight, pageWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth, y: scrollY, nav: rect(document.querySelector('.bottom-nav')), main: rect(document.querySelector('main')),
        panel: rect(panel), scrollbar: getComputedStyle(panel).scrollbarWidth,
        composer: tab === 'comments' ? rect(document.querySelector('#commentForm')) : null };
    }, tab);
    assert.ok(frame.pageHeight <= frame.viewport + 1, `no outer vertical scroll on ${tab}: ${JSON.stringify(frame)}`);
    assert.ok(frame.pageWidth <= frame.viewportWidth, `no outer horizontal scroll on ${tab}`);
    assert.equal(frame.y, 0, `document remains stationary on ${tab}`);
    assert.ok(frame.nav.top >= 0 && frame.nav.bottom <= frame.viewport + 1, `navigation stays on screen on ${tab}`);
    assert.ok(frame.panel.height > 0 && frame.main.bottom <= frame.viewport + 1, `content stays within app on ${tab}`);
    assert.equal(frame.scrollbar, 'none');
    if (frame.composer) assert.ok(frame.composer.bottom <= frame.panel.bottom + 1 && frame.composer.top >= frame.panel.top, 'chat composer stays visible');
  };
  let longPanels = 0;
  for (const size of [{ width: 360, height: 640 }, { width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1440, height: 900 }]) {
    await visitor.setViewportSize(size);
    for (const tab of ['trip', 'register', 'list', 'pay', 'spend', 'comments']) {
      await visitor.locator(`.bottom-nav button[data-tab="${tab}"]:not(.nav-brand)`).click();
      await assertFrame(tab);
      if (tab !== 'comments') {
        const scroll = await visitor.locator('#tab-' + tab).evaluate(panel => {
          panel.scrollTop = panel.scrollHeight;
          return { needed: panel.scrollHeight > panel.clientHeight + 1, top: panel.scrollTop };
        });
        if (scroll.needed) { assert.ok(scroll.top > 0, `long ${tab} content remains reachable`); longPanels++; }
      } else {
        assert.ok(await visitor.locator('#commentList').evaluate(list => list.scrollHeight > list.clientHeight), 'long chat uses its own scroll area');
      }
    }
  }
  assert.ok(longPanels > 0, 'long content was tested');
  await visitor.setViewportSize({ width: 390, height: 420 });
  await visitor.locator('#commentForm textarea').focus();
  await assertFrame('comments');
  await visitor.goto(origin);
  await visitor.setViewportSize({ width: 360, height: 420 });
  assert.ok(await visitor.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'join page fits a small screen');
  assert.deepEqual(errors, [], 'no uncaught browser errors');
  console.log('Browser smoke passed: trip isolation, mobile/desktop, fixed viewport on all six tabs, hidden scrollbars, reachable long content, landscape and chat composer on a reduced viewport.');
  if (screenshots) console.log('Screenshots saved to test-results/');
} finally {
  try { if (browser) await browser.close(); }
  finally { await fixture.close(); }
}
