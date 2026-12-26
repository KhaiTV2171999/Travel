// API cùng origin với giao diện, qua proxy khi chạy trên Vercel.
const TRIP_SLUG = location.pathname.match(/^\/t\/([a-z0-9-]+)/)?.[1] || '';
const API_URL = '/api/trips/' + encodeURIComponent(TRIP_SLUG);

// Theo visual viewport khi thanh địa chỉ hoặc bàn phím làm thay đổi vùng hiển thị.
// Gộp vào một khung hình: bàn phím trượt lên phát rất nhiều sự kiện resize liên tiếp.
let viewportFrame = 0;
let viewportHeight = 0;
const applyViewport = () => {
  viewportFrame = 0;
  const height = Math.round(window.visualViewport?.height || window.innerHeight);
  if (height === viewportHeight) return;
  viewportHeight = height;
  document.documentElement.style.setProperty('--app-height', height + 'px');
  document.documentElement.classList.toggle('compact', height < 510);
  const active = document.activeElement;
  if (active?.matches('.tab input, .tab textarea, .tab select')) {
    active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
};
const fitViewport = () => { viewportFrame ||= requestAnimationFrame(applyViewport); };
applyViewport();
window.addEventListener('resize', fitViewport, { passive: true });
window.visualViewport?.addEventListener('resize', fitViewport, { passive: true });

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const state = { data: null, tab: 'trip', finance: 'spend', registrationFrom: 'trip' };

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim();
// Ảnh nhỏ thì tải bản thu nhỏ, bấm vào mới mở ảnh gốc
const thumb = (url, w) => /^\/uploads\//.test(url) ? url.split('?')[0] + '?w=' + w : String(url || '').replace(/sz=w\d+/, 'sz=w' + w);
const parseMoney = v => Number(String(v || '').replace(/[^\d]/g, '')) || 0;
const vnd = new Intl.NumberFormat('vi-VN');
const money = n => vnd.format(n) + ' đ';
const store = {
  get(k) { try { return localStorage.getItem(TRIP_SLUG + ':' + k) || ''; } catch (e) { return ''; } },
  set(k, v) { try { localStorage.setItem(TRIP_SLUG + ':' + k, v); } catch (e) { /* bỏ qua */ } },
};

/* ---------- Gọi backend ---------- */
function call(fn, arg) {
  if (!API_URL) return Promise.reject(new Error('Chưa cấu hình API_URL trong app.js'));
  const gets = { getData: 'data', getMembers: 'members', getComments: 'comments', getExpenses: 'expenses', getCollect: 'collect' };
  const posts = { register: 'register', addComment: 'comment', markPaid: 'markPaid' };
  const req = gets[fn]
    ? fetch(API_URL + '?action=' + gets[fn])
    : fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: posts[fn], data: arg }),
      });
  return req.then(async r => {
    let j;
    try { j = await r.json(); }
    catch { throw new Error('Chuyến đi đang khởi động hoặc tạm gián đoạn. Bạn thử lại sau nhé.'); }
    if (!r.ok || !j.ok) throw Object.assign(new Error(j.error || 'Chưa tải được dữ liệu, vui lòng thử lại.'), { status: r.status });
    return j.data;
  }, () => { throw new Error('Kiểm tra kết nối mạng rồi thử lại nhé.'); });
}

// Bản dữ liệu lần trước được lưu trên máy để mở app là thấy ngay, kể cả khi máy chủ đang khởi động.
const cache = {
  read() { try { return JSON.parse(store.get('cache')); } catch { return null; } },
  save() { if (state.data) store.set('cache', JSON.stringify(state.data)); },
  clear() { store.set('cache', ''); },
};
let edits = 0; // tăng mỗi khi gửi dữ liệu lên, để bản tải về trước đó không ghi đè

function showData(data) {
  state.data = data;
  $('#loading').hidden = true;
  $('#error').hidden = true;
  Object.keys(views).forEach(tab => dirty.add(tab));
  renderTrip();
  dirty.delete('trip');
  renderRegisterState();
  showTab(state.tab, true);
}
const syncing = on => {
  $('#tripSync').textContent = on ? 'Đang cập nhật…' : state.data?.info.ten_chuyen_di || '';
  $('#tripSync').hidden = !on && state.tab === 'trip';
};

function load() {
  $('#error').hidden = true;
  if (!state.data) {
    const saved = cache.read();
    try { if (saved) showData(saved); }
    catch { state.data = null; cache.clear(); } // bản lưu từ phiên bản cũ
  }
  $('#loading').hidden = !!state.data;
  syncing(!!state.data);
  const started = edits;
  call('getData')
    .then(d => {
      syncing(false);
      if (started !== edits) return load();
      if (JSON.stringify(d) === JSON.stringify(state.data)) return;
      showData(d);
      cache.save();
    })
    .catch(err => {
      syncing(false);
      $('#loading').hidden = true;
      if (state.data && err.status !== 404) { toast('Đang xem dữ liệu đã lưu. ' + err.message); return; }
      cache.clear();
      state.data = null;
      showTab(state.tab, true);
      $('#tripContext').hidden = true;
      $('#error').hidden = false;
      $('#errorMsg').textContent = 'Không tải được dữ liệu: ' + err.message;
    });
}

// Chỉ vẽ tab đang xem; tab khác được đánh dấu và vẽ khi mở ra.
const dirty = new Set();
const views = {
  trip: () => renderTrip(), list: () => renderMembers(), pay: () => renderPayment(),
  spend: () => renderExpenses(), comments: () => renderComments(),
};
function paint() { if (state.data && dirty.delete(state.tab)) views[state.tab](); }
function update(...tabs) { tabs.forEach(tab => dirty.add(tab)); paint(); }
function membersChanged() {
  renderCrowd();
  renderEstimateSoon();
  update('list', 'pay', 'spend', 'comments');
}

function refresh(kind, btn) {
  if (!state.data) return;
  const fn = { members: 'getMembers', comments: 'getComments', expenses: 'getExpenses', collect: 'getCollect' }[kind];
  if (btn) btn.classList.add('spinning');
  call(fn)
    .then(v => {
      // Không vẽ lại nếu không có gì mới (tránh giật khi tự tải tin mỗi 15 giây)
      const current = kind === 'collect' ? { collects: state.data.collects, receipts: state.data.receipts } : state.data[kind];
      if (JSON.stringify(v) === JSON.stringify(current)) return;
      if (kind === 'collect') Object.assign(state.data, v); else state.data[kind] = v;
      cache.save();
      if (kind === 'members') membersChanged();
      if (kind === 'comments') update('comments');
      if (kind === 'expenses') update('spend');
      if (kind === 'collect') update('pay');
    })
    .catch(err => btn && toast(err.message))
    .finally(() => btn && btn.classList.remove('spinning'));
}

/* ---------- Điều hướng ---------- */
const financeTabs = $$('#subtabs button');
const activeGroup = tab => financeTabs.some(button => button.dataset.tab === tab) ? 'finance' : tab;
const backTop = $('#backTop');

function updateBackTop() {
  const panel = $('#tab-' + state.tab);
  backTop.hidden = state.tab === 'comments' || panel.scrollTop < Math.max(220, panel.clientHeight * .7);
}

$$('.tab').forEach(panel => {
  panel.tabIndex = -1;
  panel.addEventListener('scroll', updateBackTop, { passive: true });
});
backTop.addEventListener('click', () => {
  const panel = $('#tab-' + state.tab);
  panel.scrollTop = 0;
  panel.focus({ preventScroll: true });
});

