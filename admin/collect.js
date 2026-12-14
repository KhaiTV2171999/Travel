// Tab "Thu tiền": hàng là danh sách thành viên, mỗi mục thu là một cột, gõ số tiền vào ô là tự lưu.
// Server giữ "Đã nộp" của thành viên khớp với tổng các ô trong hàng.
const digits = value => Number(String(value).replace(/\D/g, '') || 0);

export function createCollect({ state, api, esc, toast, showError, number, money, reload }) {
  let queue = Promise.resolve();
  const active = () => state.page === 'collect' && !!state.data;
  const cols = () => state.data.collects;
  const cells = () => state.data.receipts;
  const find = (member, col) => cells().find(cell => cell.member === member.name && cell.item === col.name);
  const memberById = id => state.data.members.find(member => member.id === Number(id));
  const colById = id => cols().find(col => col.id === Number(id));
  const run = job => { queue = queue.then(job).catch(async error => { showError(error); try { await reload(); if (active()) render(); } catch { /* giữ lỗi đầu tiên */ } }); return queue; };

  function totals() {
    const sum = list => list.reduce((s, cell) => s + cell.amount, 0);
    state.data.members.forEach(member => { const el = document.querySelector(`[data-total-member="${member.id}"]`); if (el) el.textContent = money(member.paid); });
    cols().forEach(col => { const el = document.querySelector(`[data-total-col="${col.id}"]`); if (el) el.textContent = money(sum(cells().filter(cell => cell.item === col.name))); });
    const all = document.querySelector('[data-total-all]'); if (all) all.textContent = money(state.data.members.reduce((s, member) => s + member.paid, 0));
  }

  function render() {
    $('#pageActions').innerHTML = '';
    const { members } = state.data;
    const head = cols().map(col => `<th class="col"><input data-col="${col.id}" value="${esc(col.name)}" maxlength="100" aria-label="Tên mục thu"><button type="button" class="x" data-col-del="${col.id}" aria-label="Xóa cột ${esc(col.name)}" title="Xóa cột">✕</button></th>`).join('');
    const body = members.map(member => `<tr><th scope="row">${esc(member.name)}<small>${1 + member.adults + member.children} người</small></th>${cols().map(col => {
      const cell = find(member, col);
      return `<td class="in n"><input data-cell data-money data-member="${member.id}" data-col-id="${col.id}" inputmode="numeric" autocomplete="off" placeholder="0" aria-label="${esc(col.name)} – ${esc(member.name)}" value="${cell ? number(cell.amount) : ''}"></td>`;
    }).join('')}<td class="n total" data-total-member="${member.id}">${esc(money(member.paid))}</td><td class="in"><input data-inline="payNote" data-id="${member.id}" value="${esc(member.payNote || '')}" maxlength="500" aria-label="Ghi chú của ${esc(member.name)}"></td></tr>`).join('');
    const foot = `<tr><th scope="row">Tổng cộng</th>${cols().map(col => `<td class="n" data-total-col="${col.id}"></td>`).join('')}<td class="n" data-total-all></td><td></td></tr>`;
    $('#pageContent').innerHTML = `<form id="collectAdd" class="collect-add"><input id="collectNew" placeholder="Tên mục thu mới (VD: Tiền cọc, Đợt 1)" maxlength="100" aria-label="Tên mục thu mới" required><button class="primary" type="submit">+ Thêm cột</button></form>
      ${members.length ? `<div class="sheet-scroll"><table class="sheet collect"><thead><tr><th>Thành viên</th>${head}<th>Đã nộp</th><th>Ghi chú</th></tr></thead><tbody>${body}</tbody><tfoot>${foot}</tfoot></table></div>`
        : '<div class="empty">Chưa có thành viên nào đăng ký.</div>'}
      ${members.length && !cols().length ? '<p class="muted">Thêm mục thu đầu tiên để bắt đầu nhập tiền cho từng thành viên.</p>' : ''}`;
    totals();
  }

  async function saveCell(member, col, amount) {
    const cell = find(member, col);
    if (!amount && !cell) return;
    if (!amount) {
      await api('/records/receipts/' + cell.id, { method: 'DELETE' });
      state.data.receipts = cells().filter(other => other !== cell); member.paid = Math.max(0, member.paid - cell.amount);
    } else if (cell) {
      await api('/records/receipts/' + cell.id, { method: 'PUT', body: JSON.stringify({ member: member.name, item: col.name, amount }) });
      member.paid = Math.max(0, member.paid + amount - cell.amount); cell.amount = amount;
    } else {
      cells().push(await api('/records/receipts', { method: 'POST', body: JSON.stringify({ member: member.name, item: col.name, amount }) }));
      member.paid += amount;
    }
    if (active()) totals();
  }

  // Thành viên tự báo nộp được người tổ chức xác nhận → ghi vào một cột riêng để tổng vẫn khớp.
  async function confirm(member) {
    const name = 'Tự báo đã xác nhận';
    let col = cols().find(c => c.name === name);
    if (!col) { col = await api('/records/collects', { method: 'POST', body: JSON.stringify({ name }) }); cols().push(col); }
    const cell = find(member, col), add = member.claimed - member.paid;
    const body = JSON.stringify({ member: member.name, item: name, amount: (cell?.amount || 0) + add });
    await api('/records/receipts' + (cell ? '/' + cell.id : ''), { method: cell ? 'PUT' : 'POST', body });
    await reload();
  }

  document.addEventListener('submit', event => {
    if (event.target.id !== 'collectAdd') return;
    event.preventDefault();
    const input = event.target.elements.collectNew, name = input.value.trim();
    if (!name) return;
    run(async () => { cols().push(await api('/records/collects', { method: 'POST', body: JSON.stringify({ name }) })); if (active()) { render(); document.querySelector('#collectNew')?.focus(); } });
  });
  document.addEventListener('change', event => {
    const input = event.target;
    if (!active()) return;
    if (input.hasAttribute('data-cell')) {
      const member = memberById(input.dataset.member), col = colById(input.dataset.colId), amount = digits(input.value);
      input.value = amount ? number(amount) : '';
      run(() => saveCell(member, col, amount));
    } else if (input.dataset.col) {
      const col = colById(input.dataset.col), name = input.value.trim();
      if (!name || name === col.name) { input.value = col.name; return; }
      run(async () => {
        const old = col.name;
        await api('/records/collects/' + col.id, { method: 'PUT', body: JSON.stringify({ name }) });
        col.name = name; cells().forEach(cell => { if (cell.item === old) cell.item = name; });
        toast('Đã đổi tên cột');
      });
    }
  });
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-col-del]');
    if (!button || !active()) return;
    const col = colById(button.dataset.colDel);
    if (!confirm(`Xóa cột "${col.name}"? Các khoản thu trong cột này sẽ bị xóa và trừ khỏi "Đã nộp" của từng người.`)) return;
    run(async () => {
      await api('/records/collects/' + col.id, { method: 'DELETE' });
      await reload(); if (active()) render(); toast('Đã xóa cột');
    });
  });

  return { render, confirm };
}
const $ = selector => document.querySelector(selector);
