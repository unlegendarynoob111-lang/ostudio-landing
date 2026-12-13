#!/usr/bin/env bash
# Cài ostudio.io.vn lên VPS trống. Chạy một lần, sau đó chỉ cần systemctl.
#
#   bash cai-dat.sh
#
# Làm: cài Node 20 (nếu thiếu) → tạo user riêng → chép mã nguồn → hỏi cấu hình
# → tạo systemd unit → in bước tiếp theo. KHÔNG tự đụng Nginx/Cloudflare: hai thứ
# đó phụ thuộc tên miền và chứng chỉ, phải làm tay theo HUONG-DAN-VPS.md.
set -euo pipefail

THU_MUC="/opt/ostudio"
NGUOI_DUNG="ostudio"
DU_LIEU="/var/lib/ostudio"
TEP_ENV="/etc/ostudio.env"

say() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }
canh_bao() { printf '\033[33m  ! %s\033[0m\n' "$*"; }
ok() { printf '\033[32m  ✓ %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { echo "Chạy bằng root: sudo bash cai-dat.sh"; exit 1; }

say "1/6 Kiểm tra Node"
if command -v node >/dev/null 2>&1; then
  V=$(node -v | sed 's/v//;s/\..*//')
  if [ "$V" -ge 20 ]; then ok "Node $(node -v) đã có"; else
    canh_bao "Node $(node -v) cũ, cần ≥ 20"
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y nodejs
    ok "Đã cài Node $(node -v)"
  fi
else
  canh_bao "Chưa có Node, đang cài 20.x"
  apt-get update -qq
  apt-get install -y curl ca-certificates
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
  ok "Đã cài Node $(node -v)"
fi

say "2/6 Tạo user riêng"
if id "$NGUOI_DUNG" >/dev/null 2>&1; then ok "user $NGUOI_DUNG đã có"; else
  useradd --system --create-home --shell /usr/sbin/nologin "$NGUOI_DUNG"
  ok "Đã tạo user $NGUOI_DUNG"
fi
mkdir -p "$DU_LIEU"
chown -R "$NGUOI_DUNG:$NGUOI_DUNG" "$DU_LIEU"
ok "Thư mục dữ liệu $DU_LIEU (đơn + số serial nằm ở đây, ngoài thư mục mã nguồn)"

say "3/6 Chép mã nguồn vào $THU_MUC"
mkdir -p "$THU_MUC"
# Chạy script từ trong thư mục repo đã clone.
NGUON="$(cd "$(dirname "$0")" && pwd)"
if [ "$NGUON" != "$THU_MUC" ]; then
  # Giữ .env cũ nếu đã cấu hình rồi (cài lại không được xoá khoá).
  [ -f "$THU_MUC/oway/.env" ] && cp "$THU_MUC/oway/.env" /tmp/oway-env-cu
  rsync -a --delete \
    --exclude 'oway/.env' --exclude 'oway/data' --exclude '.git' \
    "$NGUON/" "$THU_MUC/"
  [ -f /tmp/oway-env-cu ] && cp /tmp/oway-env-cu "$THU_MUC/oway/.env" && rm /tmp/oway-env-cu
  ok "Đã chép"
else
  ok "Đang chạy tại chỗ"
fi
chown -R "$NGUOI_DUNG:$NGUOI_DUNG" "$THU_MUC"

say "4/6 Cấu hình ($TEP_ENV)"
if [ -f "$TEP_ENV" ]; then
  ok "Đã có $TEP_ENV — giữ nguyên, không ghi đè"
else
  cat > "$TEP_ENV" <<'ENVEOF'
# ostudio.io.vn — biến môi trường. KHÔNG commit tệp này.
# Quyền: chown root:ostudio, chmod 640

# ── Thanh toán TPBank V2 ──
THUEAPIBANK_PRIMARY=1
THUEAPIBANK_BANK_BIN=970423
THUEAPIBANK_ACCOUNT_NO=
THUEAPIBANK_ACCOUNT_NAME=
THUEAPIBANK_API_URL=
THUEAPIBANK_PREFIX=OW
THUEAPIBANK_POLL_MS=8000

# ── Shop ──
OWAY_DATA_DIR=/var/lib/ostudio
OWAY_SERIAL_START=20000001
OWAY_STORE_OPEN=false
PORT=4173
NODE_ENV=production

# ── Bảo mật ──
OWAY_SESSION_SECRET=
OWAY_ADMIN_PASSWORD=
OWAY_ADMIN_HOST=access.ostudio.io.vn

# ── License (PEM dán một dòng, \n thay xuống dòng) ──
OWAY_LICENSE_PRIVATE_KEY=
OWAY_LICENSE_PUBLIC_KEY=

# ── Nhà cung cấp AI ──
OWAY_PROVIDER=mock
OVOICE_URL=
OVOICE_KEY=
OVEO3_URL=
OVEO3_KEY=

# ── Google đăng nhập khách ──
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_KHACH_REDIRECT_URI=https://ostudio.io.vn/api/khach/google/callback

# ── Proxy (Nginx cùng máy) ──
OWAY_TRUSTED_PROXY_CIDRS=127.0.0.1/32
ENVEOF
  chown root:ostudio "$TEP_ENV" 2>/dev/null || chown root:root "$TEP_ENV"
  chmod 640 "$TEP_ENV"
  canh_bao "Điền $TEP_ENV rồi chạy lại lệnh dưới ở bước 6."
fi

say "5/6 systemd unit"
cat > /etc/systemd/system/ostudio.service <<'UNITEOF'
[Unit]
Description=ostudio.io.vn (OWay)
After=network.target
StartLimitBurst=5
StartLimitIntervalSec=60

[Service]
Type=simple
User=ostudio
Group=ostudio
WorkingDirectory=/opt/ostudio
EnvironmentFile=/etc/ostudio.env
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/ostudio
# Cho phép ghi log ra journal
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
UNITEOF
systemctl daemon-reload
ok "Đã tạo /etc/systemd/system/ostudio.service"

say "6/6 Bước tiếp theo"
cat <<'NEXTEOF'

  Sửa cấu hình:
      nano /etc/ostudio.env

  Bật:
      systemctl enable --now ostudio
      systemctl status ostudio

  Xem log:
      journalctl -u ostudio -f

  Kiểm máy chủ:
      curl -s localhost:4173/healthz
      # {"ok":true,"shop":true}

  Còn Nginx + TLS + Cloudflare: xem HUONG-DAN-VPS.md mục 6 và 7.

NEXTEOF