function showTab(tab, skipRefresh) {
  if (tab === 'finance') tab = state.finance;
  if (tab === 'register' && state.tab !== 'register') state.registrationFrom = state.tab;
  const group = activeGroup(tab);
  if (tab !== state.tab) $('#toast').classList.remove('show');
  if (group === 'finance') state.finance = tab;
  const reselected = state.tab === tab && !skipRefresh;
  state.tab = tab;
  syncing(false);
  const ready = !!state.data;
  $$('.tab').forEach(s => { s.hidden = !ready || s.id !== 'tab-' + tab; });
  $('#subtabs').hidden = !ready || group !== 'finance';
  financeTabs.forEach(button => button.setAttribute('aria-current', button.dataset.tab === tab ? 'page' : 'false'));
  const section = tab === 'register' ? 'list' : group;
  $$('.bottom-nav button:not(.nav-brand)').forEach(b => b.setAttribute('aria-current', b.dataset.tab === section ? 'page' : 'false'));
  if (ready && tab === 'estimate' && estimateDirty) renderEstimate();
  const panel = $('#tab-' + tab);
  // Mỗi mục giữ vị trí riêng. Chạm lần nữa để về đầu mục.
  if (reselected) panel.scrollTop = 0;
  if (ready && !skipRefresh) {
    if (tab === 'list' || group === 'finance') refresh('members');
    if (tab === 'list' || tab === 'pay') refresh('collect');
    if (tab === 'spend') refresh('expenses');
    if (tab === 'comments') refresh('comments');
  }
  // Tab trò chuyện: cuộn xuống tin mới nhất và tự tải tin mới mỗi 8 giây
  clearInterval(chat.timer);
  if (ready && tab === 'comments') {
    if (reselected || !$('#commentList').children.length) chat.stick = true;
    dirty.add('comments');
    chat.timer = setInterval(() => { if (!document.hidden) refresh('comments'); }, 8000);
  }
  paint();
  updateBackTop();
}

// Quay lại trang (mở lại app, chuyển tab trình duyệt) thì tải tin mới ngay
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.data && state.tab === 'comments') refresh('comments');
});

/* ---------- 1. Giới thiệu chuyến đi ---------- */
const COLORS = ['#a35233', '#37755e', '#785b8e', '#896524', '#3c6886', '#965777'];
const iconPaths = {
  place: 'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  date: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18',
  food: 'M4 3v6q0 3 3 3t3-3V3M7 3v18m12 0V3q-5 3-5 11h5',
  hotel: 'M3 4v16m18 0v-7a4 4 0 0 0-4-4h-5v7M3 16h18M9 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  people: 'M12 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM2 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 5 5',
};
const icon = name => `<svg class="line-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPaths[name]}"/></svg>`;

