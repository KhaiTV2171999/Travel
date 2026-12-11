# Travel

App quản lý nhiều chuyến đi, mỗi nhóm có mã và link riêng. Giao diện chạy trên **Vercel**, backend Node.js trên **Render Free**, dữ liệu trong **Neon PostgreSQL**, ảnh trên **Cloudflare R2**. Đây là app mới, không có dữ liệu mẫu hoặc backup đi kèm.

```text
Trang người dùng / Admin trên Vercel
           ↓ proxy /api và /uploads
       Node.js trên Render
       ↙         ↘
 Neon PostgreSQL  R2
```

## Cấu hình

Yêu cầu Node.js 24.x. Cài thư viện bằng `npm ci`. Nếu chưa có `.env`, copy `.env.example` rồi điền:

| Biến | Giá trị |
|---|---|
| `DATABASE_URL` | Connection string Neon, ưu tiên Pooled connection |
| `ADMIN_USERNAME` | Tên đăng nhập admin, mặc định `admin` |
| `ADMIN_PASSWORD` | Mật khẩu khởi tạo, không được trống, tối đa 256 ký tự |
| `R2_ACCOUNT_ID` | Cloudflare Account ID |
| `R2_BUCKET_NAME` | Tên bucket R2 |
| `R2_ACCESS_KEY_ID` | Access Key ID của R2 |
| `R2_SECRET_ACCESS_KEY` | Secret Access Key của R2 |

Giữ khóa trong `.env` trên máy hoặc Environment của Render, không commit lên Git. Chạy `npm start` rồi mở <http://127.0.0.1:3000> hoặc <http://127.0.0.1:3000/admin>. `npm run dev` tự khởi động lại khi mã thay đổi.

App tạo bảng PostgreSQL và tài khoản admin khi kết nối lần đầu tới DB trống; không tự tạo chuyến mẫu. Mật khẩu được băm bằng scrypt. Không có khóa Neon/R2 thì app chưa thể chạy; test dùng môi trường mô phỏng riêng, không cần các khóa này.

## Mỗi nhóm một chuyến đi

1. Đăng nhập `/admin` → **Cài đặt → Quản lý chuyến đi → Tạo chuyến đi**.
2. Điền tên nhóm, tên chuyến và mã (ví dụ `nhom-a-da-nang`). Mã dùng trong link và không đổi sau khi tạo.
3. App cấp link `/t/nhom-a-da-nang`. Dùng nút **Sao chép link** để gửi cho nhóm.
4. Chọn chuyến từ bộ chọn của admin để sửa thông tin, thành viên, lịch trình, ảnh và thu chi của đúng chuyến đó. Dự trù chi phí: tạo nhóm (VD: Về sớm / Về muộn) và nhập khoản chi ngay trong bảng **Dự trù chi phí** (tự lưu, dán được từ Excel), gán từng người vào nhóm ở **Thành viên**; công thức nằm trong `estimate.js`.
5. Muốn tạm ngừng truy cập, vào **Sửa nhóm / trạng thái** và bỏ **Mở link cho nhóm truy cập**. Admin vẫn quản lý được chuyến đã đóng.

Trang `/` cho nhập mã chuyến; không công khai danh sách nhóm. Người có mã hoặc link truy cập được chuyến đang mở, chưa có đăng nhập riêng cho thành viên. Admin quản lý tất cả các chuyến. Mã chuyến là đường dẫn truy cập, không phải cơ chế xác thực danh tính.

Mỗi truy vấn nội dung đều gắn với `trip_id`: đăng ký trùng tên chỉ bị chặn trong cùng chuyến; các chuyến có thông tin, lịch trình, thành viên, bình luận, kinh phí và ảnh riêng. Nhập/xuất JSON chỉ tác động đến chuyến đang chọn. Tên thành viên ghi nhớ trên trình duyệt cũng tách theo mã chuyến.

Trên điện thoại, admin có hai bộ chọn **Chuyến đang quản lý / Mục quản lý**; bảng chuyển thành thẻ, form một cột và nút dễ bấm. Trang người dùng hiển thị rõ tên nhóm, có nút đổi chuyến và truy cập lại chuyến gần đây.

Khung trang người dùng nằm trong vùng hiển thị, không cuộn cả trang và không hiện thanh cuộn. Thanh điều hướng luôn ở trong khung; nội dung dài vuốt/cuộn bên trong từng mục. Chat có vùng tin nhắn riêng, giữ ô nhập trong khung. Chiều cao cập nhật theo visual viewport khi vùng hiển thị thay đổi.

### Neon

