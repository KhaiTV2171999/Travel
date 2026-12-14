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
};
const fitViewport = () => { viewportFrame ||= requestAnimationFrame(applyViewport); };
applyViewport();
window.addEventListener('resize', fitViewport, { passive: true });
window.visualViewport?.addEventListener('resize', fitViewport, { passive: true });

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const state = { data: null, tab: 'trip', subtab: 'overview' };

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
const syncing = on => { $('#tripSync').textContent = on ? 'ĐANG CẬP NHẬT…' : 'CHUYẾN ĐI CỦA NHÓM'; };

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
      ({ members: membersChanged, comments: () => update('comments'), expenses: () => update('spend'), collect: () => update('pay') })[kind]();
    })
    .catch(err => btn && toast(err.message))
    .finally(() => btn && btn.classList.remove('spinning'));
}

/* ---------- Điều hướng ---------- */
function showTab(tab, skipRefresh) {
  state.tab = tab;
  const ready = !!state.data;
  $$('.tab').forEach(s => { s.hidden = !ready || s.id !== 'tab-' + tab; });
  $$('.bottom-nav button:not(.nav-brand)').forEach(b => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
  const panel = $('#tab-' + tab);
  if (panel) panel.scrollTop = 0;
  if (ready && !skipRefresh) {
    if (tab === 'list' || tab === 'pay' || tab === 'spend') refresh('members');
    if (tab === 'list') refresh('collect');
    if (tab === 'pay') refresh('collect');
    if (tab === 'spend') refresh('expenses');
    if (tab === 'comments') refresh('comments');
  }
  // Tab trò chuyện: cuộn xuống tin mới nhất và tự tải tin mới mỗi 8 giây
  clearInterval(chat.timer);
  if (ready && tab === 'comments') {
    chat.stick = true;
    dirty.add('comments');
    chat.timer = setInterval(() => { if (!document.hidden) refresh('comments'); }, 8000);
  }
  paint();
}

// Quay lại trang (mở lại app, chuyển tab trình duyệt) thì tải tin mới ngay
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.data && state.tab === 'comments') refresh('comments');
});

/* ---------- 1. Giới thiệu chuyến đi ---------- */
const COLORS = ['#ff6b4a', '#14b8a6', '#a855f7', '#ffb020', '#3b82f6', '#ec4899'];
const PLACE_EMOJI = ['🏞️', '🌊', '⛰️', '🏖️', '🌸', '🏯', '🌅'];
const FOOD_EMOJI = ['🍜', '🍲', '🥖', '🍢', '🦐', '🍚', '☕', '🍧'];
const HOTEL_EMOJI = ['🏨', '🏡', '🛏️', '🏩'];
const WAVES = `<svg class="waves" viewBox="0 0 1440 100" preserveAspectRatio="none" aria-hidden="true">
  <path class="back" fill="currentColor" d="M0,40 C200,90 440,10 720,50 C1000,90 1240,20 1440,45 L1440,100 L0,100 Z"/>
  <path fill="currentColor" d="M0,60 C240,100 480,20 720,55 C960,90 1200,35 1440,62 L1440,100 L0,100 Z"/></svg>`;

