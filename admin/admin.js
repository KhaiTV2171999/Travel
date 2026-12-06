import { collections, infoFields, tripFields } from './schema.js';

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const money = value => new Intl.NumberFormat('vi-VN').format(value || 0) + ' đ';
const state = { csrf: '', data: null, trip: null, trips: [], switching: false, page: 'trips', editing: null, query: '', dirty: false, uploads: 0 };
const pages = { trips: 'Quản lý chuyến đi', overview: 'Tổng quan', info: 'Thông tin chuyến đi', ...Object.fromEntries(Object.entries(collections).map(([key, def]) => [key, def.label])), media: 'Thư viện ảnh', backup: 'Nhập / xuất dữ liệu chuyến' };
const notes = {
  trips: 'Mỗi nhóm có mã và link riêng. Dữ liệu của các chuyến được quản lý độc lập.',
  overview: 'Một nơi để chuẩn bị và theo dõi chuyến đi.', info: 'Thay đổi được hiển thị trên trang người dùng sau khi tải lại.',
  members: 'Xếp phòng, chỉnh đăng ký và xác nhận số tiền thực nhận. Người lớn đi cùng không bao gồm người đăng ký.',
  gallery: 'Tải ảnh từ máy hoặc thêm link ảnh cho chuyến đi.',
  media: 'Ảnh đã tải lên. Chỉ có thể xóa những ảnh chưa được sử dụng.',
  backup: 'Xuất hoặc nhập nội dung của chuyến đang chọn. Các chuyến khác không thay đổi.',
};
const columns = {
  members: ['name', 'adults', 'children', 'room', 'paid', 'claimed'],
  schedule: ['day', 'time', 'activity', 'place'], guide: ['title', 'content', 'image'],
  food: ['title', 'address', 'image'], hotel: ['title', 'address', 'phone', 'image'],
  gallery: ['name', 'url'], budget: ['item', 'amount', 'note'],
  expenses: ['date', 'item', 'group', 'amount', 'payer', 'image'], comments: ['name', 'content', 'time'],
};