function cards(items, kind) {
  return items.map(g => {
    const long = g.content.length > 110;
    const maps = g.address
      ? `<a class="addr" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(g.address)}" target="_blank" rel="noopener">${esc(g.address)} ↗</a>`
      : '';
    const tel = g.phone
      ? `<a class="addr" href="tel:${esc(g.phone.replace(/[^\d+]/g, ''))}">📞 ${esc(g.phone)}</a>`
      : '';
    return `<article class="guide">
      ${g.image
        ? `<button type="button" class="guide-photo" data-zoom="${esc(g.image)}" aria-label="Xem ảnh ${esc(g.title)}"><img src="${esc(thumb(g.image, 480))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></button>`
        : `<div class="guide-ph">${icon(kind)}</div>`}
      <div class="guide-body">
        <h3>${esc(g.title)}</h3>
        ${maps}${tel}
        <p class="${long ? 'clamp' : ''}">${esc(g.content)}</p>
        ${long ? '<button type="button" class="link-btn" data-more aria-expanded="false">Xem thêm</button>' : ''}
      </div>
    </article>`;
  }).join('');
}

function renderTrip() {
  const { info, gallery, guide, schedule } = state.data;
  $('#tripContext').hidden = false;
  $('#tripGroup').textContent = state.data.trip.groupName;
  try { localStorage.setItem('travel:lastTrip', JSON.stringify({ code: TRIP_SLUG, name: info.ten_chuyen_di, group: state.data.trip.groupName })); } catch { /* bộ nhớ không khả dụng */ }
  const food = state.data.food || []; // backend cũ chưa có mục Ăn uống / Khách sạn
  const hotel = state.data.hotel || [];
  const title = info.ten_chuyen_di || 'Chuyến du lịch';
  document.title = title;

  const dates = [info.ngay_di, info.ngay_ve].filter(Boolean).join(' → ');
  const hero = $('#hero');
  hero.classList.toggle('has-img', !!info.anh_bia);
  hero.innerHTML =
    (info.anh_bia
      ? `<img src="${esc(thumb(info.anh_bia, 1200))}" alt="" decoding="async" fetchpriority="high" referrerpolicy="no-referrer">`
      : '') +
    `<div class="hero-body">
       <h1>${esc(title)}</h1>
       <div class="hero-meta">
         ${info.dia_diem ? `<span class="pill">${icon('place')}${esc(info.dia_diem)}</span>` : ''}
         ${dates ? `<span class="pill">${icon('date')}${esc(dates)}</span>` : ''}
       </div>
     </div>`;

  const phone = (info.lien_he || '').match(/(\+?\d[\d .]{7,}\d)/);
  const contact = phone
    ? esc(info.lien_he).replace(esc(phone[1]), `<a href="tel:${esc(phone[1].replace(/[ .]/g, ''))}">${esc(phone[1])}</a>`)
    : esc(info.lien_he);
  const rows = [
    ['Liên hệ', contact],
  ].filter(r => r[1]);

  $('#sec-info').hidden = !rows.length && !info.gioi_thieu;
  $('#sec-info').innerHTML = '<h2 class="section-title">Thông tin chuyến đi</h2>' +
    (info.gioi_thieu ? `<p class="intro">${esc(info.gioi_thieu)}</p>` : '') +
    (rows.length
      ? `<ul class="info-rows">${rows.map(r =>
          `<li><span class="lbl">${r[0]}</span><span class="val">${r[1]}</span></li>`).join('')}</ul>`
      : '');

  $('#sec-gallery').hidden = !gallery.length;
  // Lưới ảnh nhỏ: tải bản thu nhỏ 400px, bấm vào mới mở ảnh lớn
  $('#gallery').innerHTML = gallery.map(g =>
    `<button type="button" data-zoom="${esc(g.url)}" aria-label="Xem ảnh ${esc(g.name)}">
       <img src="${esc(thumb(g.url, 480))}" alt="${esc(g.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">
     </button>`).join('');

  $('#guideList').innerHTML = cards(guide, 'place');
  $('#sec-guide').hidden = !guide.length;
  $('#foodList').innerHTML = cards(food, 'food');
  $('#sec-food').hidden = !food.length;
  $('#hotelList').innerHTML = cards(hotel, 'hotel');
  $('#sec-hotel').hidden = !hotel.length;

  // Gom theo ngày, kể cả mục được thêm sau cùng trong trang quản trị
  const days = new Map();
  schedule.forEach(s => {
    if (!days.has(s.day)) days.set(s.day, []);
    days.get(s.day).push(s);
  });
  $('#scheduleList').innerHTML = [...days].map(([day, list], i) => {
    // "Ngày 1 (17/10)" -> tiêu đề "Ngày 1" + nhãn "17/10"; chỉ ghi "17/10" thì tự đánh số ngày
    const m = String(day || '').match(/^(.*?)\s*\((.+)\)\s*$/);
    const onlyDate = /^\d{1,2}\/\d{1,2}(\/\d{2,4})?$/.test(String(day).trim());
    const title = m ? m[1] : onlyDate || !day ? 'Ngày ' + (i + 1) : day;
    const date = m ? m[2] : onlyDate ? day : '';
    return `<article class="day">
      <header class="day-head">
        <h3>${esc(title)}</h3>
        ${date ? `<span class="day-date">${esc(date)}</span>` : ''}
        <span class="day-count">${list.length} hoạt động</span>
      </header>
      <ol class="timeline">
        ${list.map(s => `<li>
          <time>${esc(s.time)}</time>
          <div class="tl-body">
            <b>${esc(s.activity || s.place)}</b>
            ${s.activity && s.place ? `<span>${esc(s.place)}</span>` : ''}
            ${s.note ? `<span class="${s.note.length > 130 ? 'clamp' : ''}">${esc(s.note)}</span>` : ''}
            ${s.note?.length > 130 ? '<button type="button" class="link-btn" data-more aria-expanded="false">Xem thêm</button>' : ''}
          </div>
          ${s.image ? `<button type="button" class="tl-photo" data-zoom="${esc(s.image)}" aria-label="Xem ảnh ${esc(s.activity || s.place)}"><img src="${esc(thumb(s.image, 240))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></button>` : ''}
        </li>`).join('')}
      </ol>
    </article>`;
  }).join('');
  $('.bottom-nav [data-tab="schedule"]').hidden = !days.size;
  if (!days.size && state.tab === 'schedule') state.tab = 'trip';
  const picker = $('#daySelect');
  const selectedDay = picker.selectedOptions[0]?.text;
  $('.day-picker').hidden = days.size < 2;
  picker.replaceChildren(new Option('Tất cả các ngày', ''));
  [...days.keys()].forEach((day, i) => picker.add(new Option(day || 'Ngày ' + (i + 1), String(i))));
  const match = [...picker.options].find(option => option.text === selectedDay);
  if (match && days.size > 1) picker.value = match.value;
  filterSchedule();
  renderBudget();
  $('#subtabs [data-tab="estimate"]').hidden = !state.data.estimates?.length;
  const previous = financeTabs.find(button => button.dataset.tab === state.finance);
  if (previous.hidden) {
    if (state.tab === state.finance) state.tab = 'spend';
    state.finance = 'spend';
  }
  renderEstimateSoon();
  renderCrowd();
}

function filterSchedule() {
  const selected = $('#daySelect').value;
  $$('#scheduleList .day').forEach((day, index) => {
    day.hidden = selected !== '' && index !== Number(selected);
  });
}

$('#daySelect').addEventListener('change', () => {
  filterSchedule();
  $('#tab-schedule').scrollTop = 0;
});

$('#cancelRegister').addEventListener('click', () => {
  showTab(state.registrationFrom);
  $('#tab-' + state.tab + ' [data-go="register"]')?.focus({ preventScroll: true });
});

function renderCrowd() {
  const { members, closed } = state.data;
  const people = memberStats(members).people;
  $('#addMember').hidden = closed;
  $('#crowd').innerHTML = `
    <button class="crowd-summary" type="button" data-go="list">
      ${members.length ? `<span class="faces" aria-hidden="true">${members.slice(-3).map(m => avatar(m.name, 'sm')).join('')}</span>` : icon('people')}
      <span>${people ? people + ' người tham gia' : 'Thành viên'} <span aria-hidden="true">›</span></span>
    </button>
    ${closed ? '<span class="card-note">Đã hết hạn đăng ký</span>' : '<button class="btn primary sm" type="button" data-go="register">Đăng ký tham gia</button>'}`;
}

function fundTotals() {
  const collected = state.data.members.reduce((sum, member) => sum + (member.paid || 0), 0);
  const spent = (state.data.expenses || []).reduce((sum, expense) => sum + expense.amount, 0);
  return { collected, spent, left: collected - spent };
}

function memberStats(list) {
  const adults = list.reduce((s, m) => s + 1 + m.adults, 0);
  const children = list.reduce((s, m) => s + m.children, 0);
  return { count: list.length, adults, children, people: adults + children };
}

function renderBudget() {
  const { budget } = state.data;
  const total = budget.reduce((s, b) => s + b.amount, 0);
  const color = i => COLORS[i % COLORS.length];

  let html = '';
  if (budget.length) {
    if (total > 0) {
      html += `<div class="bar" aria-hidden="true">${budget.map((b, i) =>
        `<span style="width:${Math.max(0, b.amount) / total * 100}%;background:${color(i)}"></span>`).join('')}</div>`;
    }
    html += budget.map((b, i) => `<div class="budget-row">
        <span class="dot" style="background:${color(i)}"></span>
        <div class="name">${esc(b.item)}${b.note ? `<div class="muted small">${esc(b.note)}</div>` : ''}</div>
        <div class="amt">${money(b.amount)}</div>
      </div>`).join('');
    html += `<div class="budget-total"><span>Tổng khái toán</span><span class="amt">${money(total)}</span></div>`;
  }
  $('#budgetBox').innerHTML = html;
  $('#subtabs [data-tab="budget"]').hidden = !html;
}

/* ---------- Dự trù chi phí (công thức ở estimate.js) ---------- */
// Trình bày giống sheet "Dự trù chi phí": số người, bảng khoản chi theo mục A, B…, rồi tổng hợp theo nhóm.
let estimateDirty = true;
function renderEstimateSoon() { estimateDirty = true; if (state.tab === 'estimate') renderEstimate(); }
function renderEstimate() {
  estimateDirty = false;
  const items = state.data.estimates || []; // backend cũ chưa có
  if (!items.length) { $('#estimateBox').innerHTML = ''; return; }
  const { rows, plans, totals, unassigned, people, sum } = estimatePlan(items, state.data.estimateGroups || [], state.data.members);
  const num = n => Math.round(n) ? vnd.format(Math.round(n)) : '-';
  const groups = plans.filter(p => p.key);
  const children = plans.reduce((s, p) => s + p.children, 0);
  const reduction = plans.reduce((s, p) => s + p.children * (p.discount || 0), 0);
  const scroll = table => `<div class="xl-scroll">${table}</div>`;

  const counts = people ? scroll(`<table class="xl xl-counts">
    <thead><tr><th></th><th>Số người</th><th>Trẻ em</th></tr></thead>
    <tbody>
      <tr><th>Tổng số người</th><td class="n">${people}</td><td class="n">${children}</td></tr>
      ${groups.map(p => `<tr><th>Nhóm ${esc(p.name)}${p.members.length ? `<small>${p.members.map(esc).join(', ')}</small>` : ''}</th><td class="n">${p.people}</td><td class="n">${p.children}</td></tr>`).join('')}
    </tbody>
  </table>`) : '';

  let index = 0;
  const line = x => `<tr>
    <td class="c idx">${++index}</td>
    <th class="item">${x.option ? esc(x.option) + ' – ' : ''}${esc(x.item)}
      <small class="narrow">${num(x.price)} × ${x.qty.toLocaleString('vi-VN')}${x.unit ? ' ' + esc(x.unit) : ''}${x.divide > 1 ? ` ÷ ${x.divide} người` : ''}</small>
      ${x.note ? `<small class="narrow">${esc(x.note)}</small>` : ''}</th>
    <td class="wide">${esc(x.unit)}</td>
    <td class="n in wide">${num(x.price)}</td>
    <td class="c in wide">${x.qty.toLocaleString('vi-VN')}</td>
    <td class="c wide">${x.divide}</td>
    <td class="n">${num(x.per)}</td>
    <td class="note wide">${esc(x.note)}</td>
  </tr>`;
  const sections = [{ key: '', title: 'Chi phí chung (cả đoàn)', total: 'chi phí chung' },
    ...groups.map(p => ({ key: p.key, title: 'Phát sinh riêng nhóm ' + p.name, total: 'riêng nhóm ' + p.name }))]
    .map(s => ({ ...s, list: rows.filter(x => x.groupKey === s.key) })).filter(s => s.list.length);
  const body = sections.map((s, i) => {
    const letter = String.fromCharCode(65 + i);
    const fixed = s.list.filter(x => !x.option);
    return `<tbody>
      <tr class="sec"><th colspan="8"><span>${letter}. ${esc(s.title)}</span></th></tr>
      ${fixed.map(line).join('')}
      ${fixed.length ? `<tr class="sub"><td class="idx"></td><th class="item">Cộng ${letter} – ${esc(s.total)} / người</th><td class="wide"></td><td class="wide"></td><td class="wide"></td><td class="wide"></td><td class="n sum">${num(sum(fixed))}</td><td class="wide"></td></tr>` : ''}
      ${s.list.filter(x => x.option).map(line).join('')}
    </tbody>`;
  }).join('');
  const detail = scroll(`<table class="xl xl-detail">
    <thead><tr><th class="idx">STT</th><th class="item">Hạng mục</th><th class="wide">Đơn vị</th><th class="wide">Đơn giá</th><th class="wide">SL</th><th class="wide">Chia cho (người)</th><th>Thành tiền (/người)</th><th class="wide">Ghi chú</th></tr></thead>
    ${body}
  </table>`);

  const summary = scroll(`<table class="xl xl-summary">
    <thead><tr><th class="item">Tổng hợp theo nhóm</th><th class="wide">Số người</th><th>Chi phí / người lớn</th><th class="wide">Trẻ em</th><th class="wide">Giảm cho trẻ em</th><th>Tổng nhóm (VNĐ)</th></tr></thead>
    <tbody>
      ${plans.map(p => p.choices.map(c => `<tr>
        <th class="item">${p.name ? 'Nhóm ' + esc(p.name) : 'Cả đoàn'}${c.name ? ' – ' + esc(c.name) : ''}
          ${p.people ? `<small class="narrow">${p.people} người${p.children ? ` · ${p.children} trẻ em` : ''}${p.children && p.discount ? ` (giảm ${num(p.children * p.discount)})` : ''}</small>` : ''}</th>
        <td class="n wide">${p.people || '-'}</td><td class="n sum">${num(c.per)}</td><td class="n wide">${p.children || '-'}</td>
        <td class="n wide">${num(-p.children * (p.discount || 0))}</td><td class="n sum">${num(c.total)}</td>
      </tr>`).join('')).join('')}
      ${people ? totals.map(t => `<tr class="grand">
        <th class="item">TỔNG ĐOÀN${t.name ? ' – ' + esc(t.name) : ''}
          <small class="narrow">${people} người${children ? ` · ${children} trẻ em` : ''}</small></th>
        <td class="n wide">${people}</td><td></td><td class="n wide">${children || '-'}</td><td class="n wide">${num(-reduction)}</td><td class="n sum">${num(t.total)}</td>
      </tr>`).join('') : ''}
    </tbody>
  </table>`);

  $('#estimateBox').innerHTML = `<div class="xl-page">
    <h3>Dự trù chi phí</h3>
    <p>Đơn vị tính là VNĐ. Xem số tiền đã chi trong Quỹ chung.</p>
    ${summary}
    ${counts ? `<details><summary>Thành viên theo nhóm (${people} người)</summary>${counts}</details>` : ''}
    ${detail}
    ${unassigned.length ? `<p><i>Chưa xếp nhóm (chưa tính vào tổng nhóm): ${unassigned.map(esc).join(', ')}</i></p>` : ''}
  </div>`;
}

/* ---------- Nộp tiền: chỉ tính người lớn (người đăng ký + người lớn đi cùng) ---------- */
// Bỏ dấu cho nội dung chuyển khoản: "Trần Văn Khải" -> "Tran Van Khai"
const ascii = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  .replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

// Hai giai đoạn (đều nhập trong trang Thông tin, tính cho mỗi người lớn):
// - "Tạm thu": số tiền nộp trước chuyến đi.
// - "Thực tế": người tổ chức tự tính sau chuyến đi. Có số này thì chuyển sang quyết toán:
//   so với số đã nộp -> nộp thêm / được trả lại.
function infoMoney(info, key) {
  // Khớp cả "Tạm thu" lẫn "Tạm thu mỗi người lớn"
  const k = Object.keys(info).find(x => x === key || x.indexOf(key + '_') === 0);
  return k ? parseMoney(info[k]) : 0;
}

function financeHeader(title, kind) {
  return `<div class="finance-head"><h3>${title}</h3>
    <button class="icon-btn" type="button" data-refresh="${kind}" aria-label="Tải lại">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg>
    </button></div>`;
}

// Các khoản thành viên đã nộp, chia theo mục thu: "Tiền cọc 500.000 đ · Đợt 1 200.000 đ"
function paidItems(m) {
  const own = (state.data.receipts || []).filter(x => norm(x.member) === norm(m.name));
  const rest = (m.paid || 0) - own.reduce((s, x) => s + x.amount, 0); // số nhập tay từ trước, chưa thuộc mục nào
  const parts = [...own.map(x => `<span class="paid-chip"><i>${esc(x.item)}</i> ${money(x.amount)}</span>`), rest > 0 ? `<span class="paid-chip"><i>Khác</i> ${money(rest)}</span>` : ''].join('');
  return (parts ? `<div class="paid-items">${parts}</div>` : '') + (m.payNote ? `<div class="muted small">📝 ${esc(m.payNote)}</div>` : '');
}

// Bảng thu theo từng mục (cột do người tổ chức tạo) – hiện kể cả khi chưa đặt mức tạm thu
function collectTable() {
  const me = norm(store.get('travel_name')), members = state.data.members;
  const cols = state.data.collects || [], cells = state.data.receipts || [];
  const table = cols.length ? `<div class="card"><h3>📊 Bảng thu theo mục</h3>
    <div class="collect-wrap"><table class="collect-table"><thead><tr><th>Tên</th>${cols.map(c => `<th>${esc(c.name)}</th>`).join('')}<th>Đã nộp</th><th>Ghi chú</th></tr></thead>
    <tbody>${members.map(m => `<tr class="${me && norm(m.name) === me ? 'me' : ''}"><th>${esc(m.name)}</th>${cols.map(c => {
      const cell = cells.find(x => norm(x.member) === norm(m.name) && x.item === c.name);
      return `<td>${cell ? money(cell.amount) : '–'}</td>`;
    }).join('')}<td><b>${money(m.paid || 0)}</b></td><td class="note">${esc(m.payNote || '')}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th>Tổng</th>${cols.map(c => `<td>${money(cells.filter(x => x.item === c.name).reduce((t, x) => t + x.amount, 0))}</td>`).join('')}<td>${money(members.reduce((t, m) => t + (m.paid || 0), 0))}</td><td></td></tr></tfoot></table></div></div>` : '';
  return table;
}

function renderPayment() {
  const { info, members } = state.data;
  const fee = infoMoney(info, 'tam_thu') || infoMoney(info, 'phi_nguoi_lon'); // tên cũ: Phí người lớn
  const actual = infoMoney(info, 'thuc_te');
  const settled = actual > 0;
  const per = settled ? actual : fee;
  const adults = members.reduce((s, m) => s + 1 + m.adults, 0);

  if (!per || !members.length) {
    $('#payBox').innerHTML = `<div class="card empty">${!per
      ? '🛠️ Chưa có thông tin nộp tiền.<br>Người tổ chức chưa cập nhật mức tạm thu.'
      : '🙋 Chưa có ai đăng ký.'}</div>${collectTable()}`;
    return;
  }

  const rows = members.map(m => {
    const n = 1 + m.adults;
    const due = n * per;
    const verified = m.paid || 0; // người tổ chức đã kiểm tra
    const paid = Math.max(verified, m.claimed || 0); // tính cả số thành viên tự báo
    return { m, adults: n, due, paid, verified, diff: due - paid }; // diff > 0: còn thiếu, < 0: thừa
  });
  const pending = rows.filter(r => r.paid > r.verified).length; // tự báo, chưa kiểm tra
  const totalDue = rows.reduce((s, r) => s + r.due, 0);
  const reported = rows.reduce((s, r) => s + r.paid, 0);
  const owe = rows.reduce((s, r) => s + Math.max(0, r.diff), 0);
  const refund = rows.reduce((s, r) => s + Math.max(0, -r.diff), 0);
  const done = rows.filter(r => r.diff === 0 || (!settled && r.diff < 0)).length;

  // Người đang chọn: mặc định là tên đã lưu trên máy
  const me = norm(store.get('travel_name'));
  if (state.payFor === undefined) {
    const mine = rows.find(r => me && norm(r.m.name) === me);
    state.payFor = mine ? mine.m.name : '';
  }
  const sel = rows.find(r => r.m.name === state.payFor);

  // Khối 1: tổng quan
  const summary = settled
    ? `<div class="card pay-sum">
        <span class="phase done">Đã quyết toán</span>
        <div class="pay-fee"><span>Thực tế mỗi người lớn</span><b>${money(per)}</b></div>
        <p class="muted small">${adults} người lớn${fee ? ` · đã tạm thu ${money(fee)}/người` : ''}</p>
        ${pending ? `<p class="pending-note">☑️ ${pending} người tự báo đã nộp, chờ người tổ chức kiểm tra</p>` : ''}
        <div class="settle-grid">
          <div><span>${pending ? 'Đã báo nộp và đã xác nhận' : 'Đã thu'}</span><b>${money(reported)}</b></div>
          <div class="owe"><span>Cần thu thêm</span><b>${money(owe)}</b></div>
          <div class="refund"><span>Cần trả lại</span><b>${money(refund)}</b></div>
        </div>
      </div>`
    : `<div class="card pay-sum">
        <div class="pay-fee"><span>Tạm thu mỗi người lớn</span><b>${money(per)}</b></div>
        <p class="muted small">Cần thu ${money(totalDue)} cho ${adults} người lớn. Trẻ em được miễn phí.</p>
        <div class="progress"><span style="width:${totalDue ? Math.min(100, reported / totalDue * 100) : 0}%"></span></div>
        <div class="pay-nums"><span>${pending ? 'Gồm khoản chờ xác nhận' : 'Đã thu'} <b>${money(reported)}</b></span><span><b>${done}/${rows.length}</b> đã nộp đủ</span></div>
        ${pending ? `<p class="pending-note" style="margin:8px 0 0">☑️ ${pending} người tự báo đã nộp, chờ người tổ chức kiểm tra</p>` : ''}
      </div>`;

  // Khối 2: chuyển khoản bằng ảnh QR + số tiền/nội dung theo người được chọn
  const acc = String(info.so_tai_khoan || '').replace(/\s/g, '');
  const bank = String(info.ngan_hang || '').trim();
  const holder = info.chu_tai_khoan || '';
  const content = sel ? `${ascii(sel.m.name)} ${settled ? 'nop them' : 'nop tien'} du lich`.slice(0, 50) : '';
  let selInfo = '';
  if (sel) {
    const label = sel.diff > 0 ? (settled && sel.paid ? 'Cần nộp thêm' : 'Cần nộp')
      : sel.diff < 0 && settled ? 'Được trả lại' : '';
    selInfo = `<div class="bank-row big"><span class="lbl">${label || 'Trạng thái'}</span>
        <span class="v ${sel.diff > 0 ? '' : sel.diff < 0 && settled ? 'refund' : 'ok'}">${sel.diff > 0
          ? `${money(sel.diff)}<button type="button" class="copy" data-copy="${sel.diff}">Sao chép</button>`
          : sel.diff < 0 && settled ? money(-sel.diff) : sel.paid > sel.verified ? 'Chờ xác nhận' : 'Đã nộp đủ'}</span></div>
      ${sel.adults > 1 || sel.paid ? `<div class="muted small">${sel.adults} người lớn × ${money(per)}${sel.paid ? ` · đã nộp ${money(sel.paid)}` : ''}</div>` : ''}
      ${sel.diff < 0 && settled ? '<div class="muted small">Người tổ chức sẽ chuyển trả lại cho bạn.</div>' : ''}
      ${sel.diff > 0 ? `<div class="bank-row"><span class="lbl">Nội dung</span>
        <span class="v">${esc(content)}<button type="button" class="copy" data-copy="${esc(content)}">Sao chép</button></span></div>` : ''}`;
  }
  const qrImage = esc(info.anh_qr || '');
  const transfer = `<div class="card bank">
    ${financeHeader('Chuyển khoản', 'members')}
    <label class="field"><span>Người nộp tiền</span>
      <select id="payFor">
        <option value="">Chọn tên để xem số tiền của bạn</option>
        ${rows.map(r => `<option value="${esc(r.m.name)}" ${r.m.name === state.payFor ? 'selected' : ''}>${esc(r.m.name)}</option>`).join('')}
      </select>
    </label>
    ${selInfo}
    ${qrImage ? `<button type="button" class="qr" data-zoom="${qrImage}" aria-label="Phóng to mã QR">
      <img src="${qrImage}" alt="Mã QR nhận tiền" loading="lazy">
    </button>
    <p class="muted small center">Quét mã bằng ứng dụng ngân hàng và nhập số tiền cùng nội dung chuyển khoản.</p>`
      : `<p class="muted small center">Chưa có mã QR chuyển khoản. ${bank && acc
        ? 'Bạn có thể chuyển khoản bằng thông tin tài khoản bên dưới.'
        : 'Vui lòng liên hệ người tổ chức để nhận thông tin thanh toán.'}</p>`}

    ${bank ? `<div class="bank-row"><span class="lbl">Ngân hàng</span><span class="v">${esc(bank)}</span></div>` : ''}
    ${acc ? `<div class="bank-row"><span class="lbl">Số tài khoản</span>
      <span class="v">${esc(acc)}<button type="button" class="copy" data-copy="${esc(acc)}">Sao chép</button></span></div>` : ''}
    ${holder ? `<div class="bank-row"><span class="lbl">Chủ tài khoản</span><span class="v">${esc(holder)}</span></div>` : ''}
    ${sel && sel.verified < sel.due ? `<label class="tick">
      <input type="checkbox" data-mark="${esc(sel.m.name)}" ${sel.diff <= 0 ? 'checked' : ''}>
      <span>Báo đã chuyển khoản cho ${esc(sel.m.name)}</span>
    </label>` : ''}
  </div>`;

  // Khối 3: tình hình từng người
  const status = r => {
    if (r.diff <= 0 && r.paid > r.verified) return '<span class="st self">☑️ Đã báo nộp</span>';
    if (r.diff > 0) {
      if (r.paid === 0) return `<span class="st no">Chưa nộp</span>`;
      return `<span class="st part">${settled ? 'Nộp thêm' : 'Thiếu'} ${money(r.diff)}</span>`;
    }
    if (r.diff < 0 && settled) return `<span class="st back">Trả lại ${money(-r.diff)}</span>`;
    return '<span class="st ok">✅ Đủ</span>';
  };
  const list = `<div class="card">
    <h3>${settled ? 'Quyết toán từng người' : 'Tình hình nộp tiền'}</h3>
    <ul class="pay-list">
      ${rows.map(r => `<li class="pay-row ${me && norm(r.m.name) === me ? 'me' : ''}">
          <div class="pay-who"><b>${esc(r.m.name)}</b>
            <div class="muted small">${r.adults} người lớn · ${money(r.due)}${r.paid ? ` · đã nộp ${money(r.paid)}` : ''}</div>${paidItems(r.m)}</div>
          ${status(r)}
        </li>`).join('')}
    </ul>
  </div>`;

  $('#payBox').innerHTML = `<div class="pay-col">${transfer}${summary}</div>${list}${collectTable()}`;
}

// Tích / bỏ tích "đã nộp"
function markPaid(box) {
  const name = box.dataset.mark;
  const paid = box.checked;
  const ok = confirm(paid
    ? `Xác nhận "${name}" đã chuyển khoản tiền du lịch?`
    : `Bỏ đánh dấu đã nộp của "${name}"?`);
  if (!ok) { box.checked = !paid; return; }
  box.disabled = true;
  call('markPaid', { name, paid })
    .then(members => {
      edits++;
      state.data.members = members;
      cache.save();
      membersChanged();
      toast(paid ? '☑️ Đã báo nộp, chờ người tổ chức kiểm tra' : 'Đã bỏ đánh dấu');
    })
    .catch(err => {
      box.checked = !paid;
      box.disabled = false;
      toast('Không lưu được: ' + err.message);
    });
}

document.addEventListener('change', e => {
  if (e.target.matches('[data-mark]')) return markPaid(e.target);
  if (e.target.id === 'payFor') {
    state.payFor = e.target.value;
    renderPayment();
    $('#payFor').focus({ preventScroll: true });
    $('#payFor').scrollIntoView({ block: 'nearest' });
  }
});

function copyText(text) {
  const done = () => toast('📋 Đã sao chép: ' + text);
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).then(done, () => {});
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch (err) { /* bỏ qua */ }
  ta.remove();
}

/* ---------- Chi tiêu: sổ quỹ (người tổ chức nhập trong trang "Chi tiêu") ---------- */
// Khớp theo nguyên từ (đã bỏ dấu), vd "tham quan" không bị nhận nhầm là "ăn"
const GROUP_ICONS = [
  [/\b(ve|tham quan|vui choi)\b/, '🎫'], [/\b(an|uong|com|nha hang|bua)\b/, '🍜'],
  [/\b(xe|di chuyen|may bay|tau|thuyen|xang)\b/, '🚌'], [/\b(phong|khach san|homestay|resort|nghi)\b/, '🏨'],
  [/\b(qua|dac san|mua sam)\b/, '🎁'],
];
const groupIcon = g => (GROUP_ICONS.find(([re]) => re.test(norm(g))) || [0, '🧾'])[1];

function renderExpenses() {
  const box = $('#spendBox');
  if (!box) return;
  const list = state.data.expenses || []; // backend cũ chưa có
  const members = state.data.members;
  const { collected, spent, left } = fundTotals();
  const adults = members.reduce((s, m) => s + 1 + m.adults, 0);
  const avg = adults ? Math.round(spent / adults / 1000) * 1000 : 0;

  // Khối 1: quỹ
  const fund = `<div class="card fund">
    ${financeHeader('Quỹ chuyến đi', 'expenses')}
    <div class="fund-grid">
      <div><span>Đã thu</span><b>${money(collected)}</b></div>
      <div><span>Đã chi</span><b class="spent">${money(spent)}</b></div>
      <div class="${left < 0 ? 'over' : 'left'}"><span>${left < 0 ? 'Vượt quỹ' : 'Còn lại'}</span><b>${money(Math.abs(left))}</b></div>
    </div>
    ${collected ? `<div class="progress fund-bar ${left < 0 ? 'over' : ''}"><span style="width:${Math.min(100, spent / collected * 100)}%"></span></div>
      <p class="muted small">Đã chi ${Math.round(spent / collected * 100)}% quỹ</p>` : ''}
    ${avg && adults > 1 ? `<p class="fund-avg">Bình quân mỗi người lớn <b>${money(avg)}</b></p>` : ''}
  </div>`;

  if (!list.length) {
    box.innerHTML = fund + '<div class="card empty">🧾 Chưa có khoản chi nào.<br>Người tổ chức sẽ cập nhật tại đây.</div>';
    return;
  }

  // Khối 2: chi theo nhóm (lớn nhất lên đầu)
  const groups = new Map();
  list.forEach(x => groups.set(x.group, (groups.get(x.group) || 0) + x.amount));
  const sorted = [...groups.entries()].sort((a, b) => b[1] - a[1]);
  const byGroup = sorted.length < 2 ? '' : `<div class="card">
    <h3>Chi theo nhóm</h3>
    <ul class="grp-list">${sorted.map(([g, amt], i) => `<li style="--c:${COLORS[i % COLORS.length]}">
      <div class="grp-top"><span>${groupIcon(g)} ${esc(g || 'Chưa phân nhóm')}</span><b>${money(amt)}</b></div>
      <div class="grp-bar"><span style="width:${spent ? amt / spent * 100 : 0}%"></span></div>
    </li>`).join('')}</ul>
  </div>`;

  // Khối 3: các khoản chi theo ngày (ngày gần nhất lên đầu, giữ thứ tự nhập trong ngày)
  const days = new Map();
  list.forEach(x => {
    const d = String(x.date).split(' ')[0] || 'Chưa ghi ngày';
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(x);
  });
  const items = `<div class="card">
    <h3>Các khoản chi <span class="muted small">(${list.length})</span></h3>
    ${[...days.entries()].reverse().map(([d, xs]) => `<div class="exp-day">
      ${days.size > 1 || d !== 'Chưa ghi ngày' ? `<div class="exp-day-head"><span>${esc(d)}</span>${xs.length > 1 ? `<b>${money(xs.reduce((s, x) => s + x.amount, 0))}</b>` : ''}</div>` : ''}
      <ul class="exp-list">${xs.map(x => `<li>
        <span class="exp-ico">${groupIcon(x.group)}</span>
        <div class="exp-body"><b>${esc(x.item || x.group)}</b>
          <div class="muted small">${esc(x.group)}${x.payer ? ` · 👤 ${esc(x.payer)}` : ''}${x.note ? ` · ${esc(x.note)}` : ''}</div></div>
        <div class="exp-amt">${money(x.amount)}
          ${x.image ? `<button type="button" class="link-btn small" data-zoom="${esc(x.image)}">Hoá đơn</button>` : ''}</div>
      </li>`).join('')}</ul>
    </div>`).join('')}
  </div>`;

  box.innerHTML = `<div class="pay-col">${fund}${byGroup}</div>${items}`;
}

/* ---------- 2. Đăng ký ---------- */
function renderRegisterState() {
  const closed = !!state.data.closed;
  $('#regClosed').hidden = !closed;
  $('#regFields').disabled = closed;
  renderComposer();
}

$('#familyToggle').addEventListener('change', e => {
  const on = e.target.checked;
  $('#familyFields').hidden = !on;
  const form = $('#regForm');
  const adults = form.elements.namedItem('adults');
  const children = form.elements.namedItem('children');
  if (on && +adults.value === 0 && +children.value === 0) adults.value = 1;
});

document.addEventListener('click', e => {
  const step = e.target.closest('[data-step]');
  if (step) {
    const input = step.parentElement.querySelector('input');
    input.value = Math.max(0, Math.min(20, (parseInt(input.value, 10) || 0) + Number(step.dataset.step)));
  }
});

$('#regForm').addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  const el = n => form.elements.namedItem(n);
  const errBox = $('#regError');
  const data = {
    name: el('name').value.trim(),
    family: el('family').checked,
    adults: parseInt(el('adults').value, 10) || 0,
    children: parseInt(el('children').value, 10) || 0,
    note: el('note').value.trim(),
  };
  let error = '';
  if (!data.name) error = 'Vui lòng nhập tên thành viên';
  else if (data.family && data.adults + data.children === 0) error = 'Vui lòng nhập số người lớn hoặc trẻ em đi cùng';
  if (error) {
    errBox.textContent = error;
    errBox.hidden = false;
    const field = el(!data.name ? 'name' : 'adults');
    field.closest('.field, .family-box').after(errBox);
    field.focus();
    errBox.scrollIntoView({ block: 'nearest' });
    return;
  }
  errBox.hidden = true;
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true;
  btn.textContent = 'Đang gửi…';
  call('register', data)
    .then(members => {
      edits++;
      state.data.members = members;
      cache.save();
      store.set('travel_name', data.name);
      state.payFor = data.name;
      $('#memberSearch').value = '';
      form.reset();
      $('#familyFields').hidden = true;
      membersChanged();
      renderRegisterState();
      showTab('list', true);
      $('#memberList .me')?.scrollIntoView({ block: 'nearest' });
      confetti();
      toast('Đã đăng ký tham gia');
    })
    .catch(err => {
      errBox.textContent = err.message;
      errBox.hidden = false;
      errBox.scrollIntoView({ block: 'nearest' });
    })
    .finally(() => {
      btn.disabled = false;
      btn.textContent = 'Gửi đăng ký';
    });
});

/* ---------- 3. Danh sách ---------- */
function avatar(name, cls) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const letter = name.trim().split(/\s+/).pop().charAt(0).toUpperCase();
  const bg = COLORS[h % COLORS.length];
  return `<span class="avatar ${cls || ''}" style="background:${bg}">${esc(letter)}</span>`;
}

function renderMembers() {
  const list = state.data.members;
  const st = memberStats(list);
  $('#memberStats').innerHTML = [
    [st.people, 'Tổng số'],
    [st.adults, 'Người lớn'],
    [st.children, 'Trẻ em'],
    [new Set(list.map(m => m.room.trim()).filter(Boolean)).size, 'Phòng'],
  ].map(([count, label]) => `<div class="stat"><b>${count}</b><span>${label}</span></div>`).join('');

  const q = norm($('#memberSearch').value);
  const me = norm(store.get('travel_name'));
  const rows = list
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => !q || norm([m.name, m.room, m.note].join(' ')).includes(q));

  // Gom theo cột "Xếp phòng": cùng giá trị = ở chung phòng. Sắp theo số phòng, chưa xếp nằm cuối.
  const groups = new Map();
  rows.forEach(r => {
    const key = r.m.room.trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });
  const rooms = [...groups.keys()].sort((a, b) =>
    !a ? 1 : !b ? -1 : a.localeCompare(b, 'vi', { numeric: true }));

  // Người ghép cùng phòng (tính trên cả danh sách, không phụ thuộc ô tìm kiếm)
  const mates = new Map();
  list.forEach(m => { const key = m.room.trim(); if (key) mates.set(key, [...(mates.get(key) || []), m]); });

  const row = ({ m, i }) => {
    const others = (mates.get(m.room.trim()) || []).filter(x => x !== m);
    const details = (others.length ? `<span class="m-mate">🤝 Ghép với <b>${others.map(x => esc(x.name)).join(', ')}</b></span>` : '')
      + (m.note ? `<span>📝 ${esc(m.note)}</span>` : '')
      + (m.paid ? `<span>💰 Đã nộp ${(state.data.receipts || []).filter(x => norm(x.member) === norm(m.name)).map(x => `${esc(x.item)} ${money(x.amount)}`).join(' · ') || money(m.paid)}</span>` : '');
    const isMe = me && norm(m.name) === me;
    return `<li class="m-row ${isMe ? 'me' : ''}">
      <span class="m-idx">${i + 1}</span>
      <span class="m-who">${avatar(m.name, 'sm')}<b>${esc(m.name)}</b>${isMe ? '<span class="tag" style="--c:var(--coral)">Bạn</span>' : ''}</span>
      <span class="m-det">
        <span class="m-adults" title="Người lớn (tính cả người đăng ký)">${1 + m.adults}</span>
        <span class="m-kids ${m.children ? '' : 'zero'}" title="Trẻ em">${m.children}</span>
      </span>
      <span class="m-note">${details}</span>
    </li>`;
  };

  // Desktop: bảng nhiều cột (.m-det bị "trải" thành các cột). Điện thoại: mỗi người 2–3 dòng.
  $('#memberList').innerHTML = rows.length
    ? `<li class="m-row m-head" aria-hidden="true">
         <span class="m-idx">#</span><span class="m-who">Thành viên</span>
         <span class="m-det"><span class="m-adults">Người lớn</span><span class="m-kids">Trẻ em</span></span>
         <span class="m-note">Ghép phòng / Ghi chú</span>
       </li>` +
      rooms.map((room, gi) => {
        const items = groups.get(room);
        const full = mates.get(room) || items;
        const people = memberStats(items.map(r => r.m)).people;
        const label = !room ? 'Chưa ghép phòng' : /^\d+$/.test(room) ? 'Phòng ' + room : room;
        return `<li class="room-group ${room ? '' : 'unassigned'}" style="--c:${room ? COLORS[gi % COLORS.length] : 'var(--muted)'}">
          <div class="room-head">${icon('hotel')} <b>${esc(label)}</b>
            <span>· ${items.length} thành viên${people !== items.length ? ` · ${people} người` : ''}</span>
            ${room && full.length === 1 && !items[0].m.adults ? '<em class="room-need">Cần ghép thêm</em>' : ''}</div>
          <ul>${items.map(row).join('')}</ul>
        </li>`;
      }).join('')
    : `<li class="empty">${q ? '🔍 Không tìm thấy ai' : '🙋 Chưa có ai đăng ký, hãy là người đầu tiên!'}</li>`;
}

$('#memberSearch').addEventListener('input', () => {
  renderMembers();
  const panel = $('#tab-list');
  const search = $('.search', panel);
  const offset = $('#memberList').getBoundingClientRect().top - panel.getBoundingClientRect().top - search.offsetHeight;
  if (offset < 0) panel.scrollTop += offset;
});

/* ---------- 4. Trò chuyện ---------- */
const chat = { pending: [], timer: null, stick: false };
const messages = $('#commentList');
let followMessages = true;
messages.addEventListener('scroll', () => {
  if (messages.clientHeight) followMessages = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 80;
}, { passive: true });
// Khi bàn phím hay ô soạn thay đổi chiều cao, chỉ bám đáy nếu đang đọc tin mới.
new ResizeObserver(() => {
  if (messages.clientHeight && followMessages) messages.scrollTop = messages.scrollHeight;
}).observe(messages);

// "27/09/2026 10:12:33" -> { day: '27/09/2026', time: '10:12' }
function splitTime(s) {
  let str = String(s || '');
  if (/^\d{4}-\d\d-\d\dT.*Z$/.test(str)) { // giờ máy chủ là UTC, đổi sang giờ trên máy người xem
    const d = new Date(str);
    const pad = n => String(n).padStart(2, '0');
    str = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const t = str.match(/(\d{1,2}):(\d{2})/);
  return { day: str.split(/[ ,T]+/)[0] || '', time: t ? t[1].padStart(2, '0') + ':' + t[2] : '' };
}

// Đã có tên thì ẩn ô nhập tên, chỉ hiện "Đang nhắn với tên …"
function renderComposer() {
  const name = store.get('travel_name');
  $('#nameRow').hidden = !!name;
  $('#meRow').hidden = !name;
  $('#meName').textContent = name;
  if (name) $('#commentForm').elements.namedItem('name').value = name;
}

function renderComments() {
  const box = $('#commentList');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  const { info, members } = state.data;
  const me = norm(store.get('travel_name'));
  // API trả tin mới nhất trước -> đảo lại cho tin cũ ở trên, tin mới ở dưới
  const list = state.data.comments.slice().reverse().concat(chat.pending);

  $('#chatTitle').textContent = info.ten_chuyen_di || 'Trò chuyện';
  $('#chatSub').textContent = members.length
    ? `${memberStats(members).people} thành viên · ${list.length} tin nhắn`
    : 'Hỏi đáp, rủ rê, chia sẻ';
  $('#chatFaces').innerHTML = members.slice(-3).map(m => avatar(m.name, 'sm')).join('');

  // Gom các tin liên tiếp của cùng một người trong cùng một ngày
  const sameGroup = (a, b) => a && b && norm(a.name) === norm(b.name) && splitTime(a.time).day === splitTime(b.time).day;
  let html = '';
  let lastDay = '';
  list.forEach((c, i) => {
    const t = splitTime(c.time);
    if (t.day && t.day !== lastDay) {
      html += `<li class="chat-sep"><span>${esc(t.day)}</span></li>`;
      lastDay = t.day;
    }
    const first = !sameGroup(list[i - 1], c);
    const last = !sameGroup(c, list[i + 1]);
    const mine = me && norm(c.name) === me;
    html += `<li class="msg ${mine ? 'me' : ''} ${first ? 'first' : ''} ${last ? 'last' : ''} ${c.pending ? 'pending' : ''}">
      ${mine ? '' : last ? avatar(c.name, 'sm') : '<span class="avatar-gap"></span>'}
      <div class="msg-body">
        ${first && !mine ? `<div class="msg-name">${esc(c.name)}</div>` : ''}
        <div class="bubble">${esc(c.content)}</div>
        ${last ? `<div class="msg-time">${c.pending ? '🕓' : esc(t.time)}</div>` : ''}
      </div>
    </li>`;
  });
  box.innerHTML = html || '<li class="chat-empty">Gửi tin nhắn đầu tiên cho nhóm.</li>';
  if (nearBottom || chat.stick) {
    box.scrollTop = box.scrollHeight;
    chat.stick = false;
  }
}

function autoGrow(el) {
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, 120) + 'px';
}

const composerText = $('#commentForm').elements.namedItem('content');
composerText.addEventListener('input', () => autoGrow(composerText));
// Máy tính: Enter để gửi, Shift+Enter xuống dòng. Bỏ qua khi bộ gõ tiếng Việt đang ghép chữ.
composerText.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) {
    e.preventDefault();
    const form = $('#commentForm');
    form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true }));
  }
});

$('#changeName').addEventListener('click', () => {
  store.set('travel_name', '');
  const input = $('#commentForm').elements.namedItem('name');
  input.value = '';
  renderComposer();
  input.focus();
});

$('#commentForm').addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  const nameInput = form.elements.namedItem('name');
  const errBox = $('#commentError');
  const data = { name: (store.get('travel_name') || nameInput.value).trim(), content: composerText.value.trim() };
  if (!data.name) {
    errBox.textContent = 'Nhập tên của bạn trước nhé';
    errBox.hidden = false;
    nameInput.focus();
    return;
  }
  if (!data.content) return;
  errBox.hidden = true;
  store.set('travel_name', data.name);
  renderComposer();

  // Hiện tin ngay (mờ) trong lúc chờ server lưu
  const msg = { name: data.name, content: data.content, time: '', pending: true };
  chat.pending.push(msg);
  composerText.value = '';
  autoGrow(composerText);
  chat.stick = true;
  renderComments();

  call('addComment', data)
    .then(comments => { edits++; state.data.comments = comments; cache.save(); })
    .catch(err => {
      errBox.textContent = 'Gửi không được: ' + err.message;
      errBox.hidden = false;
      if (!composerText.value) composerText.value = data.content;
    })
    .finally(() => {
      chat.pending = chat.pending.filter(m => m !== msg);
      chat.stick = true;
      renderComments();
    });
});

/* ---------- Chung ---------- */
let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2500);
}

function confetti() {
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  let html = '';
  for (let i = 0; i < 90; i++) {
    const dur = 1.8 + Math.random() * 1.6;
    html += `<i style="left:${Math.random() * 100}%;background:${COLORS[i % COLORS.length]};` +
      `--dx:${(Math.random() - .5) * 200}px;--r:${Math.random() * 900 - 450}deg;` +
      `animation-duration:${dur}s;animation-delay:${Math.random() * .4}s;` +
      `${i % 3 === 0 ? 'border-radius:50%;width:9px;height:9px;' : ''}"></i>`;
  }
  box.innerHTML = html;
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4000);
}