// Thẻ dùng chung cho Điểm đến, Ăn uống, Khách sạn: ảnh (hoặc emoji) bên trái, chữ bên phải
function cards(items, emojis, colorOffset) {
  return items.map((g, i) => {
    const long = g.content.length > 110;
    const maps = g.address
      ? `<a class="addr" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(g.address)}" target="_blank" rel="noopener">📍 ${esc(g.address)}</a>`
      : '';
    const tel = g.phone
      ? `<a class="addr" href="tel:${esc(g.phone.replace(/[^\d+]/g, ''))}">📞 ${esc(g.phone)}</a>`
      : '';
    return `<article class="guide" style="--c:${COLORS[(i + colorOffset) % COLORS.length]}">
      ${g.image
        ? `<img src="${esc(thumb(g.image, 480))}" alt="${esc(g.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-zoom="${esc(g.image)}">`
        : `<div class="guide-ph">${emojis[i % emojis.length]}</div>`}
      <div class="guide-body">
        <h3>${esc(g.title)}</h3>
        ${maps}${tel}
        <p class="${long ? 'clamp' : ''}">${esc(g.content)}</p>
        ${long ? '<button type="button" class="link-btn" data-more>Xem thêm</button>' : ''}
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
  $('#navBrand').textContent = '✈️ ' + title;

  const dates = [info.ngay_di, info.ngay_ve].filter(Boolean).join(' → ');
  const hero = $('#hero');
  hero.classList.toggle('has-img', !!info.anh_bia);
  hero.innerHTML =
    (info.anh_bia
      ? `<img src="${esc(thumb(info.anh_bia, 1200))}" alt="" decoding="async" fetchpriority="high" referrerpolicy="no-referrer">`
      : '<div class="sun"></div>') +
    `<div class="hero-body">
       <h1>${esc(title)}</h1>
       <div class="hero-meta">
         ${info.dia_diem ? `<span class="pill">📍 ${esc(info.dia_diem)}</span>` : ''}
         ${dates ? `<span class="pill">📅 ${esc(dates)}</span>` : ''}
       </div>
     </div>` + WAVES;

  const phone = (info.lien_he || '').match(/(\+?\d[\d .]{7,}\d)/);
  const contact = phone
    ? esc(info.lien_he).replace(esc(phone[1]), `<a href="tel:${esc(phone[1].replace(/[ .]/g, ''))}">${esc(phone[1])}</a>`)
    : esc(info.lien_he);
  const rows = [
    ['📞', 'Liên hệ', contact],
  ].filter(r => r[2]);

  $('#sec-info').hidden = !rows.length && !info.gioi_thieu;
  $('#sec-info').innerHTML =
    (info.gioi_thieu ? `<p class="intro">${esc(info.gioi_thieu)}</p>` : '') +
    (rows.length
      ? `<ul class="info-rows">${rows.map(r =>
          `<li><span class="ico">${r[0]}</span><span class="lbl">${r[1]}</span><span class="val">${r[2]}</span></li>`).join('')}</ul>`
      : '');

  $('#sec-gallery').hidden = !gallery.length;
  // Lưới ảnh nhỏ: tải bản thu nhỏ 400px, bấm vào mới mở ảnh lớn
  $('#gallery').innerHTML = gallery.map(g =>
    `<button type="button" data-zoom="${esc(g.url)}" aria-label="Xem ảnh ${esc(g.name)}">
       <img src="${esc(thumb(g.url, 480))}" alt="${esc(g.name)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">
     </button>`).join('');

  $('#guideList').innerHTML = cards(guide, PLACE_EMOJI, 0);
  $('#sec-guide').hidden = !guide.length;
  $('#foodList').innerHTML = cards(food, FOOD_EMOJI, 3);
  $('#sec-food').hidden = !food.length;
  $('#hotelList').innerHTML = cards(hotel, HOTEL_EMOJI, 4);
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
    return `<article class="day" style="--c:${COLORS[i % COLORS.length]}">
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
            ${s.activity && s.place ? `<span>📍 ${esc(s.place)}</span>` : ''}
            ${s.note ? `<span>💡 ${esc(s.note)}</span>` : ''}
          </div>
          ${s.image ? `<button type="button" class="tl-photo" data-zoom="${esc(s.image)}" aria-label="Xem ảnh ${esc(s.activity || s.place)}"><img src="${esc(thumb(s.image, 240))}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></button>` : ''}
        </li>`).join('')}
      </ol>
    </article>`;
  }).join('');
  $('#sec-schedule').hidden = !days.size;

  renderBudget();
  $('#sec-estimate').hidden = !(state.data.estimates || []).length;
  renderEstimateSoon();
  renderCrowd();
  renderSubtabs();
}

/* Tab con trong "Chuyến đi": mỗi lần chỉ hiện 1 mục để khỏi cuộn dài */
const SUBTABS = [
  ['overview', 'Tổng quan'],
  ['schedule', 'Lịch trình'],
  ['estimate', 'Dự trù chi phí'],
  ['budget', 'Khái toán'],
];

