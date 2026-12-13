# ostudio.io.vn — chạy trên VPS

Trang gốc `ostudio.io.vn`. Trước đây là hub giới thiệu tĩnh; nay chạy **OWay** — shop bán
dịch vụ AI (ảnh, video, TTS, edit, tool) có thanh toán TPBank thật, panel quản trị, tra cứu đơn.

Hub cũ vẫn còn nguyên ở **`/cu`** — không mất nội dung đã viết.

---

## 1. Cần gì trên VPS

| | |
|---|---|
| Node | **≥ 20** (`node -v`) |
| RAM | 512 MB là đủ (không dependency ngoài, không build) |
| Ổ đĩa | 1 GB cho `data/` |
| Cổng | 1 cổng nội bộ, mặc định `4173` |

Không cần `npm install`: mọi thứ dùng `node:*`.

---

## 2. Lấy mã nguồn

```bash
git clone https://github.com/unlegendarynoob111-lang/ostudio-landing.git
cd ostudio-landing
```

Repo **công khai** — không chứa khoá nào. Toàn bộ bí mật đặt qua biến môi trường.

---

## 3. Đặt biến môi trường

Tạo `/etc/ostudio.env` (quyền `600`), dán các dòng dưới rồi điền giá trị thật.

```bash
# ── Thanh toán TPBank V2 ──
THUEAPIBANK_PRIMARY=1
THUEAPIBANK_BANK_BIN=970423
THUEAPIBANK_ACCOUNT_NO=10006020404
THUEAPIBANK_ACCOUNT_NAME=NGUYEN TRANG DUNG
THUEAPIBANK_API_URL=https://thueapibank.vn/openapitpbankv2/<TOKEN>
THUEAPIBANK_PREFIX=OW
THUEAPIBANK_POLL_MS=8000

# ── Shop ──
OWAY_DATA_DIR=/var/lib/ostudio
OWAY_SERIAL_START=20000001
OWAY_STORE_OPEN=true

# ── Bảo mật (tự sinh, đừng dùng của người khác) ──
OWAY_SESSION_SECRET=<64 ký tự hex>
OWAY_ADMIN_PASSWORD=<mật khẩu panel>

# ── License (PEM dán một dòng, "\n" thay cho xuống dòng) ──
OWAY_LICENSE_PRIVATE_KEY=<PEM>
OWAY_LICENSE_PUBLIC_KEY=<PEM>

# ── Mạng ──
PORT=4173
NODE_ENV=production
```

Sinh khoá mới nếu chưa có:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

**Không bao giờ** commit tệp này. `.gitignore` đã chặn `*/.env`, `oway/data/`, `*.pem`.

---

## 4. Chạy

```bash
sudo mkdir -p /var/lib/ostudio
sudo chown $USER /var/lib/ostudio

set -a; . /etc/ostudio.env; set +a
node server.js
```

Thấy dòng này là đúng:

```
ostudio.io.vn :4173 — OWay ở gốc, hub cũ ở /cu
```

Kiểm:

```bash
curl -s localhost:4173/healthz
# {"ok":true,"shop":true}     ← shop:false là OWay chưa nạp được, xem mục 8

curl -s localhost:4173/api/cau-hinh | head -c 400
# "thanhToan":{"bat":true,...}  ← bat:false là thiếu biến TPBank
```

---

## 5. systemd — chạy nền, tự khởi động lại

`/etc/systemd/system/ostudio.service`:

```ini
[Unit]
Description=ostudio.io.vn (OWay)
After=network.target

[Service]
Type=simple
User=ostudio
WorkingDirectory=/home/ostudio/ostudio-landing
EnvironmentFile=/etc/ostudio.env
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
# Chết vì thiếu biến cấu hình thì đừng quay vòng vô ích
StartLimitBurst=5
StartLimitIntervalSec=60

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ostudio
sudo journalctl -u ostudio -f        # xem log
```

---

## 6. Nginx + TLS

`/etc/nginx/sites-available/ostudio.io.vn`:

```nginx
server {
    listen 80;
    server_name ostudio.io.vn www.ostudio.io.vn;
    return 301 https://ostudio.io.vn$request_uri;
}

server {
    listen 443 ssl http2;
    server_name ostudio.io.vn;

    # certbot điền hai dòng này
    ssl_certificate     /etc/letsencrypt/live/ostudio.io.vn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ostudio.io.vn/privkey.pem;

    # IP thật để rate-limit theo IP hoạt động (không thì mọi khách chung một IP)
    set_real_ip_from 173.245.48.0/20;
    set_real_ip_from 103.21.244.0/22;
    set_real_ip_from 104.16.0.0/13;
    set_real_ip_from 172.64.0.0/13;
    set_real_ip_from 162.158.0.0/15;
    real_ip_header CF-Connecting-IP;

    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:4173;
        proxy_http_version 1.1;
        proxy_set_header Host              $host;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/ostudio.io.vn /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d ostudio.io.vn -d www.ostudio.io.vn
```

**Quan trọng:** đặt `OWAY_TRUSTED_PROXY_CIDRS=127.0.0.1/32` trong env, nếu không OWay
bỏ qua `X-Forwarded-For` và rate-limit sẽ tính chung một IP cho mọi khách.

---

## 7. Cloudflare

`ostudio.io.vn` đang đi qua Cloudflare. Chọn **một** trong hai:

**a) Proxy (đám mây cam) — khuyến nghị**

