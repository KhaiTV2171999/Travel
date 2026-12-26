import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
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
  await page.screenshot({ path: resolve('test-results', name), fullPage: true, animations: 'disabled' });
};
let browser;
try {
  browser = await chromium.launch({ ...(process.env.PW_EXECUTABLE_PATH ? { executablePath: process.env.PW_EXECUTABLE_PATH } : { channel: 'chrome' }), headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const go = async (key, label) => {
    if (page.viewportSize().width <= 760) await page.locator('#pageSelect').selectOption(key);
    else {
      const tab = page.locator(`#pageTabs [data-page="${key}"]`);
      if (!await tab.isVisible()) {
        const parent = { rooms: 'Thành viên', info: 'Nội dung chuyến đi', gallery: 'Nội dung chuyến đi', expenses: 'Chi tiêu', trips: 'Cài đặt' }[key] || label;
        await page.locator('#navigation').getByRole('button', { name: parent, exact: true }).click();
      }
      if (await tab.isVisible()) await tab.click();
    }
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
  await page.getByLabel('Tên chuyến đi', { exact: true }).fill('Du lịch Ninh Bình');
  await page.getByLabel('Mã chuyến đi', { exact: false }).fill('alpha');
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await page.locator('#pageTitle').getByText('Tổng quan', { exact: true }).waitFor();
  await go('info', 'Thông tin chuyến đi');
  await page.getByLabel('Tên chuyến đi', { exact: true }).fill('Cuối tuần ở Ninh Bình');
  await page.getByLabel('Địa điểm', { exact: true }).fill('Ninh Bình');
  await page.getByLabel('Ngày đi', { exact: true }).fill('2027-10-17');
  await page.getByLabel('Ngày về', { exact: true }).fill('2027-10-18');
  await page.getByLabel('Tạm thu / người lớn (đ)', { exact: true }).fill('2500000');
  const image = await sharp({ create: { width: 1000, height: 650, channels: 3, background: '#438475' } }).png().toBuffer();
  const cover = await readFile(new URL('../assets/travel-landscape.webp', import.meta.url));
  await page.locator('[data-image-field="anh_bia"]').setInputFiles({ name: 'cover.webp', mimeType: 'image/webp', buffer: cover });
  await page.getByText('Đã tải ảnh. Bấm lưu để sử dụng.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Lưu thông tin chuyến đi' }).click();
  await page.getByText('Đã lưu thông tin chuyến đi', { exact: true }).waitFor();
  await go('members', 'Thành viên');
  await page.getByRole('button', { name: '+ Thêm mới' }).click();
  await page.getByLabel('Tên', { exact: true }).fill('Nguyễn Văn An');
  await page.getByLabel('Xếp phòng', { exact: true }).fill('102');
  await page.getByLabel('Đã nhận (đ)', { exact: true }).fill('2500000');
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await page.locator('#records').getByText('Nguyễn Văn An', { exact: true }).waitFor();
  await go('gallery', 'Album ảnh');
  await page.locator('#albumUpload').setInputFiles([{ name: 'Da Lat.png', mimeType: 'image/png', buffer: image }, { name: 'Ho Xuan Huong.png', mimeType: 'image/png', buffer: image }]);
  await page.getByText('Đã tải 2/2 ảnh', { exact: true }).waitFor();
  assert.equal(await page.locator('#records .media-card').count(), 2);
  await go('expenses', 'Chi tiêu');
  await page.getByRole('button', { name: '+ Thêm mới' }).click();
  await page.getByLabel('Nội dung', { exact: true }).fill('Ăn sáng');
  await page.getByLabel('Số tiền (đ)', { exact: true }).fill('100000');
  await page.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
  await page.locator('#records').getByText('Ăn sáng', { exact: true }).waitFor();
  // Dự trù chi phí: nhập thẳng vào bảng, đổi tên nhóm, gán thành viên, dán từ Excel.
  await go('estimates', 'Dự trù chi phí');
  const saved = () => page.locator('#saveState').getByText('✓ Đã lưu', { exact: true }).waitFor();
  await page.getByRole('button', { name: '+ Thêm nhóm', exact: true }).click();
  await page.keyboard.type('Về trễ');
  await page.getByRole('button', { name: '+ Thêm khoản', exact: true }).first().click(); // bấm nút ngay khi đang gõ dở vẫn lưu
  await page.locator('.sheet-detail [data-field=item]:focus').waitFor();
  await page.keyboard.type('Vé máy bay');
  for (const value of ['vé', '1.000.000', '2']) { await page.keyboard.press('Tab'); await page.keyboard.type(value); }
  await page.keyboard.press('Tab');
  await page.locator('.sheet-detail .sum').first().getByText('2.000.000', { exact: true }).waitFor();
  await page.getByRole('button', { name: '+ Thêm khoản', exact: true }).nth(1).click();
  await page.keyboard.type('Trả phòng muộn');
  for (const value of ['', '1200000', '0,5']) { await page.keyboard.press('Tab'); if (value) await page.keyboard.type(value); }
  await page.keyboard.press('Enter'); // cuối nhóm → thêm dòng mới
  await page.waitForFunction(() => document.querySelectorAll('.sheet-detail [data-field=item]').length === 3);
  const focused = page.locator('.sheet-detail [data-field=item]').last();
  await focused.evaluate(el => {
    const data = new DataTransfer(); data.setData('text/plain', 'Ăn tối\tbữa\t250.000\t2\t1\t500.000\tHải sản\r\nTaxi\tchuyến\t100.000\t1\t\t\t\r\n');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await saved();
  await page.locator('[data-kind=estimateGroups][data-field=name]').fill('Về muộn');
  await page.keyboard.press('Tab');
  await saved();
  await go('members', 'Thành viên');
  await page.getByLabel('Nhóm của Nguyễn Văn An', { exact: true }).selectOption('Về muộn');
  await page.getByText('Đã lưu', { exact: true }).waitFor();
  await go('rooms', 'Ghép phòng');
  await page.getByRole('button', { name: 'Đưa Nguyễn Văn An ra khỏi phòng', exact: true }).click();
  await page.getByLabel('Nguyễn Văn An ghép với', { exact: true }).selectOption('alone');
  await page.getByText('Cần ghép thêm 1', { exact: true }).waitFor();
  await page.getByLabel('Tên phòng 1', { exact: true }).fill('201');
  await page.keyboard.press('Tab');
  await page.getByLabel('Tên phòng 201', { exact: true }).waitFor();
  await capture(page, 'admin-rooms.png');
  await go('estimates', 'Dự trù chi phí');
  const estimate = (await (await page.request.get(origin + '/api/admin/trips/alpha/data')).json()).data;
  assert.deepEqual(estimate.estimates.map(({ item, group, price, qty, split, note }) => [item, group, price, qty, split, note]), [
    ['Vé máy bay', '', 1000000, 2, 1, ''], ['Trả phòng muộn', 'Về muộn', 1200000, 0.5, 1, ''],
    ['Ăn tối', 'Về muộn', 250000, 2, 1, 'Hải sản'], ['Taxi', 'Về muộn', 100000, 1, 0, ''],
  ]);
  assert.deepEqual(estimate.estimateGroups.map(g => g.name), ['Về muộn']);
  assert.equal(estimate.members[0].team, 'Về muộn');
  assert.equal(estimate.members[0].paid, 2500000);
  assert.equal(estimate.members[0].room, '201');
  await page.locator('.sheet-summary').getByText('3.200.000', { exact: true }).first().waitFor();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Xóa Taxi', exact: true }).click();
  await saved();
  await page.locator('.sheet-summary').getByText('3.100.000', { exact: true }).first().waitFor();
  await capture(page, 'admin-estimate.png');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, 'admin-estimate-mobile.png');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'estimate sheet fits mobile width');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  assert.ok(await page.locator('#pageSelect').evaluate(el => el.getBoundingClientRect().top >= 0), 'mobile section switcher stays reachable');
  await go('overview', 'Tổng quan');
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'a new admin section starts at the top');
  await page.setViewportSize({ width: 1440, height: 1000 });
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
  assert.equal(await visitor.locator('.join-visual img').evaluate(async img => {
    await img.decode();
    return img.naturalWidth > 0;
  }), true, 'landing artwork is served');
  await capture(visitor, 'join-mobile.png');
  if (screenshots) {
    await visitor.setViewportSize({ width: 1440, height: 900 });
    await capture(visitor, 'join-desktop.png');
    await visitor.setViewportSize({ width: 390, height: 844 });
  }
  await visitor.getByLabel('Mã chuyến đi', { exact: true }).fill('not-a-real-trip');
  await visitor.getByRole('button', { name: 'Vào chuyến đi →', exact: true }).click();
  await visitor.locator('#joinError').getByText('Không tìm thấy chuyến đi', { exact: false }).waitFor();
  await visitor.getByLabel('Mã chuyến đi', { exact: true }).fill('alpha');
  await visitor.getByRole('button', { name: 'Vào chuyến đi →', exact: true }).click();
  await visitor.waitForURL(origin + '/t/alpha');
  await visitor.locator('#hero h1').waitFor();
  assert.match(await visitor.locator('#hero h1').textContent(), /Ninh Bình/);
  assert.equal(await visitor.locator('#hero img').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }), true);
  assert.equal(await visitor.locator('[data-tab="schedule"]').isVisible(), false);
  await visitor.locator('#crowd [data-go="register"]').click();
  await visitor.locator('#regForm').waitFor({ state: 'visible' });
  await visitor.locator('#familyToggle').check();
  await capture(visitor, 'public-register.png');
  await visitor.locator('#familyToggle').uncheck();
  await visitor.locator('#cancelRegister').click();
  await visitor.locator('#tab-trip').waitFor({ state: 'visible' });
  await visitor.locator('.bottom-nav [data-tab="trip"]:not(.nav-brand)').click();
  await visitor.locator('[data-tab="finance"]').click();
  await visitor.locator('#spendBox').getByText('2.400.000 đ', { exact: true }).waitFor();
  await capture(visitor, 'public-fund.png');
  await visitor.locator('[data-tab="estimate"]').click();
  await visitor.locator('#estimateBox').getByText('Dự trù chi phí', { exact: true }).waitFor();
  await visitor.locator('#estimateBox summary').click();
  await visitor.locator('#estimateBox').getByText('Nguyễn Văn An', { exact: false }).waitFor();
  await visitor.locator('#estimateBox summary').click();
  assert.equal(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'estimate fits mobile width');
  await capture(visitor, 'public-estimate.png');
  await visitor.locator('[data-tab="pay"]').click();
  assert.equal(await visitor.locator('#payBox .qr').count(), 0, 'no default QR when not configured');
  await visitor.getByText('Chưa có mã QR chuyển khoản.', { exact: false }).waitFor();

  // Người tổ chức tải QR của mình lên, lưu và gỡ ảnh trong admin.
  await go('info', 'Thông tin chuyến đi');
  await page.getByLabel('Ngân hàng', { exact: true }).fill('MB');
  await page.getByLabel('Số tài khoản', { exact: true }).fill('0123456789');
  await page.getByLabel('Chủ tài khoản', { exact: true }).fill('TAI KHOAN KIEM THU');
  await page.locator('[data-image-field="anh_qr"]').setInputFiles({ name: 'my-qr.png', mimeType: 'image/png', buffer: image });
  await page.locator('[data-upload-status="anh_qr"]').getByText('Đã tải ảnh. Bấm lưu để sử dụng.', { exact: true }).waitFor();
  const saveInfo = async () => {
    const response = page.waitForResponse(response => /\/api\/admin\/trips\/[^/]+\/info$/.test(response.url()) && response.request().method() === 'PUT');
    await page.getByRole('button', { name: 'Lưu thông tin chuyến đi' }).click();
    assert.equal((await response).status(), 200);
    await page.waitForFunction(() => !document.querySelector('#infoForm button[type=submit]').disabled);
  };
  await saveInfo();
  await visitor.reload();
  await visitor.locator('#hero h1').waitFor();
  await visitor.locator('[data-tab="finance"]').click();
  await visitor.locator('[data-tab="pay"]').click();
  const qr = visitor.getByRole('img', { name: 'Mã QR nhận tiền', exact: true });
  await qr.waitFor();
  assert.match(await qr.getAttribute('src'), /^\/uploads\/.+\.webp$/);
  await qr.evaluate(image => image.decode());
  await qr.click();
  await visitor.getByRole('dialog', { name: 'Xem ảnh' }).waitFor();
  await visitor.keyboard.press('Escape');
  await visitor.locator('.lightbox').waitFor({ state: 'detached' });
  await page.getByLabel('Ảnh QR chuyển khoản', { exact: true }).fill('');
  await saveInfo();
  await visitor.reload();
  await visitor.locator('#hero h1').waitFor();
  await visitor.locator('[data-tab="finance"]').click();
  await visitor.locator('[data-tab="pay"]').click();
  assert.equal(await visitor.locator('#payBox .qr').count(), 0, 'removed QR does not fall back to old image');
  await visitor.getByText('Bạn có thể chuyển khoản bằng thông tin tài khoản bên dưới.', { exact: false }).waitFor();
  assert.deepEqual(legacyQrRequests, [], 'no requests for removed QR assets');
  await visitor.locator('[data-tab="list"]').click();
  await visitor.locator('#tab-list').getByText('Nguyễn Văn An', { exact: true }).waitFor();
  await capture(visitor, 'public-mobile.png');
  await visitor.locator('[data-go="register"]:visible').click();
  await visitor.locator('#regForm input[name="name"]').fill('Trần Bình');
  await visitor.locator('#regForm button[type="submit"]').click();
  await visitor.locator('#tab-list').getByText('Trần Bình', { exact: true }).waitFor();
  assert.equal(await visitor.evaluate(() => localStorage.getItem('alpha:travel_name')), 'Trần Bình');
  await visitor.locator('[data-tab="finance"]').click();
  await visitor.locator('#payFor').waitFor();
  assert.equal(await visitor.locator('#payFor').inputValue(), 'Trần Bình');
  await capture(visitor, 'public-payment.png');
  const payment = visitor.locator('#payBox [data-mark="Trần Bình"]');
  for (const paid of [true, false]) {
    visitor.once('dialog', dialog => dialog.accept());
    const savedPayment = visitor.waitForResponse(response =>
      response.url().endsWith('/api/trips/alpha') && response.request().method() === 'POST');
    await payment.click();
    assert.equal((await savedPayment).status(), 200);
    await visitor.waitForFunction(expected => {
      const checkbox = document.querySelector('#payBox [data-mark]');
      return checkbox && !checkbox.disabled && checkbox.checked === expected;
    }, paid);
  }
  await visitor.locator('#payFor').selectOption('Nguyễn Văn An');
  assert.equal(await visitor.locator('#payBox [data-mark]').count(), 0, 'a confirmed payment cannot be toggled');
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
  await visitor.locator('[data-go="register"]:visible').click();
  await visitor.locator('#regForm input[name="name"]').fill('Trần Bình');
  await visitor.locator('#regForm button[type="submit"]').click();
  await visitor.locator('#tab-list').getByText('Trần Bình', { exact: true }).waitFor();
  assert.equal(await visitor.locator('#tab-list').getByText('Nguyễn Văn An', { exact: true }).count(), 0);
  await page.locator('#tripSelect').selectOption('alpha');
  await page.locator('#pageTitle').getByText('Tổng quan', { exact: true }).waitFor();
  await go('members', 'Thành viên');
  assert.equal(await page.locator('#records tbody tr').count(), 2);
  // Ghép hai người ở cùng nhau ngay trong danh sách.
  await page.getByLabel('Trần Bình ghép với', { exact: true }).selectOption({ label: 'Nguyễn Văn An' });
  await page.getByText('Đã lưu', { exact: true }).waitFor();
  // Đổi sang ở riêng rồi ghép lại với người đang ở một mình.
  await page.getByLabel('Trần Bình ghép với', { exact: true }).selectOption('alone');
  await page.getByLabel('Nguyễn Văn An ghép với', { exact: true }).selectOption({ label: 'Trần Bình' });
  await page.waitForFunction(() => document.querySelector('[aria-label="Trần Bình ghép với"]').selectedOptions[0].textContent === 'Nguyễn Văn An');
  await page.getByText('Đã lưu', { exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  await page.reload();
  await page.locator('#pageTitle').getByText('Tổng quan', { exact: true }).waitFor();
  const paired = (await (await page.request.get(origin + '/api/admin/trips/alpha/data')).json()).data.members;
  assert.ok(paired.length === 2 && paired[0].room && paired[0].room === paired[1].room, 'two people are paired in one room');
  await visitor.goto(origin + '/t/alpha');
  await visitor.locator('[data-tab="list"]').click();
  await visitor.locator('#memberList').getByText('Ghép với Trần Bình', { exact: false }).waitFor();
  await visitor.locator('#memberList').getByText('Ghép với Nguyễn Văn An', { exact: false }).waitFor();
  await go('members', 'Thành viên');
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `admin member list fits ${width}px`);
    await visitor.setViewportSize({ width, height: 900 });
    assert.equal(await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `public member list fits ${width}px`);
    if (width < 900) {
      assert.equal(await visitor.locator('.bottom-nav button:not(.nav-brand):visible').evaluateAll(buttons => buttons.every(button => {
        const box = button.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.width >= 40 && box.height >= 44;
      })), true, `all available navigation targets fit and are tappable at ${width}px`);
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
  const firstActivities = [['07:00', 'Tập trung & khởi hành'], ['09:30', 'Đi thuyền Tràng An'], ['12:00', 'Ăn trưa cùng nhóm']];
  for (let index = 0; index < 12; index++) {
    const [time, activity] = firstActivities[index] || ['15:00', 'Hoạt động ' + index];
    await tripStore.save('guide', { title: index ? 'Điểm đến ' + index : 'Tràng An', content: 'Nhớ mang theo nước uống và có mặt tại điểm hẹn trước giờ khởi hành. '.repeat(8) });
    await tripStore.save('schedule', { day: 'Ngày 1 (17/10)', time, activity, note: 'Có mặt tại điểm hẹn trước giờ khởi hành. '.repeat(6) });
    await tripStore.save('comments', { name: 'Member ' + index, content: 'A message in the trip discussion. '.repeat(10) });
  }
  await tripStore.save('schedule', { day: 'Ngày 2 (18/10)', time: '08:00', activity: 'Tham quan Hang Múa' });
  await visitor.reload();
  await visitor.locator('#hero h1').waitFor();
  await visitor.locator('.bottom-nav [data-tab="schedule"]').click();
  await visitor.locator('#scheduleList').getByText('Hoạt động 11', { exact: true }).waitFor();
  assert.equal(await visitor.locator('[data-tab="schedule"]').getAttribute('aria-current'), 'page');
  assert.equal(await visitor.locator('#hero').isVisible(), false);
  await visitor.setViewportSize({ width: 390, height: 844 });
  await visitor.locator('#daySelect').selectOption({ label: 'Ngày 2 (18/10)' });
  assert.equal(await visitor.locator('#scheduleList .day:visible').count(), 1);
  await visitor.getByText('Tham quan Hang Múa', { exact: true }).waitFor();
  await visitor.locator('#daySelect').selectOption('');
  const noteToggle = visitor.locator('#scheduleList [data-more]').first();
  await noteToggle.click();
  assert.equal(await noteToggle.getAttribute('aria-expanded'), 'true');
  await noteToggle.click();
  const tripPanel = visitor.locator('#tab-schedule');
  await tripPanel.hover();
  await visitor.mouse.wheel(0, 620);
  await visitor.waitForFunction(() => document.querySelector('#tab-schedule').scrollTop >= 500);
  const readingPosition = await tripPanel.evaluate(panel => panel.scrollTop);
  await visitor.locator('#backTop').waitFor();
  await capture(visitor, 'schedule-scrolled.png');
  await visitor.locator('[data-tab="list"]').click();
  await visitor.locator('[data-tab="schedule"]').click();
  assert.equal(await tripPanel.evaluate(panel => panel.scrollTop), readingPosition, 'returning preserves scroll');
  await visitor.locator('.bottom-nav [data-tab="trip"]:not(.nav-brand)').click();
  assert.equal(await visitor.locator('#tab-trip').evaluate(panel => panel.scrollTop), 0);
  await visitor.locator('[data-tab="schedule"]').click();
  assert.equal(await tripPanel.evaluate(panel => panel.scrollTop), readingPosition, 'subsections keep separate positions');
  await visitor.locator('#backTop').click();
  assert.equal(await tripPanel.evaluate(panel => panel.scrollTop), 0);
  await capture(visitor, 'public-schedule-mobile.png');
  await visitor.locator('.bottom-nav [data-tab="trip"]:not(.nav-brand)').click();
  await visitor.mouse.move(1, 1);
  await capture(visitor, 'public-overview-mobile.png');
  if (screenshots) {
    await visitor.setViewportSize({ width: 1440, height: 900 });
    await capture(visitor, 'public-overview-desktop.png');
  }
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
    const navTargets = visitor.locator('.bottom-nav button:not(.nav-brand):visible');
    assert.equal(await navTargets.count(), 5);
    assert.ok(await navTargets.evaluateAll(buttons => buttons.every(button => {
      const box = button.getBoundingClientRect();
      return box.width >= 44 && box.height >= 44 && box.right <= innerWidth && box.left >= 0;
    })), 'all primary navigation buttons fit');
    for (const tab of ['trip', 'schedule', 'list', 'register', 'estimate', 'pay', 'spend', 'comments']) {
      if (tab === 'register') {
        await visitor.locator('#addMember').click();
      } else {
        if (tab === 'estimate') await visitor.locator('[data-tab="finance"]').click();
        await visitor.locator(`button[data-tab="${tab}"]:not(.nav-brand)`).click();
      }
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
  await visitor.locator('#commentForm textarea').fill('Tin nhắn nhiều dòng\n'.repeat(5));
  await assertFrame('comments');
  await capture(visitor, 'chat-compact.png');
  await visitor.goto(origin);
  await visitor.setViewportSize({ width: 360, height: 420 });
  assert.ok(await visitor.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1), 'join page fits a small screen');
  assert.deepEqual(errors, [], 'no uncaught browser errors');
  console.log('Browser smoke passed: trip isolation, mobile/desktop, fixed viewport across trip, itinerary, members, registration, finances and chat, hidden scrollbars, reachable long content, landscape and chat composer on a reduced viewport.');
  if (screenshots) console.log('Screenshots saved to test-results/');
} finally {
  try { if (browser) await browser.close(); }
  finally { await fixture.close(); }
}