async function api(path, options = {}) {
  const headers = { 'X-CSRF-Token': state.csrf, ...options.headers };
  if (options.body && typeof options.body === 'string') headers['Content-Type'] = 'application/json';
  const global = ['/login', '/logout', '/session', '/trips'].includes(path) || path.startsWith('/trips/');
  if (!global && !state.trip) throw new Error('Chọn chuyến đi trước khi thao tác');
  const prefix = '/api/admin' + (global ? '' : '/trips/' + encodeURIComponent(state.trip.slug));
  let response;
  try { response = await fetch(prefix + path, { ...options, headers }); }
  catch { throw new Error('Không kết nối được. Kiểm tra mạng rồi thử lại nhé.'); }
  let result;
  try { result = await response.json(); }
  catch { throw new Error('Dịch vụ đang khởi động hoặc tạm gián đoạn. Vui lòng thử lại sau.'); }
  if (!response.ok || !result.ok) {
    if (response.status === 401 && path !== '/login') showLogin();
    throw new Error(result.error || 'Không thể xử lý yêu cầu');
  }
  return result.data;
}
function toast(message) {
  $('#toast').textContent = message; $('#toast').hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => { $('#toast').hidden = true; }, 3500);
}
function pageError(error) { $('#pageError').hidden = false; $('#pageError').textContent = error.message; }
function busy(button, text) {
  const label = button.textContent; button.disabled = true; button.textContent = text;
  return () => { button.disabled = false; button.textContent = label; };
}
function showLogin() {
  $('#boot').hidden = true; $('#workspace').hidden = true; $('#loginPage').hidden = false;
  if ($('#editor').open) $('#editor').close();
  state.csrf = ''; state.data = null; state.trip = null; state.trips = []; state.dirty = false;
  $('#loginForm').elements.username.focus();
}
async function enter(session) {
  state.csrf = session.csrf;
  $('#username').textContent = session.username;
  $('#boot').hidden = true; $('#loginPage').hidden = true; $('#workspace').hidden = false;
  $('#navigation').innerHTML = Object.entries(pages).map(([key, label]) => `<button type="button" data-page="${key}">${esc(label)}</button>`).join('');
  $('#pageSelect').innerHTML = Object.entries(pages).map(([key, label]) => `<option value="${key}">${esc(label)}</option>`).join('');
  await navigate('trips', true);
}
async function reload() {
  const slug = state.trip.slug;
  const data = await api('/data');
  if (state.trip?.slug !== slug) return;
  state.data = data;
  state.trip.name = data.info.ten_chuyen_di;
  const listed = state.trips.find(trip => trip.slug === slug);
  if (listed) listed.name = data.info.ten_chuyen_di;
  renderTripSelect();
  $('#tripTitle').textContent = state.trip.groupName + ' · ' + data.info.ten_chuyen_di;
}
function renderTripSelect() {
  $('#tripSelect').innerHTML = '<option value="">Chọn chuyến đi</option>' + state.trips.map(trip => `<option value="${esc(trip.slug)}" ${trip.slug === state.trip?.slug ? 'selected' : ''}>${esc(trip.groupName)} · ${esc(trip.name)}${trip.active ? '' : ' (đã đóng)'}</option>`).join('');
  $('#tripSelect').disabled = !state.trips.length || state.switching;
  document.querySelectorAll('#navigation [data-page]').forEach(button => { button.disabled = state.switching || (!state.trip && button.dataset.page !== 'trips'); });
  $('#pageSelect').disabled = state.switching;
  Array.from($('#pageSelect').options).forEach(option => { option.disabled = !state.trip && option.value !== 'trips'; });
  $('#viewTripLink').href = state.trip ? '/t/' + state.trip.slug : '/';
}
async function selectTrip(slug, force = false) {
  if (state.switching || state.uploads || (!force && !leaveEdits())) { renderTripSelect(); return; }
  const trip = state.trips.find(trip => trip.slug === slug);
  if (!trip) { renderTripSelect(); return; }
  const previous = state.trip;
  state.switching = true; state.trip = trip; renderTripSelect();
  try { await reload(); state.dirty = false; await navigate('overview', true); }
  catch (error) { state.trip = previous; pageError(error); }
  finally { state.switching = false; renderTripSelect(); }
}
async function tripsPage() {
  state.trips = await api('/trips'); renderTripSelect();
  $('#pageActions').innerHTML = '<button type="button" class="primary" data-create-trip>+ Tạo chuyến đi</button>';
  $('#pageContent').innerHTML = state.trips.length ? state.trips.map(trip => `<section class="panel"><h2>${esc(trip.name)}</h2><p class="muted">${esc(trip.groupName)} · ${trip.active ? 'Đang mở' : 'Đã đóng link'}</p><p><code>/t/${esc(trip.slug)}</code></p><div class="actions"><button class="primary" data-select-trip="${esc(trip.slug)}">Quản lý chuyến này</button><button data-edit-trip="${esc(trip.slug)}">Sửa nhóm / trạng thái</button><button data-copy-trip="${esc(trip.slug)}">Sao chép link</button></div></section>`).join('') : '<div class="empty">Chưa có chuyến đi. Tạo chuyến đầu tiên để cấp link riêng cho nhóm.</div>';
}
function openTripEditor(slug) {
  const trip = slug ? state.trips.find(trip => trip.slug === slug) : { active: true };
  state.editing = { key: 'trips', id: slug || null };
  $('#editorTitle').textContent = slug ? 'Sửa chuyến đi' : 'Tạo chuyến đi cho nhóm';
  $('#recordFields').innerHTML = fieldsHtml(tripFields, trip);
  $('#recordForm').elements.namedItem('slug').readOnly = !!slug;
  $('#recordError').textContent = '';
  $('#editor').showModal();
}
function leaveEdits() { return !state.dirty || confirm('Bạn có thay đổi chưa lưu. Bỏ các thay đổi này?'); }
async function navigate(page, force = false) {
  if (state.uploads && !force) return toast('Chờ tải ảnh xong trước khi chuyển mục');
  if (!force && !leaveEdits()) return;
  if (!state.trip && page !== 'trips') page = 'trips';
  state.dirty = false; state.page = page; state.query = '';
  $('#pageSelect').value = page;
  $('#tripTitle').textContent = state.trip && state.data ? state.trip.groupName + ' · ' + state.data.info.ten_chuyen_di : 'Quản trị các chuyến đi';
  $('#pageTitle').textContent = pages[page];
  $('#pageNote').textContent = notes[page] || 'Thêm, sửa hoặc xóa nội dung của chuyến đi.';
  $('#pageError').hidden = true; $('#pageActions').innerHTML = '';
  document.querySelectorAll('[data-page]').forEach(el => el.setAttribute('aria-current', el.dataset.page === page ? 'page' : 'false'));
  try {
    if (page === 'trips') await tripsPage();
    else if (page === 'overview') overview();
    else if (page === 'info') infoPage();
    else if (page === 'media') await mediaPage();
    else if (page === 'backup') backupPage();
    else listPage();
  } catch (error) { pageError(error); }
}
function overview() {
  const data = state.data;
  const adults = data.members.reduce((sum, member) => sum + 1 + member.adults, 0);
  const children = data.members.reduce((sum, member) => sum + member.children, 0);
  const received = data.members.reduce((sum, member) => sum + member.paid, 0);
  const spent = data.expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const stats = [['Người tham gia', adults + children], ['Đăng ký', data.members.length], ['Đã nhận', money(received)], ['Đã chi', money(spent)]];
  $('#pageContent').innerHTML = `<div class="stats">${stats.map(([label, value]) => `<article class="stat"><small>${label}</small><strong>${esc(value)}</strong></article>`).join('')}</div>
    <section class="panel share-panel"><h2>Link của ${esc(state.trip.groupName)}</h2><p class="muted">${state.trip.active ? 'Gửi link này cho thành viên để vào đúng chuyến của nhóm.' : 'Link đang đóng. Mở lại trong Quản lý chuyến đi khi nhóm cần truy cập.'}</p><a href="/t/${esc(state.trip.slug)}" target="_blank" rel="noopener">${esc(location.origin + '/t/' + state.trip.slug)}</a><button type="button" data-copy-trip="${esc(state.trip.slug)}">Sao chép link</button></section>
    <section class="panel"><h2>Chuyến đi của bạn</h2>
    ${[['Tên chuyến đi', data.info.ten_chuyen_di], ['Địa điểm', data.info.dia_diem || 'Chưa cập nhật'], ['Ngày đi', data.info.ngay_di || 'Chưa cập nhật'], ['Thành viên', `${adults} người lớn · ${children} trẻ em`], ['Quỹ còn lại', money(received - spent)], ['Tự báo nộp chờ kiểm tra', data.members.filter(m => m.claimed > m.paid).length + ' đăng ký']].map(([label, value]) => `<div class="summary-line"><span>${label}</span><b>${esc(value)}</b></div>`).join('')}</section>
    <section class="panel"><h2>Chuẩn bị chuyến đi</h2><p class="muted">Cập nhật thông tin, xếp phòng và ghi lại chi phí ngay tại đây.</p><div class="shortcuts"><button data-go="info">Sửa thông tin →</button><button data-go="members">Quản lý thành viên →</button><button data-go="expenses">Ghi chi tiêu →</button><button data-go="gallery">Thêm ảnh →</button></div></section>`;
}