function renderSubtabs() {
  const sections = $$('#tab-trip [data-panel]');
  // Tab chỉ hiện khi có ít nhất 1 mục có dữ liệu (mục trống đã được đặt hidden)
  const available = SUBTABS.filter(([id]) => sections.some(s => s.dataset.panel === id && !s.hidden));
  if (!available.some(([id]) => id === state.subtab)) state.subtab = available.length ? available[0][0] : '';

  $('#subtabs').hidden = available.length < 2;
  const ids = available.map(([id]) => id).join();
  if ($('#subtabs').dataset.ids !== ids) {
    $('#subtabs').dataset.ids = ids;
    $('#subtabs').innerHTML = available.map(([id, label]) => `<button type="button" role="tab" data-subtab="${id}">${label}</button>`).join('');
  }
  $$('#subtabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.subtab === state.subtab));
  if (state.subtab === 'estimate' && estimateDirty) renderEstimate();
  sections.forEach(s => s.classList.toggle('off', s.dataset.panel !== state.subtab));
  $('#tripEmpty').hidden = available.length > 0;
}

function showSubtab(id) {
  state.subtab = id;
  renderSubtabs();
  // Nếu đang cuộn xuống dưới thì đưa về đầu nội dung tab
  const bar = $('#subtabs');
  const panel = $('#tab-trip');
  const top = bar.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop;
  if (panel.scrollTop > top) panel.scrollTo({ top, behavior: 'smooth' });
}

// Khung dưới ảnh bìa: avatar + số người đã đăng ký
function renderCrowd() {
  const { members } = state.data;
  const people = memberStats(members).people;
  $('#crowd').hidden = !members.length;
  $('#crowd').innerHTML = members.length
    ? `<div class="faces">${members.slice(-5).map(m => avatar(m.name, 'sm')).join('')}</div>
       <span><b>${people} người</b> đã sẵn sàng lên đường</span><span class="crowd-go" aria-hidden="true">›</span>`
    : '';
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
  $('#sec-budget').hidden = !html;
}

/* ---------- Dự trù chi phí (công thức ở estimate.js) ---------- */
// Trình bày giống sheet "Dự trù chi phí": số người, bảng khoản chi theo mục A, B…, rồi tổng hợp theo nhóm.
let estimateDirty = true;
function renderEstimateSoon() { estimateDirty = true; if (state.subtab === 'estimate') renderEstimate(); }
function renderEstimate() {
  estimateDirty = false;
  const items = state.data.estimates || []; // backend cũ chưa có
  $('#sec-estimate').hidden = !items.length;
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
    <h3>DỰ TRÙ CHI PHÍ CHUYẾN ĐI ${esc(String(state.data.info.ten_chuyen_di || '').toLocaleUpperCase('vi'))}</h3>
    <p><i>Đơn vị: VNĐ. Số liệu là ước tính; chi phí thực tế xem ở mục Chi tiêu.</i></p>
    ${counts}${detail}${summary}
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
  const collected = rows.reduce((s, r) => s + r.paid, 0);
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
        <span class="phase done">🧾 Đã quyết toán</span>
        <div class="pay-fee"><span>Thực tế mỗi người lớn</span><b>${money(per)}</b></div>
        <p class="muted small">${adults} người lớn${fee ? ` · đã tạm thu ${money(fee)}/người` : ''}</p>
        ${pending ? `<p class="pending-note">☑️ ${pending} người tự báo đã nộp, chờ người tổ chức kiểm tra</p>` : ''}
        <div class="settle-grid">
          <div><span>Đã thu</span><b>${money(collected)}</b></div>
          <div class="owe"><span>Cần thu thêm</span><b>${money(owe)}</b></div>
          <div class="refund"><span>Cần trả lại</span><b>${money(refund)}</b></div>
        </div>
      </div>`
    : `<div class="card pay-sum">
        <span class="phase">⏳ Đang tạm thu</span>
        <div class="pay-fee"><span>Tạm thu mỗi người lớn</span><b>${money(per)}</b></div>
        <p class="muted small">Trẻ em không tính tiền · ${adults} người lớn · cần thu ${money(totalDue)}.
          Sau chuyến đi sẽ quyết toán theo số thực tế (nộp thêm hoặc trả lại).</p>
        <div class="progress" aria-label="Đã thu"><span style="width:${totalDue ? Math.min(100, collected / totalDue * 100) : 0}%"></span></div>
        <div class="pay-nums"><span>Đã thu <b>${money(collected)}</b></span><span><b>${done}/${rows.length}</b> đã nộp đủ</span></div>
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
          : sel.diff < 0 && settled ? money(-sel.diff) : '✅ Đã nộp đủ'}</span></div>
      <div class="muted small">${sel.adults} người lớn × ${money(per)} = ${money(sel.due)}${sel.paid ? ` · đã nộp ${money(sel.paid)}` : ''}</div>
      ${sel.diff < 0 && settled ? '<div class="muted small">Người tổ chức sẽ chuyển trả lại cho bạn.</div>' : ''}
      ${sel.diff > 0 ? `<div class="bank-row"><span class="lbl">Nội dung</span>
        <span class="v">${esc(content)}<button type="button" class="copy" data-copy="${esc(content)}">Sao chép</button></span></div>` : ''}`;
  }
  const qrImage = esc(info.anh_qr || '');
  const transfer = `<div class="card bank">
    <h3>🏦 Chuyển khoản</h3>
    ${qrImage ? `<button type="button" class="qr" data-zoom="${qrImage}" aria-label="Phóng to mã QR">
      <img src="${qrImage}" alt="Mã QR nhận tiền" loading="lazy">
    </button>
    <p class="muted small center">Quét mã QR bằng app ngân hàng, rồi nhập <b>số tiền</b> và <b>nội dung</b> bên dưới</p>`
      : `<p class="muted small center">Chưa có mã QR chuyển khoản. ${bank && acc
        ? 'Bạn có thể chuyển khoản bằng thông tin tài khoản bên dưới.'
        : 'Vui lòng liên hệ người tổ chức để nhận thông tin thanh toán.'}</p>`}
    <label class="field"><span>Bạn là ai?</span>
      <select id="payFor">
        <option value="">Chọn tên để xem số tiền của bạn</option>
        ${rows.map(r => `<option value="${esc(r.m.name)}" ${r.m.name === state.payFor ? 'selected' : ''}>${esc(r.m.name)}</option>`).join('')}
      </select>
    </label>
    ${selInfo}
    ${bank ? `<div class="bank-row"><span class="lbl">Ngân hàng</span><span class="v">${esc(bank)}</span></div>` : ''}
    ${acc ? `<div class="bank-row"><span class="lbl">Số tài khoản</span>
      <span class="v">${esc(acc)}<button type="button" class="copy" data-copy="${esc(acc)}">Sao chép</button></span></div>` : ''}
    ${holder ? `<div class="bank-row"><span class="lbl">Chủ tài khoản</span><span class="v">${esc(holder)}</span></div>` : ''}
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
    <h3>📋 ${settled ? 'Quyết toán từng người' : 'Tình hình nộp tiền'}</h3>
    <p class="muted small">Chuyển khoản xong thì tích ô bên cạnh tên mình. Người tổ chức sẽ kiểm tra lại.</p>
    <ul class="pay-list">
      ${rows.map(r => {
        // Người tổ chức đã xác nhận đủ thì khoá ô tích
        const locked = r.verified >= r.due;
        return `<li class="pay-row ${me && norm(r.m.name) === me ? 'me' : ''}">
          <label class="tick ${locked ? 'locked' : ''}" title="${locked ? 'Người tổ chức đã xác nhận' : 'Tích khi đã chuyển khoản'}">
            <input type="checkbox" data-mark="${esc(r.m.name)}" ${r.diff <= 0 ? 'checked' : ''} ${locked ? 'disabled' : ''}>
          </label>
          <div class="pay-who"><b>${esc(r.m.name)}</b>
            <div class="muted small">${r.adults} người lớn · ${money(r.due)}${r.paid ? ` · đã nộp ${money(r.paid)}` : ''}</div>${paidItems(r.m)}</div>
          ${status(r)}
        </li>`;
      }).join('')}
    </ul>
  </div>`;

  $('#payBox').innerHTML = `<div class="pay-col">${summary}${transfer}</div>${list}${collectTable()}`;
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
  const collected = members.reduce((s, m) => s + (m.paid || 0), 0); // chỉ tính tiền người tổ chức đã xác nhận
  const spent = list.reduce((s, x) => s + x.amount, 0);
  const left = collected - spent;
  const adults = members.reduce((s, m) => s + 1 + m.adults, 0);
  const avg = adults ? Math.round(spent / adults / 1000) * 1000 : 0;

  // Khối 1: quỹ
  const fund = `<div class="card fund">
    <div class="fund-grid">
      <div><span>Đã thu</span><b>${money(collected)}</b></div>
      <div><span>Đã chi</span><b class="spent">${money(spent)}</b></div>
      <div class="${left < 0 ? 'over' : 'left'}"><span>${left < 0 ? 'Vượt quỹ' : 'Còn lại'}</span><b>${money(Math.abs(left))}</b></div>
    </div>
    ${collected ? `<div class="progress fund-bar ${left < 0 ? 'over' : ''}"><span style="width:${Math.min(100, spent / collected * 100)}%"></span></div>
      <p class="muted small">Đã chi ${Math.round(spent / collected * 100)}% quỹ</p>` : ''}
    ${avg ? `<p class="fund-avg">🧮 Bình quân mỗi người lớn: <b>${money(avg)}</b> <span class="muted small">(${money(spent)} ÷ ${adults} người lớn)</span></p>` : ''}
  </div>`;

  if (!list.length) {
    box.innerHTML = fund + '<div class="card empty">🧾 Chưa có khoản chi nào.<br>Người tổ chức sẽ cập nhật tại đây.</div>';
    return;
  }

  // Khối 2: chi theo nhóm (lớn nhất lên đầu)
  const groups = new Map();
  list.forEach(x => groups.set(x.group, (groups.get(x.group) || 0) + x.amount));
  const sorted = [...groups.entries()].sort((a, b) => b[1] - a[1]);
  const byGroup = `<div class="card">
    <h3>📊 Chi theo nhóm</h3>
    <ul class="grp-list">${sorted.map(([g, amt], i) => `<li style="--c:${COLORS[i % COLORS.length]}">
      <div class="grp-top"><span>${groupIcon(g)} ${esc(g)}</span><b>${money(amt)}</b></div>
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
    <h3>🧾 Các khoản chi <span class="muted small">(${list.length})</span></h3>
    ${[...days.entries()].reverse().map(([d, xs]) => `<div class="exp-day">
      <div class="exp-day-head"><span>${esc(d)}</span><b>${money(xs.reduce((s, x) => s + x.amount, 0))}</b></div>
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
      form.reset();
      $('#familyFields').hidden = true;
      membersChanged();
      renderRegisterState();
      showTab('list', true);
      confetti();
      toast('🎉 Đăng ký thành công! Hẹn gặp bạn trên xe nhé!');
    })
    .catch(err => {
      errBox.textContent = err.message;
      errBox.hidden = false;
    })
    .finally(() => {
      btn.disabled = false;
      btn.textContent = '🎉 Đăng ký ngay';
    });
});

