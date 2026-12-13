# BÀN GIAO — ostudio.io.vn (OWay)

Ngày: **2026-12-13**. Bản giao để chuyển từ Render sang VPS.

Hai tệp trong thư mục này đủ để dựng lại từ đầu:

| Tệp | Là gì |
|---|---|
| `ostudio-landing-src.zip` | Toàn bộ mã nguồn (bỏ `.env`, `.git`, dữ liệu) |
| `ostudio-env-BI-MAT.txt` | Biến môi trường thật — **không gửi kèm, không commit** |

---

## 1. Đang chạy ở đâu, cái gì

| | |
|---|---|
| Mã nguồn | `D:\subai\ostudio-landing-deploy` (git, nhánh `master`) |
| Repo | `github.com/unlegendarynoob111-lang/ostudio-landing` (công khai) |
| Domain | `ostudio.io.vn` |
| Cloudflare | zone `ostudio.io.vn`, NS `teagan` + `marty` |
| Hosting hiện tại | **Render — sắp bỏ** |

Cấu trúc:

```
server.js            /healthz · /cu (hub cũ) · còn lại → OWay
oway/
  server.mjs         cấu hình → kho → thanh toán → giao hàng → router
  lib/               thueapibank, vietqr, qr, kho, giao-hang, nha-cung-cap,
                     khach-auth, admin-auth, license, routes
  public/            index, don, tai-khoan, tra-cuu, admin, dieu-khoan
  catalog.json       19 sản phẩm, 3 gói
cai-dat.sh           cài một lần lên VPS trống
HUONG-DAN-VPS.md     Nginx, TLS, Cloudflare, xử lý sự cố
```

**Hub cũ** (trang giới thiệu trước đây) vẫn còn ở `/cu` — không mất.

---

## 2. Dựng lại trên VPS — 6 bước

### 2.1 Đưa mã nguồn lên máy

Chọn một:

```bash
# a) Từ GitHub (nhanh nhất, repo đã có sẵn bản mới nhất)
git clone https://github.com/unlegendarynoob111-lang/ostudio-landing.git /opt/ostudio

# b) Từ tệp zip trong bộ này (khi GitHub không với tới được)
scp ostudio-landing-src.zip root@<ip>:/root/
ssh root@<ip> "apt-get update -qq && apt-get install -y unzip && \
  unzip -q /root/ostudio-landing-src.zip -d /opt/ostudio"
```

### 2.2 Chạy bộ cài

```bash
cd /opt/ostudio
sudo bash cai-dat.sh
```

Nó làm: cài Node 20 nếu thiếu → tạo user `ostudio` → chép mã vào `/opt/ostudio`
→ tạo `/etc/ostudio.env` có sẵn khung → tạo systemd unit → in bước tiếp.

Chạy lại nhiều lần được: **không ghi đè** `/etc/ostudio.env` đã có.

### 2.3 Điền cấu hình

```bash
sudo nano /etc/ostudio.env
```

Điền từ `ostudio-env-BI-MAT.txt` (tệp đi kèm bộ này, KHÔNG nằm trong zip).

Bắt buộc để bán được:

```
THUEAPIBANK_ACCOUNT_NO      10006020404
THUEAPIBANK_ACCOUNT_NAME    NGUYEN TRANG DUNG
THUEAPIBANK_API_URL         https://thueapibank.vn/openapitpbankv2/<token>
OWAY_LICENSE_PRIVATE_KEY    <PEM một dòng>
OWAY_LICENSE_PUBLIC_KEY     <PEM một dòng>
OWAY_SESSION_SECRET         <64 hex>
```

`OWAY_STORE_OPEN=false` lúc đầu — bật `true` sau khi kiểm xong ở mục 4.

### 2.4 Bật

```bash
sudo systemctl enable --now ostudio
sudo systemctl status ostudio --no-pager
curl -s localhost:4173/healthz
```

Phải ra:

```json
{"ok":true,"shop":true}
```

`shop:false` = OWay không nạp được → `journalctl -u ostudio -n 40`, tìm dòng
`[oway] không nạp được`.

### 2.5 Nginx + TLS

Mục 6 trong `HUONG-DAN-VPS.md`. Tóm tắt:

```bash
sudo apt-get install -y nginx certbot python3-certbot-nginx
# tạo /etc/nginx/sites-available/ostudio.io.vn  (nội dung trong HUONG-DAN-VPS.md)
sudo ln -s /etc/nginx/sites-available/ostudio.io.vn /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d ostudio.io.vn -d www.ostudio.io.vn
```

Nginx phải đặt `real_ip_header CF-Connecting-IP` + danh sách dải Cloudflare,
nếu không rate-limit tính chung một IP cho mọi khách.

### 2.6 Cloudflare

Sau khi Nginx chạy và cert đã cấp:

1. DNS → `A @ <IP VPS>` → **Proxied** (đám mây cam)
2. SSL/TLS → **Full (strict)**
3. Xoá mọi bản ghi cũ trỏ `ostudio.io.vn` về Render hoặc tunnel

Kiểm:

```bash
curl -I https://ostudio.io.vn          # 200
curl -s https://ostudio.io.vn/healthz  # {"ok":true,"shop":true}
```

**530** = Cloudflare còn trỏ tunnel không có origin → xoá bản ghi tunnel cũ.

---

## 3. Dữ liệu — chỗ dễ mất nhất

`OWAY_DATA_DIR=/var/lib/ostudio` chứa `so.json` (đơn hàng), `daXuLy` (mã giao dịch
đã chốt), `so.serial` (số thứ tự đơn) và `sao-luu/` (14 bản gần nhất).

**Trỏ vào thư mục trong mã nguồn là mất sạch mỗi lần deploy.** Đó chính là lỗi
đã gặp trên Render: gói free không có đĩa nên `/var/data` không ghi được, phải
dùng `/tmp` — mỗi lần deploy là mất đơn và số serial reset về đầu.

Sao lưu định kỳ:

```bash
# /etc/cron.d/ostudio-backup
0 3 * * * root cp /var/lib/ostudio/so.json /var/backups/ostudio-$(date +\%F).json
```

Giữ ngoài máy:

```bash
rsync -av root@<ip>:/var/lib/ostudio/so.json ./backup/
```

---

## 4. Kiểm trước khi bật bán

```bash
# 1. Máy chủ sống
curl -s localhost:4173/healthz

# 2. Thanh toán bật, đúng số tài khoản
curl -s localhost:4173/api/cau-hinh | grep -o '"thanhToan":{[^}]*}'

# 3. API ngân hàng trả 200
curl -sS -o /dev/null -w '%{http_code}\n' "$THUEAPIBANK_API_URL"

# 4. Hai bộ test (không cần mạng)
cd /opt/ostudio/oway
node tools/kiem-nha-cung-cap.mjs    # 26 đạt
node tools/kiem-giao-hang.mjs       # 15 đạt

# 5. Tạo một đơn thật giá rẻ nhất, chuyển khoản đúng nội dung
#    → đơn phải tự chuyển "đã thanh toán" trong ~10 giây
```

Xong cả 5 mới đặt `OWAY_STORE_OPEN=true` rồi `systemctl restart ostudio`.

---

## 5. Đang dở

| Việc | Trạng thái |
|---|---|
| `GOOGLE_CLIENT_ID` / `SECRET` | **rỗng** — đăng nhập khách chưa bật, trang báo "tạm chưa mở" |
| `OVOICE_URL` / `OVEO3_URL` | **rỗng** — `OWAY_PROVIDER=mock`, chưa tạo ra sản phẩm thật |
| Nhóm Ảnh / Edit / Tool | chưa nối nhà cung cấp → đơn rơi "chờ giao tay" |

Đơn vẫn bán và thu tiền được ở trạng thái này; chỉ là chưa tự tạo ra sản phẩm.
Hợp đồng API để nối: `oway/HUONG-DAN-NHA-CUNG-CAP.md`.

---

## 6. Việc phải làm khi bỏ Render

Sau khi VPS chạy và Cloudflare đã trỏ sang IP mới:

1. Xoá DNS trỏ Render → nếu không, nó tranh với A record mới
2. Tắt dịch vụ `ostudio-landing` trên Render dashboard
3. Thu hồi `render-api-key.txt` nếu không còn dùng dịch vụ nào khác ở đó
   (vẫn còn `ovideo-web` chạy — **kiểm trước khi thu hồi**)

`ovideo-web` (shop OSub + OVideo) là dịch vụ **khác**, không liên quan bản này.
Không tắt nhầm.
