// Bảng nhập "Dự trù chi phí": gõ thẳng vào ô như Excel, rời ô là tự lưu.
import '/estimate.js';

const norm = value => String(value || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');
const num = value => new Intl.NumberFormat('vi-VN').format(Math.round(value || 0));
const dash = value => Math.round(value) ? num(value) : '–';
const title = { estimates: 'item', estimateGroups: 'name', members: 'name' };
// Thứ tự cột khi dán từ Excel, giống sheet gốc; null là cột "Thành tiền" do máy tính.
const pasteColumns = ['item', 'unit', 'price', 'qty', 'split', null, 'note', 'option'];
const numeric = ['price', 'qty', 'split', 'people', 'children', 'discount'];

export function parseCell(field, input) {
  const text = String(input).trim();
  if (!numeric.includes(field)) return text.replace(/\s*\n\s*/g, ' ');
  if (!text || text === '-' || text === '–') return 0;
  if (field === 'qty') return /^\d+([.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : NaN;
  const digits = text.replace(/[.,]\d{1,2}$/, '').replace(/[\s.,₫đ]/gi, '');
  return /^\d+$/.test(digits) ? Number(digits) : NaN;
}

export function createSheet({ state, api, esc, toast, showError }) {
  let uid = 0, queue = Promise.resolve(), pending = 0, failed = false, redrawing = false, pressed = false, wanted = false;
  const active = () => state.page === 'estimates' && !!state.data;
  const list = kind => { state.data[kind].forEach(row => { row.uid ??= ++uid; }); return state.data[kind]; };
  const find = el => list(el.dataset.kind).find(row => row.uid === Number(el.dataset.uid));
  const unsaved = () => !!state.data && ['estimates', 'estimateGroups', 'members'].some(kind => state.data[kind].some(row => row.unsaved));

  function status() {
    const el = document.querySelector('#saveState');
    if (!el) return;
    el.textContent = pending ? 'Đang lưu…' : unsaved() ? (failed ? '⚠ Có dòng chưa lưu được' : '⚠ Dòng chưa có tên sẽ không được lưu') : '✓ Đã lưu';
    el.classList.toggle('warn', !pending && unsaved());
  }
  // Các lần lưu chạy lần lượt để lần sau không bị lần trước ghi đè.
  function enqueue(job) {
    pending++; status();
    queue = queue.then(job).then(() => { failed = false; document.querySelector('#pageError').hidden = true; }, error => { failed = true; showError(error); })
      .then(() => { pending--; status(); });
    return queue;
  }
  function save(kind, row) {
    row.unsaved = true; row.rev = (row.rev || 0) + 1;
    if (!row[title[kind]].trim()) { status(); return queue; }
    return enqueue(async () => {
      if (row.removed) return;
      const rev = row.rev;
      const saved = await api('/records/' + kind + (row.id ? '/' + row.id : ''), { method: row.id ? 'PUT' : 'POST', body: JSON.stringify(row) });
      row.id = saved.id;
      if (row.rev === rev) row.unsaved = false;
    });
  }
  function remove(kind, row) {
    row.removed = true;
    state.data[kind] = state.data[kind].filter(other => other !== row);
    enqueue(async () => {
      if (!row.id) return;
      try { await api('/records/' + kind + '/' + row.id, { method: 'DELETE' }); }
      catch (error) { row.removed = false; state.data[kind].push(row); if (active()) redraw(); throw error; }
    });
    redraw();
  }

  /* ---------- Vẽ bảng ---------- */
  const labels = { item: 'Hạng mục', unit: 'Đơn vị', price: 'Đơn giá', qty: 'SL', split: 'Chia cho', note: 'Ghi chú', option: 'Phương án', group: 'Tính cho', name: 'Tên nhóm', people: 'Số người', children: 'Trẻ em', discount: 'Giảm / trẻ em' };
  const max = { unit: 50, option: 100, name: 100, group: 100 };
  const show = (field, value) => field === 'qty' ? String(value).replace('.', ',') : ['split', 'people', 'children'].includes(field) ? (value || '') : numeric.includes(field) ? (value ? num(value) : '') : value;
  function cell(kind, row, field, { placeholder = '', className = '', disabled = false } = {}) {
    const attrs = `data-kind="${kind}" data-uid="${row.uid}" data-field="${field}" aria-label="${labels[field]}" placeholder="${esc(placeholder)}" ${disabled ? 'disabled' : ''}`;
    const value = esc(show(field, row[field] ?? ''));
    const input = numeric.includes(field) ? `<input ${attrs} value="${value}" inputmode="${field === 'qty' ? 'decimal' : 'numeric'}" autocomplete="off">`
      : `<textarea rows="1" ${attrs} maxlength="${max[field] || 500}">${value}</textarea>`;
    return `<td class="in ${numeric.includes(field) ? 'n' : ''} ${className}" data-label="${labels[field]}">${input}</td>`;
  }
  const removeCell = (kind, row) => `<td class="x"><button type="button" data-sheet-remove="${kind}" data-uid="${row.uid}" aria-label="Xóa ${esc(row[title[kind]] || 'dòng')}" title="Xóa dòng">✕</button></td>`;

  function html() {
    const items = list('estimates'), groups = list('estimateGroups');
    const { rows, plans, totals, unassigned, people, sum } = estimatePlan(items, groups.filter(g => g.name.trim()), state.data.members);
    const named = plans.filter(p => p.key);
    const kids = plans.reduce((s, p) => s + p.children, 0);

    const counts = `<h2>1. Số người</h2><div class="sheet-scroll"><table class="sheet sheet-counts">
      <thead><tr><th>Nhóm</th><th>Số người</th><th>Trẻ em</th><th>Giảm / trẻ em</th><th></th></tr></thead>
      <tbody>${groups.map(g => {
        const plan = named.find(p => p.uid === g.uid);
        return `<tr>${cell('estimateGroups', g, 'name', { placeholder: 'VD: Về sớm', className: 'item' })}
          ${cell('estimateGroups', g, 'people', { placeholder: plan?.auto ? plan.people + ' (tự đếm)' : 'tự đếm' })}
          ${cell('estimateGroups', g, 'children', { placeholder: plan?.auto ? String(plan.children) : '0', disabled: !g.people })}
          ${cell('estimateGroups', g, 'discount', { placeholder: '0' })}${removeCell('estimateGroups', g)}</tr>`;
      }).join('')}
      <tr class="sub"><th class="item">Tổng cộng</th><td class="n" data-label="Số người">${people || state.data.members.reduce((s, m) => s + 1 + m.adults + m.children, 0)}</td><td class="n" data-label="Trẻ em">${kids || '–'}</td><td></td><td></td></tr>
      <tr class="add"><td colspan="5"><button type="button" data-sheet-group>+ Thêm nhóm</button></td></tr></tbody></table></div>
      <p class="sheet-hint">Chỉ tạo nhóm khi chi phí khác nhau (VD: Về sớm / Về muộn). Bỏ trống “Số người” thì tự đếm theo nhóm đã gán ở Thành viên.</p>`;

    const sections = [{ key: '', name: '', label: 'Chi phí chung (cả đoàn)' }, ...named.map(p => ({ ...p, label: 'Phát sinh riêng nhóm ' + p.name }))];
    let index = 0;
    const line = x => `<tr class="${x.unsaved && !x.item.trim() ? 'missing' : ''}">
      <td class="c idx">${++index}</td>
      ${cell('estimates', x, 'item', { placeholder: 'Tên khoản chi', className: 'item' })}${cell('estimates', x, 'unit')}
      ${cell('estimates', x, 'price', { placeholder: '0' })}${cell('estimates', x, 'qty')}${cell('estimates', x, 'split', { placeholder: 'đều ' + x.divide })}
      <td class="n sum" data-label="Thành tiền / người">${dash(x.per)}</td>
      ${cell('estimates', x, 'note')}${cell('estimates', x, 'option')}
      ${named.length ? `<td class="in" data-label="Tính cho"><select data-kind="estimates" data-uid="${x.uid}" data-field="group" aria-label="Tính cho"><option value="">Cả đoàn</option>${named.map(p => `<option ${p.key === x.groupKey ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></td>` : ''}
      ${removeCell('estimates', x)}</tr>`;
    const width = named.length ? 11 : 10;
    const detail = `<h2>2. Các khoản chi</h2><div class="sheet-scroll"><table class="sheet sheet-detail">
      <thead><tr><th>STT</th><th class="item">Hạng mục</th><th>Đơn vị</th><th>Đơn giá</th><th>SL</th><th>Chia cho (người)</th><th>Thành tiền / người</th><th>Ghi chú</th><th>Phương án</th>${named.length ? '<th>Tính cho</th>' : ''}<th></th></tr></thead>
      ${sections.map((s, i) => {
        const mine = rows.filter(x => x.groupKey === s.key), fixed = mine.filter(x => !x.option), letter = String.fromCharCode(65 + i);
        return `<tbody><tr class="sec"><th colspan="${width}">${letter}. ${esc(s.label)}</th></tr>${fixed.map(line).join('')}
          ${fixed.length ? `<tr class="sub"><td class="idx"></td><th class="item" colspan="5">Cộng ${letter} / người</th><td class="n sum" data-label="Thành tiền / người">${num(sum(fixed))}</td><td colspan="${width - 7}" class="idx"></td></tr>` : ''}
          ${mine.filter(x => x.option).map(line).join('')}
          <tr class="add"><td colspan="${width}"><button type="button" data-sheet-add="${esc(s.name)}">+ Thêm khoản</button></td></tr></tbody>`;
      }).join('')}</table></div>
      <p class="sheet-hint">Thành tiền / người = đơn giá × SL ÷ chia cho; bỏ trống “Chia cho” = chia đều cả nhóm. “Phương án” chỉ điền cho khoản tự chọn (VD: PA1: Vui chơi). Dán được nhiều ô từ Excel.</p>`;

    const summary = `<h2>3. Tổng hợp <small>(tự tính)</small></h2><div class="sheet-scroll"><table class="sheet sheet-summary">
      <thead><tr><th class="item">Nhóm</th><th>Số người</th><th>Chi phí / người lớn</th><th>Giảm trẻ em</th><th>Tổng (đ)</th></tr></thead><tbody>
      ${plans.map(p => p.choices.map(c => `<tr><th class="item">${p.name ? 'Nhóm ' + esc(p.name) : 'Cả đoàn'}${c.name ? ' – ' + esc(c.name) : ''}</th><td class="n" data-label="Số người">${p.people || '–'}</td><td class="n sum" data-label="Chi phí / người lớn">${num(c.per)}</td><td class="n" data-label="Giảm trẻ em">${dash(-p.children * (p.discount || 0))}</td><td class="n sum" data-label="Tổng">${dash(c.total)}</td></tr>`).join('')).join('')}
      ${people ? totals.map(t => `<tr class="grand"><th class="item">TỔNG ĐOÀN${t.name ? ' – ' + esc(t.name) : ''}</th><td class="n" data-label="Số người">${people}</td><td class="blank"></td><td class="blank"></td><td class="n sum" data-label="Tổng">${num(t.total)}</td></tr>`).join('') : ''}
      </tbody></table></div>
      ${unassigned.length ? `<p class="sheet-hint">Chưa xếp nhóm nên chưa tính: ${unassigned.map(esc).join(', ')}. <button type="button" data-go="members">Xếp nhóm →</button></p>` : ''}`;
    return counts + detail + summary;
  }

  // Vẽ lại nhưng giữ ô đang gõ và vị trí cuộn ngang.
  function redraw(focus) {
    if (!active()) return;
    wanted = false;
    const content = document.querySelector('#pageContent'), el = document.activeElement;
    const keep = focus || (el?.dataset?.field && el.closest('.sheet') ? { ...el.dataset, value: el.value, start: el.selectionStart, end: el.selectionEnd, typed: el.value !== el.defaultValue && el.tagName !== 'SELECT' } : null);
    const scrolls = [...content.querySelectorAll('.sheet-scroll')].map(x => x.scrollLeft);
    redrawing = true;
    content.innerHTML = html();
    redrawing = false;
    content.querySelectorAll('.sheet-scroll').forEach((x, i) => { x.scrollLeft = scrolls[i] || 0; });
    status();
    if (!keep) return;
    const next = content.querySelector(`[data-field="${keep.field}"][data-kind="${keep.kind}"][data-uid="${keep.uid}"]`);
    if (!next) return;
    next.focus({ preventScroll: !focus });
    if (keep.typed) next.value = keep.value;
    if (focus || (keep.start === 0 && keep.end === keep.value?.length)) next.select?.();
    else if (keep.start != null && next.setSelectionRange) next.setSelectionRange(keep.start, keep.end);
  }
  // Đợi nhả chuột rồi mới vẽ lại, nếu không nút đang bấm sẽ biến mất giữa chừng.
  function redrawSoon() { wanted = true; setTimeout(() => { if (wanted && !pressed) redraw(); }, 0); }

  /* ---------- Sửa dữ liệu ---------- */
  function add(group, values = {}) {
    const row = { item: '', group, option: '', unit: '', price: 0, qty: 1, split: 1, note: '', ...values, uid: ++uid };
    state.data.estimates.push(row);
    return row;
  }
  function set(kind, row, field, input) {
    const value = parseCell(field, input);
    if (Number.isNaN(value)) { toast(`“${input}” không phải là số hợp lệ`); return; }
    if (value === (row[field] ?? '')) return;
    if (kind === 'estimateGroups' && field === 'name') {
      const old = norm(row.name), next = norm(value);
      if (next && state.data.estimateGroups.some(g => g !== row && norm(g.name) === next)) { toast('Tên nhóm này đã có'); return; }
      if (!next && old) { toast('Tên nhóm không được để trống'); return; }
      row.name = value;
      if (old) { // đổi tên nhóm thì các khoản chi và thành viên của nhóm đổi theo
        state.data.estimates.filter(x => norm(x.group) === old).forEach(x => { x.group = value; save('estimates', x); });
        state.data.members.filter(m => norm(m.team) === old).forEach(m => { m.team = value; save('members', m); });
      }
    } else row[field] = value;
    save(kind, row);
  }

  // focusout bổ sung cho change: ô được vẽ lại giữa lúc gõ thì trình duyệt không phát change.
  for (const type of ['change', 'focusout']) document.addEventListener(type, event => {
    const el = event.target;
    if (redrawing || !active() || !el.dataset?.field || !el.closest('.sheet')) return;
    if (type === 'focusout' && (el.tagName === 'SELECT' || el.value === el.defaultValue)) return;
    const row = find(el);
    if (row) set(el.dataset.kind, row, el.dataset.field, el.value);
    redrawSoon();
  });
  document.addEventListener('pointerdown', () => { pressed = true; });
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => { pressed = false; if (wanted) setTimeout(() => { if (wanted) redraw(); }, 30); });
  document.addEventListener('focusin', event => { if (!redrawing && active() && event.target.matches?.('.sheet input')) event.target.select(); });
  document.addEventListener('keydown', event => {
    const el = event.target;
    if (event.key !== 'Enter' || event.isComposing || !active() || !el.dataset?.field || !el.closest('.sheet')) return;
    event.preventDefault();
    const body = el.closest('tbody');
    const column = [...body.querySelectorAll(`[data-field="${el.dataset.field}"]:not(:disabled)`)];
    const next = column[column.indexOf(el) + (event.shiftKey ? -1 : 1)];
    if (next) { next.focus(); next.select?.(); return; }
    if (event.shiftKey) return;
    const row = find(el), button = body.querySelector('.add button');
    el.blur(); // ghi nhận ô vừa gõ trước khi thêm dòng
    if (row?.[title[el.dataset.kind]].trim()) button.click(); else redrawSoon();
  });
  document.addEventListener('paste', event => {
    const el = event.target, text = event.clipboardData?.getData('text/plain').replace(/\r/g, '').replace(/\n$/, '') || '';
    if (!active() || el.dataset?.kind !== 'estimates' || !/[\t\n]/.test(text)) return;
    const first = pasteColumns.indexOf(el.dataset.field);
    if (first < 0) return;
    // Nhiều dòng không có tab mà dán vào ô chữ thì vẫn hiểu là mỗi dòng Excel một khoản.
    event.preventDefault();
    const from = find(el), keys = [...el.closest('tbody').querySelectorAll('[data-field=item]')].map(x => Number(x.dataset.uid));
    const targets = keys.slice(keys.indexOf(from.uid)).map(key => list('estimates').find(row => row.uid === key));
    const lines = text.split('\n').filter(value => value.trim());
    for (const [i, value] of lines.entries()) {
      const row = targets[i] || add(from.group, { option: '' });
      value.split('\t').forEach((part, j) => {
        const field = pasteColumns[first + j];
        if (!field) return;
        const parsed = parseCell(field, part);
        if (!Number.isNaN(parsed)) row[field] = field === 'qty' && !part.trim() ? 1 : parsed;
      });
      save('estimates', row);
    }
    el.value = el.defaultValue;
    redraw(); toast(`Đã dán ${lines.length} dòng`);
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || !active()) return;
    if (button.dataset.sheetAdd !== undefined) {
      const row = add(button.dataset.sheetAdd);
      redraw({ kind: 'estimates', uid: row.uid, field: 'item' });
    } else if (button.hasAttribute('data-sheet-group')) {
      const row = { name: '', people: 0, children: 0, discount: 0, uid: ++uid };
      state.data.estimateGroups.push(row);
      redraw({ kind: 'estimateGroups', uid: row.uid, field: 'name' });
    } else if (button.dataset.sheetRemove) {
      const kind = button.dataset.sheetRemove, row = list(kind).find(x => x.uid === Number(button.dataset.uid));
      if (!row) return;
      const used = kind === 'estimateGroups' && row.name ? state.data.estimates.filter(x => norm(x.group) === norm(row.name)).length : 0;
      if (used) return toast(`Nhóm “${row.name}” còn ${used} khoản chi. Hãy xóa hoặc chuyển các khoản đó trước.`);
      if ((row.id || row.unsaved) && !confirm(`Xóa “${row[title[kind]] || 'dòng này'}”?`)) return;
      remove(kind, row);
    }
  });

  return {
    save, unsaved,
    settle: () => queue, // đợi các lần lưu đang chạy
    busy: () => pending > 0,
    render() {
      for (const kind of ['estimates', 'estimateGroups']) state.data[kind] = state.data[kind].filter(row => row.id); // bỏ dòng trống còn sót
      document.querySelector('#pageActions').innerHTML = '<span id="saveState" class="save-state" role="status"></span>';
      redraw();
    },
  };
}