function fieldsHtml(fields, row = {}) {
  return Object.entries(fields).map(([key, field]) => {
    const value = row[key] ?? '';
    const attrs = `name="${key}" ${field.required ? 'required' : ''} ${field.max && field.type !== 'number' ? `maxlength="${field.max}"` : ''}`;
    if (field.type === 'checkbox') return `<label class="field checkbox"><input type="checkbox" ${attrs} ${value ? 'checked' : ''}>${esc(field.label)}</label>`;
    if (field.type === 'textarea') return `<label class="field wide">${esc(field.label)}<textarea ${attrs}>${esc(value)}</textarea></label>`;
    if (field.type === 'image') return `<div class="field wide"><label>${esc(field.label)}<input type="text" ${attrs} value="${esc(value)}" placeholder="Tải ảnh lên hoặc dán link http(s)"></label>
      <div class="image-tools"><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-image-field="${key}" aria-label="Tải ${esc(field.label)} lên"><img class="image-preview" data-preview="${key}" alt="Xem trước ${esc(field.label)}" ${value ? `src="${esc(value)}"` : 'hidden'}></div><small>JPEG, PNG, WebP, GIF · tối đa 10 MB/ảnh · GIF được lưu thành ảnh tĩnh.</small><small data-upload-status="${key}" role="status"></small></div>`;
    return `<label class="field">${esc(field.label)}<input type="${field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'}" ${attrs} value="${esc(value)}" ${field.type === 'number' ? `min="0" max="${field.max}" step="1"` : ''}></label>`;
  }).join('');
}
function readForm(form, fields) {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => {
    const input = form.elements.namedItem(key);
    return [key, field.type === 'checkbox' ? input.checked : field.type === 'number' ? Number(input.value || 0) : input.value];
  }));
}
function infoPage() {
  $('#pageContent').innerHTML = `<form id="infoForm" class="panel"><div class="form-grid">${fieldsHtml(infoFields, state.data.info)}</div><div class="form-footer"><button class="primary" type="submit">Lưu thông tin chuyến đi</button></div></form>`;
}
function listPage() {
  const key = state.page;
  $('#pageActions').innerHTML = `<button class="primary" type="button" data-add>+ Thêm mới</button>${key === 'gallery' ? '<input class="file-picker" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple id="albumUpload" aria-label="Tải nhiều ảnh vào album">' : ''}`;
  $('#pageContent').innerHTML = '<input class="search" id="search" placeholder="Tìm trong danh sách…" aria-label="Tìm kiếm"><div id="records"></div>';
  renderRecords();
}
function renderRecords() {
  const key = state.page, def = collections[key];
  const rows = state.data[key].filter(row => Object.values(row).some(value => String(value).toLocaleLowerCase('vi').includes(state.query)));
  if (!rows.length) { $('#records').innerHTML = `<div class="empty">${state.query ? 'Không có kết quả phù hợp.' : 'Chưa có dữ liệu. Chọn “Thêm mới” để bắt đầu.'}</div>`; return; }
  const keys = columns[key];
  const cell = (fieldKey, row) => {
    const field = def.fields[fieldKey], value = row[fieldKey];
    if (field.type === 'image') return value ? `<img class="thumb" src="${esc(value)}" alt="${esc(row.title || row.name || row.item || '')}" loading="lazy">` : '—';
    if (['paid', 'claimed', 'amount'].includes(fieldKey)) return esc(money(value));
    return esc(String(value ?? '').slice(0, 140)) || '—';
  };
  $('#records').innerHTML = `<div class="table-wrap"><table><thead><tr>${keys.map(k => `<th>${esc(def.fields[k].label)}</th>`).join('')}<th>Thao tác</th></tr></thead><tbody>${rows.map(row => `<tr>${keys.map(k => `<td data-label="${esc(def.fields[k].label)}">${cell(k, row)}</td>`).join('')}<td class="cell-actions"><div class="row-actions"><button type="button" data-edit="${row.id}">Sửa</button><button type="button" class="danger" data-delete="${row.id}">Xóa</button></div></td></tr>`).join('')}</tbody></table></div><p class="count">${rows.length} / ${state.data[key].length} bản ghi</p>`;
}
function openEditor(id) {
  const key = state.page;
  const row = id ? state.data[key].find(r => r.id === Number(id)) : {};
  state.editing = { key, id: id ? Number(id) : null };
  $('#editorTitle').textContent = (id ? 'Chỉnh sửa · ' : 'Thêm · ') + collections[key].label;
  $('#recordFields').innerHTML = fieldsHtml(collections[key].fields, row);
  $('#recordError').textContent = '';
  $('#editor').showModal();
}
function closeEditor() { if (state.uploads) return toast('Chờ tải ảnh lên xong trước khi đóng'); $('#editor').close(); state.editing = null; $('#recordFields').replaceChildren(); }

