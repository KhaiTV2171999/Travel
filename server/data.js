import { collections } from '../admin/schema.js';
import { closed, fail, validateInfo, validateRecord } from './validation.js';

export function publicData(data) {
  const displayDate = value => value ? value.split('-').reverse().join('/') : '';
  data.closed = closed(data.info);
  for (const key of ['ngay_di', 'ngay_ve', 'han_dang_ky']) data.info[key] = displayDate(data.info[key]);
  data.expenses.forEach(row => { row.date = displayDate(row.date); });
  data.comments = data.comments.slice(0, 200);
  return data;
}

export function prepareImport(input) {
  const data = input?.ok === true ? input.data : input;
  const rows = kind => data[kind] ?? (collections[kind].optional ? [] : null);
  if (!data || !data.info || Object.keys(collections).some(kind => !Array.isArray(rows(kind)))) fail('File phải chứa info và đầy đủ các danh sách của API data / bản sao lưu');
  if (Object.keys(collections).some(kind => rows(kind).length > 10000)) fail('Mỗi danh sách tối đa 10.000 bản ghi');
  const infoInput = { ...data.info };
  for (const key of ['tam_thu', 'thuc_te']) {
    const alias = Object.keys(infoInput).find(k => k === key || k.startsWith(key + '_'));
    if (alias) {
      const value = infoInput[alias];
      infoInput[key] = typeof value === 'string' ? Number(value.replace(/[^\d]/g, '')) : value;
    }
  }
  return { info: validateInfo(infoInput), ...Object.fromEntries(Object.keys(collections).map(kind => [kind, rows(kind).map(row => validateRecord(kind, row))])) };
}
