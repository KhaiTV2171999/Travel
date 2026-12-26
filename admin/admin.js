import { collections, infoFields, tripFields } from './schema.js';
import { createSheet } from './sheet.js';
import { createCollect } from './collect.js';

const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const number = value => new Intl.NumberFormat('vi-VN').format(value || 0);
const money = value => number(value) + ' đ';
const state = { csrf: '', data: null, trip: null, trips: [], switching: false, page: 'trips', editing: null, query: '', dirty: false, uploads: 0 };
const sheet = createSheet({ state, api, esc, toast, showError: pageError });
const collect = createCollect({ state, api, esc, toast, showError: pageError, number, money, reload: () => reload() });
const pages = { trips: 'Quản lý chuyến đi', overview: 'Tổng quan', info: 'Thông tin chuyến đi', ...Object.fromEntries(Object.entries(collections).map(([key, def]) => [key, def.label])), rooms: 'Ghép phòng', media: 'Ảnh đã tải lên', backup: 'Sao lưu' };
// Mỗi dòng là một mục trong menu; mục có nhiều trang thì hiện các trang thành tab trên đầu màn hình.
// "Khái toán" đã được thay bằng Dự trù chi phí, chỉ hiện với chuyến cũ còn dữ liệu.
const menu = () => [
  ['Tổng quan', ['overview']],
  ['Thành viên', ['members', 'rooms', 'comments']],
  ['Thu tiền', ['collect']],
  ['Dự trù chi phí', ['estimates']],
  ['Chi tiêu', ['expenses', ...(state.data?.budget.length ? ['budget'] : [])]],
  ['Nội dung chuyến đi', ['info', 'schedule', 'guide', 'food', 'hotel', 'gallery']],
  ['Cài đặt', ['trips', 'media', 'backup']],
];
const notes = {
  members: 'Chọn người ghép phòng, sửa nhóm, số tiền ngay trong bảng – tự lưu.',
  collect: 'Hàng là danh sách thành viên (tự đồng bộ). Thêm mục thu thành cột mới, gõ số tiền vào ô – tự lưu và cộng vào "Đã nộp".',
  rooms: 'Chọn người ở cùng nhau – tự lưu, phòng được tạo tự động.',
  estimates: 'Gõ thẳng vào ô vàng, tự lưu khi rời ô. Enter xuống dòng, Tab sang ô bên.',
  media: 'Chỉ xóa được ảnh chưa sử dụng.',
};
const columns = {
  schedule: ['day', 'time', 'activity', 'place', 'image'], guide: ['title', 'content', 'image'],
  food: ['title', 'address', 'image'], hotel: ['title', 'address', 'phone', 'image'],
  budget: ['item', 'amount', 'note'], expenses: ['date', 'item', 'group', 'amount', 'payer', 'image'], comments: ['name', 'content'],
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
  state.trips = await api('/trips');
  // Vào thẳng chuyến dùng gần nhất (hoặc chuyến duy nhất), khỏi phải chọn lại mỗi lần.
  const last = state.trips.find(trip => trip.slug === localStorage.getItem('admin_trip')) || (state.trips.length === 1 ? state.trips[0] : null);
  if (last) await selectTrip(last.slug, true);
  if (!state.trip && state.csrf) await navigate('trips', true);
}
function renderMenu() {
  const option = key => `<option value="${key}">${esc(pages[key])}</option>`;
  $('#navigation').innerHTML = menu().map(([title, keys]) => `<button type="button" data-page="${keys[0]}" aria-current="${keys.includes(state.page) ? 'page' : 'false'}">${esc(title)}</button>`).join('');
  $('#pageSelect').innerHTML = menu().map(([title, keys]) => keys.length > 1 ? `<optgroup label="${esc(title)}">${keys.map(option).join('')}</optgroup>` : keys.map(option).join('')).join('');
  $('#pageSelect').value = state.page;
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
}
function renderTripSelect() {
  $('#tripSelect').innerHTML = '<option value="">Chọn chuyến đi</option>' + state.trips.map(trip => `<option value="${esc(trip.slug)}" ${trip.slug === state.trip?.slug ? 'selected' : ''}>${esc(trip.groupName)} · ${esc(trip.name)}${trip.active ? '' : ' (đã đóng)'}</option>`).join('');
  renderMenu();
  $('#tripSelect').disabled = !state.trips.length || state.switching;
  document.querySelectorAll('#navigation [data-page]').forEach(button => { button.disabled = state.switching || (!state.trip && button.dataset.page !== 'trips'); });
  $('#pageSelect').disabled = state.switching;
  Array.from($('#pageSelect').options).forEach(option => { option.disabled = !state.trip && option.value !== 'trips'; });
  $('#viewTripLink').href = state.trip ? '/t/' + state.trip.slug : '/';
}
async function selectTrip(slug, force = false) {
  if (state.switching || state.uploads) { renderTripSelect(); return; }
  await sheet.settle();
  if (!force && !leaveEdits()) { renderTripSelect(); return; }
  const trip = state.trips.find(trip => trip.slug === slug);
  if (!trip) { renderTripSelect(); return; }
  const previous = state.trip;
  state.switching = true; state.trip = trip; renderTripSelect();
  try { await reload(); state.dirty = false; emptyRooms = []; localStorage.setItem('admin_trip', slug); await navigate('overview', true); }
  catch (error) { state.trip = previous; pageError(error); }
  finally { state.switching = false; renderTripSelect(); }
}
async function tripsPage() {
  state.trips = await api('/trips'); renderTripSelect();
  if (state.page !== 'trips') return;
  $('#pageActions').innerHTML = '<button type="button" class="primary" data-create-trip>+ Tạo chuyến đi</button>';
  $('#pageContent').innerHTML = state.trips.length ? state.trips.map(trip => `<section class="panel trip-row">
    <div class="trip-row-info">
      <div class="trip-row-heading"><h2>${esc(trip.name)}</h2>
        <span class="trip-status ${trip.active ? 'open' : 'closed'}">${trip.active ? 'Đang mở' : 'Đã đóng link'}</span></div>
      <p class="muted">${esc(trip.groupName)} · /t/${esc(trip.slug)}</p>
    </div>
    <div class="actions">${trip.slug === state.trip?.slug ? '<span class="save-state">Đang chọn</span>' : `<button class="primary" data-select-trip="${esc(trip.slug)}">Chọn chuyến này</button>`}
      <button data-edit-trip="${esc(trip.slug)}">Sửa</button><button data-copy-trip="${esc(trip.slug)}">Sao chép link</button>
    </div>
  </section>`).join('') : '<div class="empty">Chưa có chuyến đi. Tạo chuyến đầu tiên để cấp link riêng cho nhóm.</div>';
}
function openTripEditor(slug) {
  const trip = slug ? state.trips.find(trip => trip.slug === slug) : { active: true };
  state.editing = { key: 'trips', id: slug || null };
  $('#deleteRecord').hidden = true;
  $('#editorTitle').textContent = slug ? 'Sửa chuyến đi' : 'Tạo chuyến đi cho nhóm';
  $('#recordFields').innerHTML = fieldsHtml(tripFields, trip);
  $('#recordForm').elements.namedItem('slug').readOnly = !!slug;
  $('#recordError').textContent = '';
  $('#editor').showModal();
}
function leaveEdits() { return !(state.dirty || sheet.unsaved()) || confirm('Bạn có thay đổi chưa lưu. Bỏ các thay đổi này?'); }
async function navigate(page, force = false) {
  if (state.uploads && !force) return toast('Chờ tải ảnh xong trước khi chuyển mục');
  await sheet.settle();
  if (!force && !leaveEdits()) return;
  if (state.trip && sheet.unsaved()) { try { await reload(); } catch (error) { return pageError(error); } }
  if (!state.trip && page !== 'trips') page = 'trips';
  if (page !== state.page || state.switching) window.scrollTo(0, 0);
  state.dirty = false; state.page = page; state.query = '';
  renderTripSelect();
  $('#pageTitle').textContent = pages[page];
  $('#pageNote').textContent = notes[page] || '';
  $('#pageNote').hidden = !notes[page];
  $('#pageError').hidden = true; $('#pageActions').innerHTML = '';
  const siblings = (menu().find(([, keys]) => keys.includes(page)) || [null, []])[1];
  $('#pageTabs').hidden = siblings.length < 2;
  $('#pageTabs').innerHTML = siblings.map(key => `<button type="button" data-page="${key}" aria-current="${key === page ? 'page' : 'false'}">${esc(pages[key])}</button>`).join('');
  const currentTab = $('#pageTabs [aria-current="page"]');
  if (currentTab) $('#pageTabs').scrollLeft = currentTab.offsetLeft - $('#pageTabs').offsetLeft - 12;
  try {
    if (page === 'trips') await tripsPage();
    else if (page === 'overview') overview();
    else if (page === 'info') infoPage();
    else if (page === 'rooms') roomsPage();
    else if (page === 'estimates') sheet.render();
    else if (page === 'collect') collect.render();
    else if (page === 'media') await mediaPage();
    else if (page === 'backup') backupPage();
    else listPage();
  } catch (error) { pageError(error); }
}
function overview() {
  const { members, expenses, estimateGroups, info } = state.data;
  const adults = members.reduce((sum, member) => sum + 1 + member.adults, 0);
  const children = members.reduce((sum, member) => sum + member.children, 0);
  const received = members.reduce((sum, member) => sum + member.paid, 0);
  const spent = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const stats = [['Người tham gia', adults + children, 'members'], ['Đã thu', money(received), 'members'], ['Đã chi', money(spent), 'expenses'], ['Quỹ còn lại', money(received - spent), 'expenses']];
  const dates = [info.ngay_di, info.ngay_ve].filter(Boolean).map(showDate).join(' → ');
  const count = test => members.filter(test).length;
  const claims = count(m => m.claimed > m.paid), rooms = count(m => !m.room), teams = estimateGroups.some(g => !g.people) ? count(m => !m.team) : 0;
  const todo = [
    claims && [`${claims} người báo đã nộp tiền, chờ xác nhận`, 'members'],
    rooms && [`${rooms} đăng ký chưa xếp phòng`, 'rooms'],
    teams && [`${teams} đăng ký chưa xếp nhóm dự trù`, 'members'],
    !info.ngay_di && ['Chưa có ngày đi', 'info'],
    !info.tam_thu && ['Chưa đặt mức tạm thu', 'info'],
    !info.anh_qr && !info.so_tai_khoan && ['Chưa có tài khoản nhận tiền', 'info'],
  ].filter(Boolean);
  $('#pageContent').innerHTML = `<section class="trip-banner">
      <div>
        <div class="trip-banner-context"><span>${esc(state.trip.groupName)}</span>
          <span class="trip-status ${state.trip.active ? 'open' : 'closed'}">${state.trip.active ? 'Link đang mở' : 'Link đã đóng'}</span></div>
        <h2>${esc(info.ten_chuyen_di || state.trip.name)}</h2>
        ${dates || info.dia_diem ? `<p>${[info.dia_diem, dates].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
      </div>
      <button type="button" data-go="info">Sửa thông tin</button>
    </section>
    <div class="stats">${stats.map(([label, value, page]) =>
      `<button type="button" class="stat" data-go="${page}"><small>${label}</small><strong>${esc(value)}</strong><span aria-hidden="true">↗</span></button>`).join('')}</div>
    <div class="overview-panels">
      <section class="panel"><h2>Cần làm</h2>${todo.length ? todo.map(([label, page]) =>
        `<button type="button" class="todo" data-go="${page}">${esc(label)}<span aria-hidden="true">→</span></button>`).join('') : '<p class="muted">Các mục cần cập nhật đã hoàn tất.</p>'}</section>
      <section class="panel share-panel">
        <h2>Link gửi cho nhóm</h2>
        ${state.trip.active ? '<p class="muted">Thành viên mở link để xem và đăng ký chuyến đi.</p>' : '<p class="muted">Mở lại link trong Cài đặt để nhóm có thể truy cập.</p>'}
        <a class="share-url" href="/t/${esc(state.trip.slug)}" target="_blank" rel="noopener">${esc(location.origin + '/t/' + state.trip.slug)}</a>
        <button type="button" data-copy-trip="${esc(state.trip.slug)}">Sao chép link</button>
      </section>
    </div>`;
}

function fieldsHtml(fields, row = {}) {
  return Object.entries(fields).filter(([, field]) => !field.hidden).map(([key, field]) => {
    const value = row[key] ?? field.default ?? '';
    const heading = field.section ? `<h3 class="form-section">${esc(field.section)}</h3>` : '';
    const attrs = `name="${key}" ${field.required ? 'required' : ''} ${field.max && !['number', 'decimal'].includes(field.type) ? `maxlength="${field.max}"` : ''}`;
    const control = () => {
      if (field.type === 'checkbox') return `<label class="field checkbox"><input type="checkbox" ${attrs} ${value ? 'checked' : ''}>${esc(field.label)}</label>`;
      if (field.type === 'textarea') return `<label class="field wide">${esc(field.label)}<textarea ${attrs}>${esc(value)}</textarea></label>`;
      if (field.type === 'image') return `<div class="field wide"><label>${esc(field.label)}<input type="text" ${attrs} value="${esc(value)}" placeholder="Chọn ảnh bên dưới hoặc dán link"></label>
      <div class="image-tools"><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-image-field="${key}" aria-label="Tải ${esc(field.label)} lên"><img class="image-preview" data-preview="${key}" alt="Xem trước ${esc(field.label)}" ${value ? `src="${esc(value)}"` : 'hidden'}></div><small data-upload-status="${key}" role="status"></small></div>`;
      if (field.suggest) return `<label class="field">${esc(field.label)}<select ${attrs}>${groupOptions(value)}</select></label>`;
      if (field.money) return `<label class="field">${esc(field.label)}<input type="text" inputmode="numeric" data-money ${attrs} value="${value ? number(value) : ''}" placeholder="0" autocomplete="off"></label>`;
      return `<label class="field">${esc(field.label)}<input type="${['number', 'date'].includes(field.type) ? field.type : 'text'}" ${attrs} value="${esc(value)}" ${field.type === 'number' ? `min="0" max="${field.max}" step="1"` : ''}></label>`;
    };
    return heading + control();
  }).join('');
}
function groupOptions(value) {
  const names = [...new Set([...state.data.estimateGroups.map(group => group.name), value].filter(Boolean))];
  return `<option value="">— Chưa xếp —</option>${names.map(name => `<option ${name === value ? 'selected' : ''}>${esc(name)}</option>`).join('')}`;
}
const small = (url, w) => /^\/uploads\//.test(url) ? url + '?w=' + w : url; // ảnh thu nhỏ
const digits = value => Number(String(value).replace(/\D/g, '') || 0);
function readForm(form, fields, row = {}) {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => {
    const input = form.elements.namedItem(key);
    if (!input) return [key, row[key]]; // trường ẩn giữ nguyên giá trị cũ
    return [key, field.type === 'checkbox' ? input.checked : field.money ? digits(input.value) : field.type === 'number' ? Number(input.value || 0) : input.value];
  }));
}
function infoPage() {
  $('#pageContent').innerHTML = `<form id="infoForm" class="panel"><div class="form-grid">${fieldsHtml(infoFields, state.data.info)}</div><div class="form-footer"><button class="primary" type="submit">Lưu thông tin chuyến đi</button></div></form>`;
}
function listPage() {
  const key = state.page;
  $('#pageActions').innerHTML = key === 'comments' ? '' : key === 'gallery' ? '<button type="button" data-add>+ Thêm bằng link</button><label class="upload-button">+ Tải ảnh lên<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple id="albumUpload" aria-label="Tải nhiều ảnh vào album"></label>'
    : '<button class="primary" type="button" data-add>+ Thêm mới</button>';
  // Danh sách ngắn thì không cần ô tìm kiếm.
  $('#pageContent').innerHTML = `${state.data[key].length > 10 && key !== 'gallery' ? '<input class="search" id="search" placeholder="Tìm…" aria-label="Tìm kiếm">' : ''}<div id="records"></div>`;
  renderRecords();
}
const showDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('/') : value;
function renderRecords() {
  const key = state.page;
  const rows = state.data[key].filter(row => Object.values(row).some(value => String(value).toLocaleLowerCase('vi').includes(state.query)));
  if (!rows.length) { $('#records').innerHTML = `<div class="empty">${state.query ? 'Không có kết quả phù hợp.' : key === 'comments' ? 'Chưa có bình luận.' : 'Chưa có dữ liệu.'}</div>`; return; }
  if (key === 'gallery') { $('#records').innerHTML = `<div class="media-grid">${rows.map(row => `<article class="media-card"><img src="${esc(small(row.url, 480))}" alt="${esc(row.name)}" loading="lazy"><div><p>${esc(row.name)}</p><button type="button" data-edit="${row.id}">Sửa</button></div></article>`).join('')}</div>`; return; }
  const { head, cells, span, between = () => '', total } = key === 'members' ? memberTable() : recordTable(key);
  $('#records').innerHTML = `<div class="table-wrap"><table class="table-${key}"><thead><tr>${head.map(label => `<th>${esc(label)}</th>`).join('')}<th></th></tr></thead><tbody>${rows.map((row, i) => `${between(row, rows[i - 1], span)}<tr data-record="${row.id}">${cells(row).map((cell, j) => `<td data-label="${esc(head[j])}"${cell === '—' ? ' class="none"' : ''}>${cell}</td>`).join('')}<td class="cell-actions">${key === 'comments' ? `<button type="button" class="danger" data-delete="${row.id}">Xóa</button>` : `<button type="button" data-edit="${row.id}">Sửa</button>`}</td></tr>`).join('')}</tbody></table></div>
    ${total ? `<p class="count">${total(rows)}</p>` : ''}`;
}
/* ---------- Ghép phòng ---------- */
let emptyRooms = []; // phòng vừa thêm, chưa có ai nên chưa lưu
function roomsPage() {
  const { members } = state.data;
  const rooms = new Map();
  members.forEach(m => { const key = m.room.trim(); if (key) rooms.set(key, [...(rooms.get(key) || []), m]); });
  emptyRooms = emptyRooms.filter(name => !rooms.has(name));
  emptyRooms.forEach(name => rooms.set(name, []));
  const names = [...rooms.keys()].sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }));
  const label = name => /^\d+$/.test(name) ? 'Phòng ' + name : name;
  const size = m => `${1 + m.adults} NL${m.children ? ` + ${m.children} TE` : ''}`;
  const waiting = members.filter(m => !m.room.trim());
  $('#pageActions').innerHTML = '<button type="button" class="primary" data-room-new>+ Thêm phòng</button>';
  $('#pageContent').innerHTML = `<section class="panel"><h2>Chưa ghép <small class="muted">(${waiting.length})</small></h2>${waiting.length ? `<ul class="room-people">${waiting.map(m => `<li><span><b>${esc(m.name)}</b> <small>${size(m)}</small></span>${roommateSelect(m)}</li>`).join('')}</ul>` : '<p class="muted">Mọi người đều đã được ghép 👍</p>'}</section>
    <div class="room-grid">${names.map(name => {
      const people = rooms.get(name), adults = people.reduce((sum, m) => sum + 1 + m.adults, 0);
      const status = !adults ? ['Phòng trống', ''] : adults === 1 ? ['Cần ghép thêm 1', 'warn'] : [adults + ' người lớn', adults > 2 ? 'warn' : 'ok'];
      return `<section class="room-card"><header><input value="${esc(name)}" maxlength="500" data-room-name="${esc(name)}" aria-label="Tên phòng ${esc(name)}"><span class="room-state ${status[1]}">${status[0]}</span></header>
        <ul class="room-people">${people.map(m => `<li><span><b>${esc(m.name)}</b> <small>${size(m)}</small></span><button type="button" data-room-out="${m.id}" aria-label="Đưa ${esc(m.name)} ra khỏi phòng">✕</button></li>`).join('')}</ul>
        ${waiting.length ? `<select data-room-add="${esc(name)}" aria-label="Thêm người vào ${esc(label(name))}"><option value="">+ Thêm người…</option>${waiting.map(m => `<option value="${m.id}">${esc(m.name)} (${size(m)})</option>`).join('')}</select>` : ''}</section>`;
    }).join('')}</div>`;
}
function newRoom() {
  const used = new Set([...state.data.members.map(m => m.room.trim()), ...emptyRooms]);
  let n = 1; while (used.has(String(n))) n++;
  emptyRooms.push(String(n)); return String(n);
}
const roommates = member => state.data.members.filter(m => m !== member && member.room.trim() && m.room.trim() === member.room.trim());
// Chọn người ở cùng. Chọn người đang ghép với người khác thì tách họ ra ở cặp mới.
function roommateSelect(member) {
  const mates = roommates(member), room = member.room.trim();
  const free = state.data.members.filter(m => m !== member && !roommates(m).length);
  const taken = state.data.members.filter(m => m !== member && !mates.includes(m) && roommates(m).length);
  const option = m => `<option value="${m.id}">${esc(m.name)}${m.adults + m.children ? ` (${1 + m.adults + m.children} người)` : ''}</option>`;
  const others = [...(mates.length > 1 ? mates : []), ...taken];
  const now = mates.length ? `<option value="keep" selected>${mates.map(m => esc(m.name)).join(', ')}</option>` : '';
  return `<select class="mate" data-mate-for="${member.id}" aria-label="${esc(member.name)} ghép với"><option value="">— Chưa ghép —</option>${now}<option value="alone" ${room && !mates.length ? 'selected' : ''}>Ở riêng một phòng</option>${free.map(option).join('')}${others.length ? `<optgroup label="Đổi cặp (đang ở với người khác)">${others.map(option).join('')}</optgroup>` : ''}</select>`;
}
function pairUp(id, value) {
  const a = state.data.members.find(m => m.id === Number(id)), changed = [a];
  if (value === 'keep') return;
  if (!value) a.room = '';
  else if (value === 'alone') a.room = newRoom();
  else {
    const b = state.data.members.find(m => m.id === Number(value));
    if (roommates(b).length) { b.room = a.room = newRoom(); changed.push(b); }
    else if (!b.room.trim()) { b.room = a.room.trim() && !roommates(a).length ? a.room.trim() : newRoom(); changed.push(b); }
    a.room = b.room.trim();
  }
  if (state.page === 'members') renderRecords(); else roomsPage();
  changed.forEach(saveMember);
}
function moveToRoom(id, room) {
  const row = state.data.members.find(m => m.id === Number(id));
  row.room = room; roomsPage(); saveMember(row);
}
function roomChange(input) {
  if (input.dataset.mateFor) pairUp(input.dataset.mateFor, input.value);
  else if (input.dataset.roomAdd) moveToRoom(input.value, input.dataset.roomAdd);
  else if (input.dataset.roomName) {
    const old = input.dataset.roomName, name = input.value.trim();
    const people = state.data.members.filter(m => m.room.trim() === old);
    if (!name || emptyRooms.includes(name) || state.data.members.some(m => m.room.trim() === name && name !== old)) { toast(name ? 'Tên phòng này đã có' : 'Tên phòng không được để trống'); input.value = old; return; }
    emptyRooms = emptyRooms.map(other => other === old ? name : other);
    people.forEach(m => { m.room = name; saveMember(m); });
    roomsPage();
  }
}
function memberTable() {
  const teams = state.data.estimateGroups.length > 0;
  const inline = (row, key, html) => html.replace(/^<(\w+)/, `<$1 class="inline" data-inline="${key}" data-id="${row.id}"`);
  return {
    head: ['Tên', 'Người đi', ...(teams ? ['Nhóm'] : []), 'Ghép với', 'Đã nộp (đ)', 'Ghi chú'],
    cells: row => [
      esc(row.name),
      `${1 + row.adults} NL${row.children ? ` + ${row.children} TE` : ''}`,
      ...(teams ? [inline(row, 'team', `<select aria-label="Nhóm của ${esc(row.name)}">${groupOptions(row.team)}</select>`)] : []),
      roommateSelect(row),
      inline(row, 'paid', `<input aria-label="Tiền đã nộp của ${esc(row.name)}" data-money inputmode="numeric" value="${row.paid ? number(row.paid) : ''}" placeholder="0" autocomplete="off">`)
        + (row.claimed > row.paid ? `<button type="button" class="claim" data-confirm-paid="${row.id}">Báo nộp ${number(row.claimed)} – Xác nhận</button>` : ''),
      esc(row.note) || '—',
    ],
    total: rows => `${rows.length} đăng ký · ${rows.reduce((sum, row) => sum + 1 + row.adults + row.children, 0)} người · đã thu ${money(rows.reduce((sum, row) => sum + row.paid, 0))}`,
  };
}
function recordTable(key) {
  const { fields } = collections[key];
  const group = key === 'schedule'; // lịch trình: gom theo ngày
  const keys = columns[key].filter(k => !(group && k === 'day'));
  const amount = keys.includes('amount') ? 'amount' : null;
  return {
    head: keys.map(k => fields[k].short || fields[k].label), span: keys.length + 1,
    cells: row => keys.map(k => fields[k].type === 'image' ? row[k] ? `<img class="thumb" src="${esc(small(row[k], 240))}" alt="" loading="lazy">` : '—'
      : fields[k].money ? esc(money(row[k])) : esc(showDate(String(row[k] ?? '').slice(0, 140))) || '—'),
    between: (row, previous, span) => group && row.day !== previous?.day ? `<tr class="day"><th colspan="${span}">${esc(showDate(row.day))}<button type="button" data-add data-day="${esc(row.day)}">+ Thêm vào ngày này</button></th></tr>` : '',
    total: amount && (rows => `Tổng: ${money(rows.reduce((sum, row) => sum + row.amount, 0))}`),
  };
}
function openEditor(id, preset = {}) {
  const key = state.page;
  const row = id ? state.data[key].find(r => r.id === Number(id)) : preset;
  state.editing = { key, id: id ? Number(id) : null, row };
  $('#editorTitle').textContent = (id ? 'Sửa · ' : 'Thêm · ') + collections[key].label;
  $('#recordFields').innerHTML = fieldsHtml(collections[key].fields, row);
  $('#recordError').textContent = '';
  $('#deleteRecord').hidden = !id; $('#deleteRecord').disabled = false; $('#deleteRecord').dataset.delete = id || '';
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
  $('#pageActions').innerHTML = '';
  $('#pageContent').innerHTML = '<p class="muted">Đang tải thư viện…</p>';
  const files = await api('/uploads');
  if (state.page !== 'media') return;
  $('#pageContent').innerHTML = files.length ? `<div class="media-grid">${files.map(file => `<article class="media-card"><img src="${esc(small(file.url, 480))}" alt="Ảnh đã tải lên" loading="lazy"><div><p>${Math.round(file.size / 1024)} KB · ${file.used ? 'Đang sử dụng' : 'Chưa sử dụng'}</p><div class="actions"><button data-copy="${esc(file.url)}">Sao chép link</button>${file.used ? '' : `<button class="danger" data-remove-media="${esc(file.name)}">Xóa</button>`}</div></div></article>`).join('')}</div>` : '<div class="empty">Chưa có ảnh tải lên. </div>';
}
function backupPage() {
  $('#pageContent').innerHTML = `<section class="panel"><h2>Tải bản sao lưu</h2><p class="muted">Gồm toàn bộ nội dung của chuyến đang chọn, không gồm file ảnh.</p><a href="/api/admin/trips/${encodeURIComponent(state.trip.slug)}/export" download>Tải JSON ↓</a></section>
    <section class="panel"><h2>Khôi phục từ bản sao lưu</h2><p class="muted">Thay thế toàn bộ nội dung của chuyến đang chọn bằng file đã tải.</p><label>Chọn file JSON<input type="file" id="importFile" accept="application/json,.json"></label></section>`;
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
  await sheet.settle();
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
    const record = readForm(event.currentTarget, collections[key].fields, state.editing.row);
    if (key === 'members') record.family = record.adults + record.children > 0;
    await api('/records/' + key + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body: JSON.stringify(record) });
    closeEditor(); await reload(); listPage(); toast('Đã lưu thay đổi');
  } catch (error) { $('#recordError').textContent = error.message; }
  finally { restore(); }
});
async function saveMember(row) {
  await sheet.save('members', row);
  if (!row.unsaved) toast('Đã lưu');
  if (state.page === 'members' && !document.activeElement?.dataset.inline) renderRecords();
}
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
  if (event.target.hasAttribute('data-money')) { // 2500000 → 2.500.000 ngay khi gõ
    const input = event.target, right = input.value.length - input.selectionEnd, value = digits(input.value);
    input.value = value ? number(value) : '';
    const caret = Math.max(0, input.value.length - right); input.setSelectionRange(caret, caret);
  }
  if (event.target.id === 'search') { state.query = event.target.value.toLocaleLowerCase('vi'); renderRecords(); }
  if (event.target.closest('#infoForm')) state.dirty = true;
});
document.addEventListener('change', async event => {
  const input = event.target;
  if (input.id === 'pageSelect') { await navigate(input.value); $('#pageSelect').value = state.page; }
  else if (input.dataset.mateFor || input.dataset.roomAdd || input.dataset.roomName) roomChange(input);
  else if (input.dataset.inline && state.data?.members) {
    const row = state.data.members.find(member => member.id === Number(input.dataset.id));
    row[input.dataset.inline] = input.hasAttribute('data-money') ? digits(input.value) : input.value.trim();
    saveMember(row);
  }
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
      status.textContent = 'Đã tải ảnh. Bấm lưu để sử dụng.';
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
    if (target.hasAttribute('data-add')) return openEditor(null, target.dataset.day ? { day: target.dataset.day } : {});
    if (target.hasAttribute('data-room-new')) { newRoom(); return roomsPage(); }
    if (target.dataset.roomOut) return moveToRoom(target.dataset.roomOut, '');
    if (target.dataset.confirmPaid) {
      const row = state.data.members.find(member => member.id === Number(target.dataset.confirmPaid));
      target.disabled = true; // ghi thành một khoản thu để lịch sử thu luôn khớp với số đã nộp
      await collect.confirm(row); // ghi vào cột "Tự báo đã xác nhận" của bảng Thu tiền
      renderRecords(); return toast('Đã xác nhận và ghi vào bảng Thu tiền');
    }
    if (target.dataset.edit) return openEditor(target.dataset.edit);
    if (target.dataset.delete) {
      if (!confirm('Xóa mục này?')) return;
      target.disabled = true;
      await api('/records/' + state.page + '/' + target.dataset.delete, { method: 'DELETE' });
      if ($('#editor').open) closeEditor();
      await reload(); listPage(); toast('Đã xóa');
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
window.addEventListener('beforeunload', event => { if (state.dirty || state.uploads || sheet.busy() || sheet.unsaved()) { event.preventDefault(); event.returnValue = ''; } });

try { await enter(await api('/session')); }
catch (error) { showLogin(); if (error.message !== 'Vui lòng đăng nhập admin') $('#loginError').textContent = error.message; }
