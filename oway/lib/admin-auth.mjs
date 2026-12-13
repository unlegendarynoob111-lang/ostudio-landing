// Đăng nhập quản trị. Hai đường, cùng một phiên:
//   1. Google OAuth (nếu cấu hình GOOGLE_CLIENT_ID/SECRET) — chỉ email trong
//      allowlist mới vào được. Đây là đường chính khi chạy thật.
//   2. Mật khẩu quản trị (OWAY_ADMIN_PASSWORD) — đường dự phòng cho máy dev và
//      cho lúc Google hỏng. So sánh timing-safe trên SHA-256, không so chuỗi thô.
//
// Phiên là cookie ký HMAC-SHA256 (payload.hex), stateless: restart máy chủ không
// đăng xuất ai, và không có bảng phiên để quên dọn.
import crypto from 'node:crypto';

const TEN_COOKIE = 'oway_admin';
const TEN_FLOW = 'oway_admin_flow';

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const tuB64 = (s) => Buffer.from(String(s), 'base64url');

function hmac(secret, data) {
  return b64(crypto.createHmac('sha256', secret).update(data).digest());
}

export function kyPhien(secret, payload, soGiay = 8 * 3600) {
  const body = { ...payload, exp: Date.now() + soGiay * 1000 };
  const data = b64(JSON.stringify(body));
  return `${data}.${hmac(secret, data)}`;
}

export function docPhien(secret, token) {
  const s = String(token ?? '');
  const idx = s.lastIndexOf('.');
  if (idx <= 0) return null;
  const data = s.slice(0, idx);
  const sig = s.slice(idx + 1);
  const mongDoi = hmac(secret, data);
  if (sig.length !== mongDoi.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(mongDoi))) return null;
  let body;
  try {
    body = JSON.parse(tuB64(data).toString('utf8'));
  } catch {
    return null;
  }
  if (!body || typeof body !== 'object') return null;
  if (!Number.isFinite(body.exp) || Date.now() > body.exp) return null;
  return body;
}

export function docCookie(req, ten) {
  const raw = String(req.headers.cookie ?? '');
  for (const phan of raw.split(';')) {
    const i = phan.indexOf('=');
    if (i < 0) continue;
    if (phan.slice(0, i).trim() === ten) return decodeURIComponent(phan.slice(i + 1).trim());
  }
  return null;
}

export function taoSetCookie(ten, giaTri, { maxAge = null, secure = true, host = '' } = {}) {
  const phan = [`${ten}=${encodeURIComponent(giaTri)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (secure) phan.push('Secure');
  if (maxAge !== null) phan.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  if (host) phan.push(`Domain=${host}`);
  return phan.join('; ');
}

export function taoAdminAuth({ secret, password, emails = '', google, production = true }) {
  const allow = new Set(
    String(emails)
      .split(/[\s,;]+/)
      .map((x) => x.trim().toLowerCase())
      .filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x)),
  );
  const bamMatKhau = password ? crypto.createHash('sha256').update(String(password)).digest() : null;
  const coMatKhau = Boolean(bamMatKhau);
  const coGoogle = Boolean(google?.clientId && google?.clientSecret && google?.redirectUri);
  const bat = Boolean(secret) && (coMatKhau || (coGoogle && allow.size > 0));

  const emailDuocPhep = (email) => allow.has(String(email ?? '').trim().toLowerCase());

  function kiemMatKhau(nhap) {
    if (!bamMatKhau) return false;
    const b = crypto.createHash('sha256').update(String(nhap ?? '')).digest();
    return crypto.timingSafeEqual(b, bamMatKhau);
  }

  function phienTuReq(req) {
    if (!bat) return null;
    const body = docPhien(secret, docCookie(req, TEN_COOKIE));
    if (!body || body.p !== 'admin') return null;
    if (body.via === 'google' && !emailDuocPhep(body.email)) return null;
    return body;
  }

  function cookiePhien(chuKy, soGiay, secure) {
    return taoSetCookie(TEN_COOKIE, chuKy, { maxAge: soGiay, secure });
  }

  return {
    bat,
    coGoogle,
    coMatKhau,
    emailDuocPhep,
    kiemMatKhau,
    phienTuReq,
    cookiePhien,
    TEN_COOKIE,
    TEN_FLOW,
    allowlist: allow,
    production,
  };
}

/** Sinh URL đăng nhập Google + cookie state chống CSRF. */
export function batDauGoogle(auth, { mien }) {
  const state = b64(crypto.randomBytes(24));
  const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  u.searchParams.set('client_id', auth.google.clientId);
  u.searchParams.set('redirect_uri', auth.google.redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'openid email profile');
  u.searchParams.set('state', state);
  u.searchParams.set('prompt', 'select_account');
  return { url: u.toString(), state };
}

export async function doiCodeGoogle(auth, code) {
  const body = new URLSearchParams({
    code: String(code),
    client_id: auth.google.clientId,
    client_secret: auth.google.clientSecret,
    redirect_uri: auth.google.redirectUri,
    grant_type: 'authorization_code',
  });
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
  });
  if (!resp.ok) return { ok: false, loi: `token HTTP ${resp.status}` };
  const tok = await resp.json();
  const idt = String(tok.id_token ?? '');
  const phan = idt.split('.');
  if (phan.length !== 3) return { ok: false, loi: 'id_token sai định dạng' };
  let info;
  try {
    info = JSON.parse(tuB64(phan[1]).toString('utf8'));
  } catch {
    return { ok: false, loi: 'id_token không đọc được' };
  }
  if (!info?.email) return { ok: false, loi: 'id_token thiếu email' };
  if (info.email_verified === false) return { ok: false, loi: 'email chưa xác thực' };
  if (String(info.aud) !== String(auth.google.clientId)) return { ok: false, loi: 'aud không khớp' };
  if (info.iss && !['accounts.google.com', 'https://accounts.google.com'].includes(info.iss)) {
    return { ok: false, loi: 'iss không khớp' };
  }
  // id_token lấy trực tiếp từ endpoint token qua TLS, nên chữ ký đã được bảo
  // đảm bởi kênh; vẫn kiểm hạn để không nhận token cũ.
  if (Number(info.exp) * 1000 < Date.now()) return { ok: false, loi: 'id_token hết hạn' };
  return { ok: true, email: String(info.email).toLowerCase(), sub: String(info.sub ?? '') };
}
