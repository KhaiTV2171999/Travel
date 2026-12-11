import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../estimate.js';
import { validateRecord } from '../server/validation.js';
import { prepareImport } from '../server/data.js';
import { collections } from '../admin/schema.js';

const item = (name, price, extra = {}) => validateRecord('estimates', { item: name, price, ...extra });
const member = (name, team, extra = {}) => ({ name, team, adults: 0, children: 0, ...extra });

// Số liệu theo sheet "Dự trù chi phí" Đà Nẵng - Hội An.
const items = [
  item('Vé máy bay', 970000, { qty: 2 }), item('Khách sạn', 3700000, { split: 2 }),
  item('Ăn tối', 250000, { qty: 2 }), item('Ăn trưa', 150000), item('Bà Nà', 1300000),
  item('Taxi Linh Ứng', 517500, { split: 0 }), item('Taxi Hội An', 1650000, { split: 0 }),
  item('Trả phòng muộn', 1200000, { split: 2, group: 'Về muộn' }), item('Ăn 18/4', 400000, { group: 'Về muộn' }),
  item('Vui chơi', 300000, { group: 'Về muộn', option: 'PA1' }), item('Cù Lao Chàm', 1000000, { group: 'Về muộn', option: 'PA2' }),
];
const groups = [{ name: 'Về sớm', people: 0, children: 0, discount: 100000 }, { name: 'Về muộn', people: 0, children: 0, discount: 100000 }];
const members = [
  member('A', 'Về sớm', { children: 2 }), member('B', 'về  sớm', { adults: 1 }),
  member('C', 'Về muộn', { adults: 6 }),
];

test('estimate matches the spreadsheet, counting groups from members', () => {
  const result = globalThis.estimatePlan(items, groups, members);
  const [early, late] = result.plans;
  assert.deepEqual([early.people, early.children, late.people, late.children], [5, 2, 7, 0]);
  assert.deepEqual(early.choices.map(c => [c.per, c.total]), [[5920625, 29403125]]);
  assert.deepEqual(late.choices.map(c => [c.per, c.total]), [[7220625, 50544375], [7920625, 55444375]]);
  assert.deepEqual(result.totals, [{ name: 'PA1', total: 79947500 }, { name: 'PA2', total: 84847500 }]);
  assert.deepEqual(result.unassigned, []);
});

test('manual group size wins, and members without a group are reported', () => {
  const result = globalThis.estimatePlan(items, [{ ...groups[0], people: 5, children: 2 }, groups[1]], [...members, member('D', '')]);
  assert.equal(result.plans[0].people, 5);
  assert.deepEqual(result.unassigned, ['D']);
  const empty = globalThis.estimatePlan([item('Xe', 1000, { split: 0 })]);
  assert.equal(empty.rows[0].per, 1000);
});

test('estimate quantity accepts fractions, and old backups still import', () => {
  assert.equal(item('Phòng', 100, { qty: '0.5' }).qty, 0.5);
  assert.equal(item('Phòng', 100).qty, 1);
  assert.throws(() => item('Phòng', 100, { qty: -1 }));
  assert.throws(() => item('Phòng', 100, { qty: true }));
  const old = Object.fromEntries(Object.entries(collections).filter(([, def]) => !def.optional).map(([kind]) => [kind, []]));
  const imported = prepareImport({ info: { ten_chuyen_di: 'Cũ' }, ...old });
  assert.deepEqual([imported.estimates, imported.estimateGroups], [[], []]);
});