Tạo database riêng trên Neon, chọn **Connect → Pooled connection** và copy chuỗi PostgreSQL vào `DATABASE_URL`. App dùng pool tối đa 5 kết nối, kiểm tra chứng chỉ TLS và hỗ trợ channel binding. Không cần chạy SQL thủ công. [Tài liệu Neon](https://neon.com/docs/guides/node).

### Cloudflare R2

Tạo bucket và R2 API token quyền **Object Read & Write**, giới hạn vào bucket đó. Điền Account ID, bucket và cặp khóa vào các biến trên. [Tạo khóa R2](https://developers.cloudflare.com/r2/api/tokens/).

Không cần bật public bucket hoặc CORS: trình duyệt gửi ảnh đến backend, backend xử lý và ghi vào R2. Mặc định backend đọc bucket private và phục vụ qua `/uploads/<mã-chuyến>/<tên>.webp`. Khóa không được gửi ra frontend.

Tùy chọn:

- `R2_ENDPOINT`: endpoint riêng cho bucket jurisdiction đặc biệt; mặc định suy ra từ Account ID.
- `R2_PUBLIC_BASE_URL=https://images.example.com`: domain ảnh công khai của bucket, không thêm `/uploads`. App chuyển hướng ảnh tới domain này; bạn cần tự bật public access trên Cloudflare.

## Deploy Render Free

1. Push mã lên GitHub. Không đưa `.env`, `node_modules/` hoặc kết quả test lên Git.
2. Trên Render chọn **New → Blueprint**, kết nối repository và branch chứa `render.yaml`.
3. Blueprint tạo Web Service Node.js, gói **Free**, Singapore, không có Persistent Disk. Điền `DATABASE_URL`, `ADMIN_PASSWORD` và các biến R2 khi được hỏi.
4. Đợi deploy rồi mở `https://<tên-dịch-vụ>.onrender.com` và `/admin`.

Cấu hình sẵn trong `render.yaml`:

| Mục | Giá trị |
|---|---|
| Build | `npm ci --omit=dev` |
| Start | `npm start` |
| Health check | `/healthz` |
| `HOST` | `0.0.0.0` |
| `TRUST_PROXY_HOPS` | `1` |
| `NODE_ENV` | `production` |
| `ADMIN_USERNAME` | `admin` |

Không đặt `PORT=3000` trên Render: app dùng port nền tảng cấp. App tự dùng `RENDER_EXTERNAL_URL` để kiểm tra origin và bật cookie Secure. Nếu dùng domain riêng, đặt `PUBLIC_ORIGIN=https://domain-cua-ban` (không có `/` cuối), redeploy rồi mở admin bằng domain đó.

Render Free có thể ngủ khi ít truy cập; lần mở đầu có thể chậm. DB và ảnh vẫn ở Neon/R2 qua các lần restart/deploy. [Giới hạn Render Free](https://render.com/docs/free).

## Giao diện Vercel và backend Render

Địa chỉ triển khai hiện tại:

- Giao diện: <https://cungdichoithoi.vercel.app>
- Backend: <https://travel-ik8t.onrender.com>

Repo có `vercel.json` cấu hình giao diện tĩnh. Khi tạo/import project trên Vercel, dùng:

| Mục | Giá trị |
|---|---|
| Application / Framework Preset | **Other** |
| Root Directory | `./` |
| Build Command | `npm run build` |
| Output Directory | `dist` |
| Install Command | `npm ci --omit=dev` |
| Environment Variables | Không cần khóa Neon/R2 trên Vercel |

`npm run build` chỉ chép 9 file giao diện được cho phép vào `dist/`, không chép `.env`, mã server hoặc file test. Thư mục build và `.vercel/` được bỏ qua Git. Nếu `dist` có file ngoài giao diện, build sẽ dừng để tránh public nhầm file.

Vercel phục vụ HTML/CSS/JS, rewrite `/t/<mã>` vào trang chuyến và `/admin` vào giao diện admin. `/api/*`, `/uploads/*`, `/healthz` được proxy đến Render; trình duyệt vẫn gọi cùng tên miền Vercel nên không cần CORS. Cookie admin là HttpOnly và SameSite Strict, được gửi qua proxy. API không được cache tại CDN. Xem [external rewrites của Vercel](https://vercel.com/docs/routing/rewrites).

Trên Render, khi `RENDER=true`, backend cho phép origin chính thức `https://cungdichoithoi.vercel.app` cùng URL Render. Không cần đổi API URL trong frontend. Nếu dùng domain khác, thêm `ALLOWED_ORIGINS=https://domain-moi` trên Render; có thể ngăn cách nhiều origin bằng dấu phẩy. Không tự cho phép mọi domain `*.vercel.app`; preview deployment cần được thêm riêng khi muốn dùng.

Đẩy commit mới lên `main` để cả hai nền tảng deploy lại. Nếu project Vercel chưa tự deploy, chọn **Redeploy** sau khi kiểm tra các thông số trên. Giữ khóa DB, R2 và mật khẩu khởi tạo trong Environment của Render; không đưa chúng vào Vercel hoặc JavaScript trình duyệt.

## Trang admin

Quản lý thông tin chuyến đi, lịch trình, điểm đến, ăn uống, khách sạn, album ảnh, đăng ký, xếp phòng, thu chi và bình luận. Có thể nhập/xuất nội dung JSON khi cần. App không tự tạo file backup trên server.

Trang người dùng cho đăng ký, bình luận và tự báo nộp tiền theo tên. Chưa có đăng nhập riêng cho thành viên. Số tự báo nộp là thông báo chưa xác minh; chỉ admin được sửa số tiền thực nhận.

Ảnh upload được kiểm tra, xoay đúng chiều, bỏ metadata, chuyển WebP và giới hạn cạnh dài 2400 px. Hỗ trợ JPEG, PNG, WebP, GIF, tối đa 10 MB/ảnh và 40 megapixel; GIF thành ảnh tĩnh. Không giữ bản gốc. DB lưu đường dẫn, R2 lưu key `trips/<trip-id>/uploads/<tên>.webp`. Thư viện và thao tác xóa ảnh đều tách theo chuyến. Ảnh có thể xem qua đường dẫn khi chuyến đang mở, kể cả hóa đơn; nếu bật public domain R2 thì file trên domain đó là công khai.

Không có ảnh QR mặc định. Tải tại **Admin → Thông tin chuyến đi → Ảnh QR chuyển khoản**, rồi lưu. Ảnh chưa gắn nội dung có thể dọn trong Thư viện ảnh; ảnh đang dùng bị chặn xóa.

## Đổi mật khẩu admin

Sửa `ADMIN_USERNAME`, `ADMIN_PASSWORD`, đảm bảo `DATABASE_URL` trỏ đúng Neon, rồi chạy trên máy:

```powershell
npm run admin:reset
```

Lệnh thay tài khoản và hủy các phiên cũ. Chỉ sửa Environment rồi redeploy không đổi tài khoản đã tồn tại trong DB. Render Free không có Shell; có thể chạy lệnh trên máy với cùng chuỗi kết nối Neon.

## Test và file tạm

```powershell
npm test
npm run test:browser
npm run test:browser:vercel
```

Test dùng PostgreSQL WASM (PGlite) và server S3 mô phỏng, không truy cập Neon/R2 thật. Kiểm tra tách dữ liệu, ID bản ghi và ảnh giữa hai chuyến, mở/đóng link, giao diện người dùng/admin tại 360/390/768/1440 px. Bản `test:browser:vercel` dùng giao diện đã build và proxy HTTP riêng tới backend, kiểm tra cả cookie/origin sau proxy. DB và bản build test nằm trong thư mục tạm hệ điều hành, tự đóng và xóa sau test, kể cả khi lỗi. `test/` và `e2e/` là mã kiểm thử cần giữ, không phải file sinh ra khi chạy.

Browser smoke dùng Chrome cài sẵn; đặt `PW_EXECUTABLE_PATH` nếu Chrome ở đường dẫn khác. Mặc định không tạo ảnh chụp hoặc báo cáo trong project. Chỉ khi cần ảnh giao diện mới chạy:

```powershell
npm run test:browser -- --screenshots
```

Tùy chọn này chủ động tạo ảnh trong `test-results/`, đã được bỏ qua Git.

## Cấu trúc

```text
render.yaml             Cấu hình Render Free
vercel.json             Giao diện tĩnh Vercel và proxy tới Render
scripts/build-frontend.js Build các file giao diện được phép public
server.js               HTTP/API, ảnh và frontend
server/store.js         Kết nối Neon
server/postgres.js      Dữ liệu, tài khoản, phiên và transaction
server/data.js          Chuẩn hóa dữ liệu và nhập JSON
server/images.js        Kho ảnh R2
server/security.js      Mật khẩu và phiên admin
server/origins.js        Danh sách origin được phép gửi yêu cầu
server/validation.js    Kiểm tra dữ liệu, ngày và ảnh
server/reset-admin.js   Đặt lại tài khoản qua CLI
admin/                  Giao diện admin và schema dùng chung
index.html, app.js      Trang người dùng
join.html, join.js      Trang nhập mã/chọn lại chuyến
styles.css              Giao diện trang người dùng
test/, e2e/             Mã kiểm thử
```
