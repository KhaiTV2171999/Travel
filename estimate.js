// Tính dự trù chi phí, dùng chung cho trang chuyến đi và trang quản trị.
// Mỗi người = đơn giá × số lượng ÷ số người chia (chia 0 = chia đều cho tất cả người chịu khoản đó).
// Khoản không ghi nhóm áp dụng cho cả đoàn. Khoản có "phương án" là tự chọn: mỗi người chỉ cộng một phương án.
globalThis.estimatePlan = (items, declared = [], members = []) => {
  const key = s => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');
  const size = list => list.reduce((s, m) => s + 1 + m.adults + m.children, 0);
  const group = g => {
    const joined = members.filter(m => key(m.team) === g.key);
    const auto = !g.people; // không nhập số người thì đếm từ thành viên đã gán nhóm
    return {
      ...g, auto, members: joined.map(m => m.name),
      people: auto ? size(joined) : g.people,
      children: auto ? joined.reduce((s, m) => s + m.children, 0) : g.children,
    };
  };
  const groups = declared.map(g => group({ ...g, key: key(g.name) }));
  // Tên nhóm chỉ xuất hiện ở khoản chi vẫn được liệt kê, để không khoản nào bị bỏ sót
  items.forEach(x => {
    const k = key(x.group);
    if (k && !groups.some(g => g.key === k)) groups.push(group({ key: k, name: x.group, people: 0, children: 0, discount: 0 }));
  });
  const everyone = groups.every(g => g.auto) ? size(members) : groups.reduce((s, g) => s + g.people, 0);
  const rows = items.map(x => {
    const owner = groups.find(g => g.key === key(x.group));
    const divide = x.split || (owner ? owner.people : everyone) || 1;
    return { ...x, groupKey: key(x.group), divide, per: x.price * x.qty / divide };
  });
  const sum = list => list.reduce((s, x) => s + x.per, 0);
  const plans = (groups.length ? groups : [{ key: '', name: '', people: 0, children: 0, discount: 0, members: [] }]).map(g => {
    const mine = rows.filter(x => !x.groupKey || x.groupKey === g.key);
    const base = sum(mine.filter(x => !x.option));
    const names = [...new Set(mine.map(x => x.option).filter(Boolean))];
    const choices = (names.length ? names : ['']).map(name => {
      const per = base + sum(mine.filter(x => name && x.option === name));
      return { name, per, total: Math.max(0, per * g.people - g.children * g.discount) };
    });
    return { ...g, choices };
  });
  // Tổng cả đoàn theo từng phương án; nhóm không có lựa chọn thì giữ nguyên mức của nhóm
  const options = [...new Set(plans.flatMap(p => p.choices.map(c => c.name)).filter(Boolean))];
  const totals = (options.length ? options : ['']).map(name => {
    const picks = plans.map(p => p.choices.find(c => c.name === name) || (p.choices[0].name ? null : p.choices[0]));
    return picks.includes(null) ? null : { name, total: picks.reduce((s, c) => s + c.total, 0) };
  }).filter(Boolean);
  const unassigned = groups.some(g => g.auto) ? members.filter(m => !groups.some(g => g.key === key(m.team))).map(m => m.name) : [];
  return { rows, plans, totals, unassigned, people: plans.reduce((s, p) => s + p.people, 0), sum };
};