async function upload(file) {
  if (!file || file.size > 10 * 1024 * 1024) throw new Error('Mỗi ảnh tối đa 10 MB');
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) throw new Error('Chỉ hỗ trợ JPEG, PNG, WebP và GIF');
  return api('/uploads', { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
}
function uploadBusy(delta) {
  state.uploads += delta;
  document.querySelectorAll('button[type=submit]').forEach(button => { button.disabled = state.uploads > 0; });
}
async function mediaPage() {
  $('#pageActions').innerHTML = '<input class="file-picker" id="mediaUpload" type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple aria-label="Tải ảnh vào thư viện">';
  $('#pageContent').innerHTML = '<p class="muted">Đang tải thư viện…</p>';
  const files = await api('/uploads');
  if (state.page !== 'media') return;
  $('#pageContent').innerHTML = files.length ? `<div class="media-grid">${files.map(file => `<article class="media-card"><img src="${esc(file.url)}" alt="Ảnh đã tải lên" loading="lazy"><div><p>${Math.round(file.size / 1024)} KB · ${file.used ? 'Đang sử dụng' : 'Chưa sử dụng'}</p><code>${esc(file.url)}</code><div class="actions"><button data-copy="${esc(file.url)}">Sao chép link</button>${file.used ? '' : `<button class="danger" data-remove-media="${esc(file.name)}">Xóa</button>`}</div></div></article>`).join('')}</div>` : '<div class="empty">Chưa có ảnh tải lên. Chọn ảnh từ máy để thêm vào thư viện.</div>';
}
function backupPage() {
  $('#pageContent').innerHTML = `<section class="panel"><h2>Xuất dữ liệu chuyến đang chọn</h2><p class="muted">File JSON chỉ chứa thông tin, danh sách và đường dẫn ảnh của chuyến này. Nội dung ảnh được lưu riêng.</p><a href="/api/admin/trips/${encodeURIComponent(state.trip.slug)}/export" download>Tải JSON ↓</a></section>
    <section class="panel"><h2>Nhập dữ liệu cho chuyến này</h2><p class="muted">Chọn file JSON đã xuất từ app. Nội dung của chuyến đang chọn sẽ được thay thế; dữ liệu các nhóm khác được giữ nguyên.</p><label>Chọn file JSON<input type="file" id="importFile" accept="application/json,.json"></label><p class="muted">File JSON chứa đường dẫn ảnh, không chứa file ảnh. Ảnh vẫn cần tồn tại trong kho ảnh của chuyến này.</p></section>`;
}

$('#loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget, button = form.querySelector('button');
  $('#loginError').textContent = ''; const restore = busy(button, 'Đang đăng nhập…');
  try {
    const session = await api('/login', { method: 'POST', body: JSON.stringify({ username: form.elements.username.value, password: form.elements.password.value }) });
    form.elements.password.value = ''; await enter(session);
  } catch (error) { $('#loginError').textContent = error.message; }
  finally { restore(); }
});
$('#logout').addEventListener('click', async () => {
  if (!leaveEdits()) return;
  try { await api('/logout', { method: 'POST' }); showLogin(); } catch (error) { pageError(error); }
});
$('#closeEditor').addEventListener('click', closeEditor);
$('#cancelEditor').addEventListener('click', closeEditor);
$('#editor').addEventListener('cancel', event => { if (state.uploads) event.preventDefault(); });
$('#recordForm').addEventListener('submit', async event => {
  event.preventDefault(); if (state.uploads) return;
  const { key, id } = state.editing;
  const button = event.currentTarget.querySelector('button[type=submit]');
  const restore = busy(button, 'Đang lưu…'); $('#recordError').textContent = '';
  try {
    if (key === 'trips') {
      const trip = await api('/trips' + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body: JSON.stringify(readForm(event.currentTarget, tripFields)) });
      closeEditor(); state.trips = await api('/trips'); await selectTrip(trip.slug, true); toast(id ? 'Đã cập nhật chuyến đi' : 'Đã tạo chuyến đi và link riêng cho nhóm');
      return;
    }
    await api('/records/' + key + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body: JSON.stringify(readForm(event.currentTarget, collections[key].fields)) });
    closeEditor(); await reload(); renderRecords(); toast('Đã lưu thay đổi');
  } catch (error) { $('#recordError').textContent = error.message; }
  finally { restore(); }
});
document.addEventListener('submit', async event => {
  if (event.target.id !== 'infoForm') return;
  event.preventDefault(); if (state.uploads) return;
  const button = event.target.querySelector('button[type=submit]'); const restore = busy(button, 'Đang lưu…');
  try {
    await api('/info', { method: 'PUT', body: JSON.stringify(readForm(event.target, infoFields)) });
    state.dirty = false; $('#pageError').hidden = true; await reload(); toast('Đã lưu thông tin chuyến đi');
  } catch (error) { pageError(error); }
  finally { restore(); }
});
document.addEventListener('input', event => {
  if (event.target.id === 'search') { state.query = event.target.value.toLocaleLowerCase('vi'); renderRecords(); }
  if (event.target.closest('#infoForm')) state.dirty = true;
});
document.addEventListener('change', async event => {
  const input = event.target;
  if (input.id === 'pageSelect') { await navigate(input.value); $('#pageSelect').value = state.page; }
  else if (input.id === 'tripSelect') { await selectTrip(input.value); }
  else if (input.dataset.imageField && input.files[0]) {
    const key = input.dataset.imageField, form = input.closest('form');
    const status = form.querySelector(`[data-upload-status="${key}"]`);
    input.disabled = true; uploadBusy(1); status.textContent = 'Đang tải và xử lý ảnh…';
    try {
      const file = input.files[0]; const { url } = await upload(file);
      form.elements.namedItem(key).value = url;
      const preview = form.querySelector(`[data-preview="${key}"]`); preview.src = url; preview.hidden = false;
      if (state.editing?.key === 'gallery' && !form.elements.namedItem('name').value) form.elements.namedItem('name').value = file.name.replace(/\.[^.]+$/, '');
      if (form.id === 'infoForm') state.dirty = true;
      status.textContent = 'Đã tải ảnh. Bấm lưu để sử dụng trong nội dung.';
    } catch (error) { status.textContent = error.message; }
    finally { input.disabled = false; uploadBusy(-1); input.value = ''; }
  } else if (['albumUpload', 'mediaUpload'].includes(input.id) && input.files.length) {
    const album = input.id === 'albumUpload', errors = [], files = [...input.files];
    input.disabled = true; uploadBusy(1); let done = 0;
    try {
      for (const file of files) {
        try {
          toast(`Đang tải ảnh ${done + 1}/${files.length}…`);
          const { url } = await upload(file);
          if (album) await api('/records/gallery', { method: 'POST', body: JSON.stringify({ name: file.name.replace(/\.[^.]+$/, ''), url }) });
          done++;
        } catch (error) { errors.push(file.name + ': ' + error.message); }
      }
      await reload();
      if (state.page === (album ? 'gallery' : 'media')) await navigate(state.page, true);
      toast(`Đã tải ${done}/${files.length} ảnh`);
      if (errors.length) pageError(new Error(errors.join('\n')));
    } catch (error) { pageError(error); }
    finally { input.disabled = false; uploadBusy(-1); input.value = ''; }
  } else if (input.id === 'importFile' && input.files[0]) {
    if (!confirm('Thay thế dữ liệu của chuyến đang chọn bằng file này? Các chuyến khác không bị thay đổi.')) { input.value = ''; return; }
    input.disabled = true;
    try {
      if (input.files[0].size > 8 * 1024 * 1024) throw new Error('File JSON tối đa 8 MB');
      const data = JSON.parse(await input.files[0].text());
      await api('/import', { method: 'POST', body: JSON.stringify(data) });
      await reload(); toast('Đã nhập dữ liệu thành công'); $('#pageError').hidden = true;
    } catch (error) { pageError(error); }
    finally { input.disabled = false; input.value = ''; }
  }
});
document.addEventListener('click', async event => {
  const target = event.target.closest('button'); if (!target) return;
  try {
    if (target.hasAttribute('data-create-trip')) return openTripEditor();
    if (target.dataset.editTrip) return openTripEditor(target.dataset.editTrip);
    if (target.dataset.selectTrip) return await selectTrip(target.dataset.selectTrip);
    if (target.dataset.copyTrip) {
      const link = location.origin + '/t/' + target.dataset.copyTrip;
      try { await navigator.clipboard.writeText(link); toast('Đã sao chép link của nhóm'); }
      catch { prompt('Link chuyến đi của nhóm:', link); }
      return;
    }
    if (target.dataset.page || target.dataset.go) return await navigate(target.dataset.page || target.dataset.go);
    if (target.hasAttribute('data-add')) return openEditor();
    if (target.dataset.edit) return openEditor(target.dataset.edit);
    if (target.dataset.delete) {
      if (!confirm('Xóa bản ghi này?')) return;
      target.disabled = true;
      await api('/records/' + state.page + '/' + target.dataset.delete, { method: 'DELETE' });
      await reload(); renderRecords(); toast('Đã xóa bản ghi');
    }
    if (target.dataset.removeMedia) {
      if (!confirm('Xóa vĩnh viễn ảnh này khỏi kho ảnh của chuyến?')) return;
      target.disabled = true;
      await api('/uploads/' + target.dataset.removeMedia, { method: 'DELETE' });
      await mediaPage(); toast('Đã xóa ảnh');
    }
    if (target.dataset.copy) {
      const url = target.dataset.copy;
      try { await navigator.clipboard.writeText(url); toast('Đã sao chép đường dẫn ảnh'); }
      catch { prompt('Sao chép link ảnh:', url); }
    }
  } catch (error) { pageError(error); target.disabled = false; }
});
window.addEventListener('beforeunload', event => { if (state.dirty || state.uploads) { event.preventDefault(); event.returnValue = ''; } });

try { await enter(await api('/session')); }
catch (error) { showLogin(); if (error.message !== 'Vui lòng đăng nhập admin') $('#loginError').textContent = error.message; }
