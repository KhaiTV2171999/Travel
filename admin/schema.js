// Dùng chung cho form admin và kiểm tra dữ liệu trên server.
const text = (label, required = false, max = 500) => ({ label, type: 'text', required, max });
const image = label => ({ label, type: 'image', max: 2048 });
const number = (label, max = 1e12) => ({ label, type: 'number', max });
const cash = label => ({ ...number(label), money: true }); // nhập có dấu chấm ngăn cách hàng nghìn
// Số có phần lẻ (VD số lượng 0,5); default được điền sẵn trong form.
const decimal = (label, fallback, max = 1e6) => ({ label, type: 'decimal', default: fallback, max });
const date = label => ({ label, type: 'date' });
const long = label => ({ label, type: 'textarea', max: 10000 });

export const tripFields = {
  groupName: text('Tên nhóm', true, 100), name: text('Tên chuyến đi', true, 200),
  slug: text('Mã chuyến đi (3–64 chữ thường, số, dấu gạch ngang)', true, 64),
  active: { label: 'Mở link cho nhóm truy cập', type: 'checkbox' },
};

export const infoFields = {
  ten_chuyen_di: { ...text('Tên chuyến đi', true, 200), section: 'Thông tin chung' },
  dia_diem: text('Địa điểm'),
  ngay_di: date('Ngày đi'), ngay_ve: date('Ngày về'),
  gioi_thieu: long('Giới thiệu'), anh_bia: image('Ảnh bìa'),
  gio_tap_trung: { ...text('Giờ tập trung'), section: 'Tập trung & đăng ký' }, diem_tap_trung: text('Điểm tập trung'),
  han_dang_ky: date('Hạn đăng ký'), lien_he: text('Liên hệ'),
  tam_thu: { ...cash('Tạm thu / người lớn (đ)'), section: 'Thu tiền' }, thuc_te: cash('Thực tế / người lớn (đ) – điền sau chuyến đi'),
  ngan_hang: text('Ngân hàng'), so_tai_khoan: text('Số tài khoản'), chu_tai_khoan: text('Chủ tài khoản'),
  anh_qr: image('Ảnh QR chuyển khoản'),
};

export const collections = {
  members: { label: 'Thành viên', fields: {
    name: text('Tên', true, 100), family: { label: 'Có người nhà', type: 'checkbox', hidden: true },
    adults: number('Người lớn đi cùng', 20), children: number('Trẻ em đi cùng', 20),
    note: text('Ghi chú'), payNote: { ...text('Ghi chú thu tiền'), hidden: true }, room: text('Xếp phòng'), team: { ...text('Nhóm dự trù', false, 100), short: 'Nhóm', suggest: 'estimateGroups' }, paid: cash('Đã nhận (đ)'),
    claimed: cash('Thành viên tự báo nộp (đ)'), time: { ...text('Thời gian đăng ký'), hidden: true },
  } },
  // Bảng thu: hàng là thành viên, mỗi mục thu (collects) là một cột; mỗi ô là một khoản thu (receipts).
  // Khoản thu gắn với thành viên và mục thu theo tên; đổi tên/xóa thì server tự đồng bộ.
  collects: { label: 'Mục thu', optional: true, fields: { name: text('Tên mục thu', true, 100) } },
  receipts: { label: 'Khoản thu', optional: true, fields: {
    member: text('Thành viên', true, 100), item: text('Mục thu', true, 100), amount: cash('Số tiền (đ)'),
  } },
  schedule: { label: 'Lịch trình', fields: {
    day: text('Ngày (VD: Ngày 1 (16/10))', true), time: text('Giờ'),
    activity: text('Hoạt động', true), place: text('Địa điểm'), note: text('Ghi chú'), image: image('Ảnh'),
  } },
  guide: { label: 'Điểm đến', fields: { title: text('Tiêu đề', true), content: long('Nội dung'), image: image('Ảnh') } },
  food: { label: 'Ăn uống', fields: { title: text('Tên', true), content: long('Mô tả'), address: text('Địa chỉ'), image: image('Ảnh') } },
  hotel: { label: 'Khách sạn', fields: { title: text('Tên', true), content: long('Mô tả'), address: text('Địa chỉ'), phone: text('Điện thoại'), image: image('Ảnh') } },
  gallery: { label: 'Album ảnh', fields: { name: text('Tên ảnh', true), url: { ...image('Ảnh'), required: true } } },
  budget: { label: 'Khái toán', fields: { item: text('Hạng mục', true), amount: cash('Số tiền (đ)'), note: text('Ghi chú') } },
  expenses: { label: 'Chi tiêu', fields: {
    date: date('Ngày'), item: text('Nội dung', true), group: text('Nhóm'), amount: cash('Số tiền (đ)'),
    payer: text('Người chi'), note: text('Ghi chú'), image: image('Hóa đơn'),
  } },
  // optional: file sao lưu cũ không có mục này vẫn nhập được.
  estimates: { label: 'Dự trù chi phí', optional: true, fields: {
    item: text('Hạng mục', true), group: { ...text('Chỉ tính cho nhóm (để trống = cả đoàn)', false, 100), short: 'Nhóm', suggest: 'estimateGroups' },
    option: { ...text('Phương án tự chọn (VD: PA1: Vui chơi)', false, 100), short: 'Phương án' }, unit: text('Đơn vị tính', false, 50),
    price: number('Đơn giá (đ)'), qty: { ...decimal('Số lượng', 1), short: 'SL' }, split: { ...number('Chia cho mấy người (0 = chia đều cả đoàn / cả nhóm)', 1000), short: 'Chia', default: 1 },
    note: text('Ghi chú'),
  } },
  estimateGroups: { label: 'Nhóm dự trù', optional: true, fields: {
    name: text('Tên nhóm', true, 100), people: { ...number('Số người (0 = tự đếm từ thành viên)', 1000), short: 'Nhập tay' },
    children: { ...number('Trong đó trẻ em (khi nhập tay)', 1000), short: 'Trẻ em' }, discount: { ...number('Giảm cho mỗi trẻ em (đ)'), short: 'Giảm / trẻ em' },
  } },
  comments: { label: 'Bình luận', fields: { name: text('Tên', true, 100), content: { ...long('Nội dung'), required: true, max: 1000 }, time: text('Thời gian') } },
};
