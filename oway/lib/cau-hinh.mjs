// Cấu hình: tệp JSON + env. Env thắng tệp, vì trên Render/PaaS chỉ đặt được env.
//
// Thứ tự đọc: config.local.json (máy nhà, KHÔNG commit) → config.json (nếu có)
// → env. Thiếu tệp không phải lỗi: mọi thứ quan trọng đều có mặc định an toàn
// hoặc đọc từ env.
import fs from 'node:fs';
import path from 'node:path';

function docTep(p) {
  try {
    const v = JSON.parse(fs.readFileSync(p, 'utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export function docCauHinh(goc) {
  const tuTep = {
    ...docTep(path.join(goc, 'config.json')),
    ...docTep(path.join(goc, 'config.local.json')),
  };
  const env = process.env;

  const lay = (ten, macDinh) => {
    const v = env[ten];
    return v !== undefined && v !== null && String(v).trim() !== '' ? String(v) : macDinh;
  };
  const so = (ten, macDinh) => {
    const v = Number(lay(ten, ''));
    return Number.isFinite(v) && v > 0 ? v : macDinh;
  };

  const cong = so('PORT', Number(tuTep.cong) || 8800);
  const mienTho = lay('OWAY_MIEN', String(tuTep.mien ?? '')).replace(/\/+$/, '');
  // OWAY_MIEN rỗng → suy ra từ cổng. Không suy ra thì đặt sẵn một tên miền thật
  // trong .env mẫu sẽ khiến log in ra "chạy tại https://<domain>" trong khi máy
  // chỉ phục vụ localhost — người đọc mở đúng link đó và thấy "refused to connect".
  const mien = mienTho || `${process.env.OWAY_TLS_CERT ? 'https' : 'http'}://localhost:${cong}`;

  return {
    goc,
    cong,
    mien,
    ten: lay('OWAY_TEN', 'OWay'),
    thuMucDuLieu: lay('OWAY_DATA_DIR', String(tuTep.thuMucDuLieu ?? 'data')),
    moBan: lay('OWAY_STORE_OPEN', String(tuTep.moBan ?? 'true')) === 'true',
    khoaThanhToanTay: lay('PAYMENT_LOCKED', String(tuTep.khoaThanhToan ?? '0')) === '1',
    proxyCidrs: lay('OWAY_TRUSTED_PROXY_CIDRS', String(tuTep.proxyCidrs ?? '')),
    phienSecret: lay('OWAY_SESSION_SECRET', String(tuTep.phienSecret ?? '')),
    // TLS: chỉ đặt khi chạy trực tiếp với tên miền thật mà không có reverse proxy.
    // Trên Render/Cloudflare tunnel thì TLS do họ lo, để trống.
    tlsCert: lay('OWAY_TLS_CERT', ''),
    tlsKey: lay('OWAY_TLS_KEY', ''),
    admin: {
      // Trên máy dev, host quản trị là localhost. Trên prod đặt OWAY_ADMIN_HOST
      // (ví dụ access.oway.io.vn) — chỉ host đó mới phục vụ /admin.
      host: lay('OWAY_ADMIN_HOST', String(tuTep.adminHost ?? '')).toLowerCase(),
      password: lay('OWAY_ADMIN_PASSWORD', String(tuTep.adminPassword ?? '')),
      emails: lay('OWAY_ADMIN_EMAILS', String(tuTep.adminEmails ?? '')),
      googleClientId: lay('GOOGLE_CLIENT_ID', ''),
      googleClientSecret: lay('GOOGLE_CLIENT_SECRET', ''),
      googleRedirectUri: lay('GOOGLE_REDIRECT_URI', `${mien}/api/admin/google/callback`),
    },
    // Đăng nhập khách — dùng chung Google client với admin nếu không khai riêng.
    // Redirect RIÊNG: cùng một redirect_uri cho hai vai là chỗ để phiên admin và
    // phiên khách lẫn nhau khi ai đó sửa được state.
    google: {
      clientId: lay('GOOGLE_CLIENT_ID', ''),
      clientSecret: lay('GOOGLE_CLIENT_SECRET', ''),
      khachClientId: lay('GOOGLE_KHACH_CLIENT_ID', ''),
      khachClientSecret: lay('GOOGLE_KHACH_CLIENT_SECRET', ''),
      khachRedirectUri: lay('GOOGLE_KHACH_REDIRECT_URI', `${mien}/api/khach/google/callback`),
    },
    license: {
      privateKey: lay('OWAY_LICENSE_PRIVATE_KEY', ''),
      publicKey: lay('OWAY_LICENSE_PUBLIC_KEY', ''),
    },
    telegram: {
      token: lay('TELEGRAM_BOT_TOKEN', ''),
      chatId: lay('TELEGRAM_CHAT_ID', ''),
    },
    // Hai nhà cung cấp riêng: OVoice cho giọng đọc, OVeo3 cho video. Không dùng
    // một URL chung vì hai hệ thống hỏng độc lập — gộp lại thì một cái chết kéo
    // theo cái kia và không biết cái nào hỏng.
    nhaCungCap: {
      cheDo: lay('OWAY_PROVIDER', String(tuTep.nhaCungCap?.cheDo ?? 'mock')),
      timeout: lay('OWAY_PROVIDER_TIMEOUT_MS', ''),
      // `nhaCungCap` ở đây là cấu hình thô; lib/nha-cung-cap.mjs đọc env trực tiếp
      // nên chỉ cần chuyển tiếp. Giữ cả `url`/`key` cũ để không vỡ cấu hình đã lưu.
      url: lay('OWAY_PROVIDER_URL', String(tuTep.nhaCungCap?.url ?? '')),
      key: lay('OWAY_PROVIDER_KEY', String(tuTep.nhaCungCap?.key ?? '')),
    },
    lienHe: {
      zalo: lay('OWAY_ZALO', String(tuTep.zalo ?? '')),
      telegram: lay('OWAY_TELEGRAM', String(tuTep.telegram ?? '')),
      email: lay('OWAY_EMAIL', String(tuTep.email ?? '')),
    },
    serialDau: Number(lay('OWAY_SERIAL_START', String(tuTep.serialDau ?? 20_000_001))) || 20_000_001,
  };
}