| | |
|---|---|
| DNS | `A @ <IP VPS>`, **Proxied** |
| SSL/TLS | **Full (strict)** — Nginx đã có cert Let's Encrypt |
| Luôn dùng HTTPS | Bật |
| Min TLS | 1.2 |

**b) DNS only (đám mây xám)** — đơn giản hơn, IP VPS lộ ra.

Sau khi trỏ, kiểm:

```bash
curl -I https://ostudio.io.vn          # 200, không phải 52x/530
curl -s https://ostudio.io.vn/healthz
```

> Mã **530** = Cloudflare Tunnel không có origin. Nếu vẫn còn tunnel cũ trỏ vào máy nhà,
> phải xoá bản ghi đó — nếu không nó tranh với A record mới.

---

## 8. Khi có sự cố

| Hiện tượng | Nguyên nhân | Sửa |
|---|---|---|
| `shop:false` ở `/healthz` | OWay không nạp được (thiếu biến, PEM sai) | `journalctl -u ostudio -n 50`, xem dòng `[oway] không nạp được` |
| `thanhToan.bat:false` | Thiếu `THUEAPIBANK_API_URL` hoặc `..._ACCOUNT_NO` | Điền đủ, khởi động lại |
| Nút thanh toán bị mờ | Cùng lý do trên | Như trên |
| QR hiện nhưng khách báo không quét được | — | Tải `/api/don/<mã>/qr.svg?ct=<ct>`, mở bằng trình duyệt, quét thử |
| Đơn không tự chốt dù đã chuyển tiền | Nội dung chuyển khoản bị sửa, hoặc sai tiền tố | Panel → *Đối soát ngay*; ghi đúng `OW` + mã đơn |
| Đơn mất sau khi restart | `OWAY_DATA_DIR` trỏ vào thư mục trong repo | Trỏ ra `/var/lib/ostudio` (ngoài thư mục clone) |

Xem log có gì bất thường:

```bash
sudo journalctl -u ostudio --since "1 hour ago" | grep -E "THIẾU TIỀN|poll lỗi|\[oway\]"
```

**Thiếu tiền là cảnh báo, không phải lỗi**: đơn cố ý không chốt, chờ người đối soát tay.

---

## 9. Cấu trúc

```
server.js            lớp ráp: /healthz, /cu (hub cũ), còn lại → OWay
oway/
  server.mjs         OWay: cấu hình → kho → thanh toán → giao hàng → router
  lib/thueapibank.mjs  TPBank V2: parser, cô lập tiền tố, đối soát
  lib/vietqr.mjs     VietQR EMVCo + CRC16
  lib/qr.mjs         QR encoder + xuất SVG
  lib/kho.mjs        sổ đơn + sổ giao dịch, ghi nguyên tử
  lib/giao-hang.mjs  trả tiền → license / gọi nhà cung cấp / chờ giao tay
  lib/routes.mjs     toàn bộ bề mặt HTTP
  public/            index, don, admin, tra-cuu, dieu-khoan
  catalog.json       hàng hoá và giá
```

### Sửa hàng

Mọi thứ về hàng nằm trong `oway/catalog.json`: `sanPham`, `goi`, `faq`, `danhMuc`, `model`.
Giá đọc từ tệp này ở **máy chủ** — sửa giá trong DevTools không mua được hàng rẻ hơn.
Thêm món = thêm một mục, không cần sửa code.

`kieuGiao`:
- `tu-dong` — đẩy sang nhà cung cấp, máy chủ chờ kết quả.
- `thu-cong` — đơn nằm ở "chờ giao tay", bấm *Giao tay* trên panel khi xong.

`license: true` + `thoiHanNgay` → phát key Ed25519 ngay khi tiền vào.

---

## 10. Bảo mật đã dựng sẵn

- Giá tính lại ở máy chủ; client không quyết định số tiền.
- Mã tra cứu 128-bit, so timing-safe; không có mã thì không xem được đơn.
- Rate limit theo IP thật sau proxy (chỉ tin `X-Forwarded-For`/`CF-Connecting-IP` khi peer thuộc `OWAY_TRUSTED_PROXY_CIDRS`).
- Admin: host riêng + phiên HMAC + allowlist Gmail; mật khẩu so qua SHA-256.
- CSP, `X-Frame-Options: DENY`, `nosniff`; tệp tĩnh chặn thoát thư mục.
- URL ngân hàng bị che khỏi mọi thông điệp lỗi trước khi log.
- Sổ ghi nguyên tử (tmp + rename) + sao lưu 14 bản gần nhất.

### Ba điều không được phá

1. **Một đơn một đường tiền.** Không thêm cổng thứ hai cho cùng đơn.
2. **Thiếu tiền thì KHÔNG chốt.** Ghi cảnh báo để người xử lý.
3. **Idempotent theo mã giao dịch**, không theo trạng thái đơn.

---

## 11. Trước khi bán thật — kiểm 5 thứ

```bash
curl -I https://ostudio.io.vn                    # 200
curl -s https://ostudio.io.vn/healthz            # {"ok":true,"shop":true}
curl -s https://ostudio.io.vn/api/cau-hinh       # thanhToan.bat: true
```

4. Tạo **một đơn thật giá rẻ nhất**, chuyển khoản đúng nội dung, xác nhận đơn tự
   chuyển sang "đã thanh toán" trong ~10 giây.
5. Panel → *Kiểm API ngân hàng* và *Đối soát ngay* không báo lỗi.

Nếu cả 5 xanh thì mới bật `OWAY_STORE_OPEN=true` cho khách thật.
