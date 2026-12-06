import { connectStore } from './store.js';
import { passwordHash } from './security.js';

const store = await connectStore();
try {
  const username = process.env.ADMIN_USERNAME || 'admin';
  if (username.length > 100) throw new Error('Tên đăng nhập tối đa 100 ký tự');
  const hash = await passwordHash(process.env.ADMIN_PASSWORD);
  await store.resetAdmin(username, hash);
  console.log('Đã đặt lại tài khoản admin và hủy các phiên đăng nhập cũ.');
} finally { await store.close(); }