/* ---------- 3. Danh sách ---------- */
function avatar(name, cls) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  const letter = name.trim().split(/\s+/).pop().charAt(0).toUpperCase();
  const bg = `linear-gradient(135deg, hsl(${h} 85% 62%), hsl(${(h + 45) % 360} 75% 50%))`;
  return `<div class="avatar ${cls || ''}" style="background:${bg}">${esc(letter)}</div>`;
}

function renderMembers() {
  const list = state.data.members;
  const st = memberStats(list);
  $('#memberStats').innerHTML = [
    [st.count, 'đăng ký', COLORS[0]],
    [st.adults, 'người lớn', COLORS[2]],
    [st.children, 'trẻ em', COLORS[4]],
    [st.people, 'tổng', COLORS[1]],
    [new Set(list.map(m => m.room.trim()).filter(Boolean)).size, 'phòng', COLORS[3]],
  ].map(s => `<div class="stat" style="--c:${s[2]}"><b>${s[0]}</b><span>${s[1]}</span></div>`).join('');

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
          <div class="room-head">${room ? '🛏️' : '⏳'} <b>${esc(label)}</b>
            <span>· ${items.length} thành viên${people !== items.length ? ` · ${people} người` : ''}</span>
            ${room && full.length === 1 && !items[0].m.adults ? '<em class="room-need">Cần ghép thêm</em>' : ''}</div>
          <ul>${items.map(row).join('')}</ul>
        </li>`;
      }).join('')
    : `<li class="empty">${q ? '🔍 Không tìm thấy ai' : '🙋 Chưa có ai đăng ký, hãy là người đầu tiên!'}</li>`;
}

$('#memberSearch').addEventListener('input', renderMembers);

/* ---------- 4. Trò chuyện ---------- */
const chat = { pending: [], timer: null, stick: false };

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
  box.innerHTML = html || '<li class="chat-empty">🦗 Im ắng quá… mở hàng đi nè!</li>';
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
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = `<img decoding="async" src="${esc(src.replace(/sz=w\d+/, 'sz=w2000'))}" alt="" referrerpolicy="no-referrer">`;
  box.addEventListener('click', () => box.remove());
  document.body.appendChild(box);
}

document.addEventListener('click', e => {
  const t = e.target;
  const tab = t.closest('[data-tab]');
  if (tab) return showTab(tab.dataset.tab);
  const go = t.closest('[data-go]');
  if (go) return showTab(go.dataset.go);
  const sub = t.closest('[data-subtab]');
  if (sub) return showSubtab(sub.dataset.subtab);
  const zoom = t.closest('[data-zoom]');
  if (zoom) return openLightbox(zoom.dataset.zoom);
  const more = t.closest('[data-more]');
  if (more) {
    const p = more.previousElementSibling;
    const open = p.classList.toggle('clamp');
    more.textContent = open ? 'Xem thêm' : 'Thu gọn';
    return;
  }
  const cp = t.closest('[data-copy]');
  if (cp) return copyText(cp.dataset.copy);
  const rf = t.closest('[data-refresh]');
  if (rf) refresh(rf.dataset.refresh, rf);
});

$('#retryBtn').addEventListener('click', load);
load();
