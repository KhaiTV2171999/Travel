// Dùng chung cho form admin và kiểm tra dữ liệu trên server.
const text = (label, required = false, max = 500) => ({ label, type: 'text', required, max });
const image = label => ({ label, type: 'image', max: 2048 });
const number = (label, max = 1e12) => ({ label, type: 'number', max });
const date = label => ({ label, type: 'date' });
const long = label => ({ label, type: 'textarea', max: 10000 });

export const tripFields = {
  groupName: text('Tên nhóm', true, 100), name: text('Tên chuyến đi', true, 200),
  slug: text('Mã chuyến đi (3–64 chữ thường, số, dấu gạch ngang)', true, 64),
  active: { label: 'Mở link cho nhóm truy cập', type: 'checkbox' },
};

export const infoFields = {
  ten_chuyen_di: text('Tên chuyến đi', true, 200),
  dia_diem: text('Địa điểm'),
  ngay_di: date('Ngày đi'), ngay_ve: date('Ngày về'),
  gio_tap_trung: text('Giờ tập trung'), diem_tap_trung: text('Điểm tập trung'),
  han_dang_ky: date('Hạn đăng ký (hết ngày, giờ Việt Nam)'),
  lien_he: text('Liên hệ'), gioi_thieu: long('Giới thiệu'),
  anh_bia: image('Ảnh bìa'), anh_qr: image('Ảnh QR chuyển khoản'),
  tam_thu: number('Tạm thu / người lớn (đ)'), thuc_te: number('Thực tế / người lớn (đ)'),
  ngan_hang: text('Ngân hàng'), so_tai_khoan: text('Số tài khoản'), chu_tai_khoan: text('Chủ tài khoản'),
};

export const collections = {
  members: { label: 'Thành viên', fields: {
    name: text('Tên', true, 100), family: { label: 'Có người nhà', type: 'checkbox' },
    adults: number('Người lớn đi cùng (không tính người đăng ký)', 20), children: number('Trẻ em đi cùng', 20),
    note: text('Ghi chú'), room: text('Xếp phòng'), paid: number('Đã nhận / xác nhận (đ)'),
    claimed: number('Thành viên tự báo nộp (đ)'), time: text('Thời gian đăng ký'),
  } },
  schedule: { label: 'Lịch trình', fields: {
    day: text('Ngày (VD: Ngày 1 (16/10))', true), time: text('Giờ'),
    activity: text('Hoạt động', true), place: text('Địa điểm'), note: text('Ghi chú'), image: image('Ảnh'),
  } },
  guide: { label: 'Điểm đến', fields: { title: text('Tiêu đề', true), content: long('Nội dung'), image: image('Ảnh') } },
  food: { label: 'Ăn uống', fields: { title: text('Tên', true), content: long('Mô tả'), address: text('Địa chỉ'), image: image('Ảnh') } },
  hotel: { label: 'Khách sạn', fields: { title: text('Tên', true), content: long('Mô tả'), address: text('Địa chỉ'), phone: text('Điện thoại'), image: image('Ảnh') } },
  gallery: { label: 'Album ảnh', fields: { name: text('Tên ảnh', true), url: { ...image('Ảnh'), required: true } } },
  budget: { label: 'Khái toán', fields: { item: text('Hạng mục', true), amount: number('Số tiền (đ)'), note: text('Ghi chú') } },
  expenses: { label: 'Chi tiêu', fields: {
    date: date('Ngày'), item: text('Nội dung', true), group: text('Nhóm'), amount: number('Số tiền (đ)'),
    payer: text('Người chi'), note: text('Ghi chú'), image: image('Hóa đơn'),
  } },
  comments: { label: 'Bình luận', fields: { name: text('Tên', true, 100), content: { ...long('Nội dung'), required: true, max: 1000 }, time: text('Thời gian') } },
};