function openLightbox(src) {
  const box = document.createElement('dialog');
  box.className = 'lightbox';
  box.setAttribute('aria-label', 'Xem ảnh');
  box.innerHTML = `<button type="button" aria-label="Đóng ảnh">×</button>
    <img decoding="async" src="${esc(src.replace(/sz=w\d+/, 'sz=w2000'))}" alt="" referrerpolicy="no-referrer">`;
  box.addEventListener('click', () => box.close());
  box.addEventListener('close', () => box.remove());
  document.body.appendChild(box);
  box.showModal();
}

document.addEventListener('click', e => {
  const t = e.target;
  const tab = t.closest('[data-tab]');
  if (tab) return showTab(tab.dataset.tab);
  const go = t.closest('[data-go]');
  if (go) {
    showTab(go.dataset.go);
    $('#tab-' + go.dataset.go).scrollTop = 0;
    $('#tab-' + go.dataset.go + ' h1')?.focus({ preventScroll: true });
    return;
  }
  const zoom = t.closest('[data-zoom]');
  if (zoom) return openLightbox(zoom.dataset.zoom);
  const more = t.closest('[data-more]');
  if (more) {
    const p = more.previousElementSibling;
    const open = p.classList.toggle('clamp');
    more.textContent = open ? 'Xem thêm' : 'Thu gọn';
    more.setAttribute('aria-expanded', String(!open));
    if (open) more.closest('.guide, .tl-body').scrollIntoView({ block: 'nearest' });
    return;
  }
  const cp = t.closest('[data-copy]');
  if (cp) return copyText(cp.dataset.copy);
  const rf = t.closest('[data-refresh]');
  if (rf) {
    if (rf.dataset.refresh === 'expenses') refresh('members');
    refresh(rf.dataset.refresh, rf);
  }
});

$('#retryBtn').addEventListener('click', load);
load();
