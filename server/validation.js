import { collections, infoFields } from '../admin/schema.js';

export function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export const norm = value => String(value || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');

export function isoDate(value) {
  const input = String(value || '').trim();
  if (!input) return '';
  const match = input.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const result = match ? `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}` : input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result) || !Number.isFinite(Date.parse(result)) || new Date(result).toISOString().slice(0, 10) !== result) fail('Ngày không hợp lệ: ' + input);
  return result;
}

export function imageUrl(value) {
  if (!value) return '';
  if (/^\/uploads\/[a-z0-9][a-z0-9-]{2,63}\/[a-f0-9-]+\.webp$/.test(value)) return value;
  let url;
  try { url = new URL(value); } catch { fail('Ảnh phải là link http(s) hoặc ảnh đã tải lên'); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) fail('Link ảnh không hợp lệ');
  if (['drive.google.com', 'docs.google.com'].includes(url.hostname)) {
    const id = url.searchParams.get('id') || url.pathname.match(/\/d\/([\w-]+)/)?.[1];
    if (!id || !/^[\w-]+$/.test(id)) fail('Hãy dùng link tới một file ảnh Drive, không dùng link thư mục');
    return `https://drive.google.com/thumbnail?id=${id}&sz=w1200`;
  }
  return url.href;
}

export function validate(fields, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Dữ liệu phải là một đối tượng');
  const output = {};
  for (const [key, field] of Object.entries(fields)) {
    const value = input[key];
    if (field.type === 'checkbox') {
      if (value != null && typeof value !== 'boolean') fail(field.label + ' phải là true/false');
      output[key] = value === true;
    } else if (field.type === 'number') {
      const num = value === '' || value == null ? field.default ?? 0 : Number(value);
      if (typeof value === 'boolean' || (value != null && typeof value === 'object') || !Number.isSafeInteger(num) || num < 0 || num > field.max) fail(field.label + ' phải là số nguyên từ 0 đến ' + field.max);
      output[key] = num;
    } else if (field.type === 'decimal') {
      const num = value === '' || value == null ? field.default : Number(value);
      if (!['number', 'string', 'undefined'].includes(typeof value) && value !== null || !Number.isFinite(num) || num < 0 || num > field.max) fail(field.label + ' phải là số từ 0 đến ' + field.max);
      output[key] = num;
    } else {
      if (value != null && typeof value !== 'string') fail(field.label + ' phải là chuỗi');
      const str = (value || '').trim();
      if (field.required && !str) fail('Vui lòng nhập ' + field.label.toLowerCase());
      if (str.length > (field.max || 500)) fail(field.label + ' quá dài');
      output[key] = field.type === 'date' ? isoDate(str) : field.type === 'image' ? imageUrl(str) : str;
    }
  }
  return output;
}

export function validateRecord(kind, data) {
  if (!Object.hasOwn(collections, kind)) fail('Mục không tồn tại', 404);
  const record = validate(collections[kind].fields, data);
  if (kind === 'members') {
    if (!record.family) record.adults = record.children = 0;
    if (record.family && !record.adults && !record.children) fail('Vui lòng nhập số người nhà đi cùng');
  }
  if (kind === 'receipts') {
    if (!record.amount) fail('Số tiền thu phải lớn hơn 0');
    if (!record.date) record.date = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  }
  if ((kind === 'members' || kind === 'comments') && !record.time) record.time = new Date().toISOString();
  return record;
}

export function validateInfo(data) {
  const info = validate(infoFields, data);
  if (info.ngay_di && info.ngay_ve && info.ngay_ve < info.ngay_di) fail('Ngày về phải từ ngày đi trở đi');
  return info;
}

export const closed = info => !!info.han_dang_ky && Date.now() > Date.parse(info.han_dang_ky + 'T23:59:59.999+07:00');
