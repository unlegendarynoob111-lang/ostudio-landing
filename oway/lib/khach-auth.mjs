// Đăng nhập KHÁCH bằng Google — để lưu đơn vào tài khoản và xem lại lịch sử.
//
// Vì sao không có mật khẩu: khách mua một món 15.000đ mà phải đặt mật khẩu thì
// hầu hết bỏ đi. Không có mật khẩu cũng nghĩa là không có gì để rò rỉ, không có
// gì để đặt lại, không có email "quên mật khẩu" để bị lợi dụng.
//
// Phiên là cookie ký HMAC, stateless — restart máy chủ không đăng xuất ai và
// không có bảng phiên để quên dọn. Tách tên cookie khỏi phiên admin: một cookie
// dùng cho cả hai vai là chỗ để leo thang quyền khi ai đó sửa được payload.
//
// Dùng chung `doiCodeGoogle` với admin: cùng một luồng OAuth, cùng một cách kiểm
// id_token (aud, iss, exp, email_verified). Viết lại lần hai là viết lại lần thứ
// hai để sai.
import crypto from 'node:crypto';
import { kyPhien, docPhien, docCookie, taoSetCookie, doiCodeGoogle, batDauGoogle } from './admin-auth.mjs';

const TEN_COOKIE = 'oway_khach';
const TEN_FLOW = 'oway_khach_flow';

/** Cấu hình Google cho khách. Dùng cùng client với admin nếu đã có. */
export function cauHinhKhachGoogle(cfg) {
  const g = cfg?.google ?? {};
  const clientId = String(g.khachClientId || g.clientId || '').trim();
  const clientSecret = String(g.khachClientSecret || g.clientSecret || '').trim();
  const redirectUri = String(g.khachRedirectUri || '').trim();
  return {
    clientId,
    clientSecret,
    redirectUri,
    bat: Boolean(clientId && clientSecret && redirectUri),
  };
}

export function taoKhachAuth({ secret, google, production = true }) {
  const bat = Boolean(secret) && Boolean(google?.bat);

  function taoPhienKhach({ sub, email, ten, anh }) {
    return kyPhien(secret, {
      p: 'khach',
      sub: String(sub),
      email: String(email ?? '').toLowerCase(),
      ten: String(ten ?? '').slice(0, 80),
      anh: String(anh ?? '').slice(0, 300),
    }, 30 * 24 * 3600); // 30 ngày: khách quay lại mua tiếp không phải đăng nhập lại
  }

  /** Phiên khách hợp lệ, hoặc null. Chỉ nhận payload có `p: 'khach'`. */
  function phienTuReq(req) {
    if (!bat) return null;
    const body = docPhien(secret, docCookie(req, TEN_COOKIE));
    if (!body || body.p !== 'khach') return null;
    if (!body.sub || !body.email) return null;
    return { sub: body.sub, email: body.email, ten: body.ten ?? '', anh: body.anh ?? '' };
  }

  function cookiePhien(chuKy, secure = production) {
    return taoSetCookie(TEN_COOKIE, chuKy, { maxAge: 30 * 24 * 3600, secure });
  }

  function cookieXoa(secure = production) {
    return taoSetCookie(TEN_COOKIE, '', { maxAge: 0, secure });
  }

  return {
    bat,
    google,
    phienTuReq,
    taoPhienKhach,
    cookiePhien,
    cookieXoa,
    TEN_COOKIE,
    TEN_FLOW,
  };
}

/**
 * Bắt đầu luồng đăng nhập: sinh state + PKCE-lite (state đủ chống CSRF cho
 * redirect), trả URL và cookie tạm giữ state.
 */
export function batDauDangNhap(auth, { secure = true } = {}) {
  const { url, state } = batDauGoogle(
    { google: auth.google },
    { mien: '' },
  );
  // `batDauGoogle` cần `auth.google`; nó đặt redirect_uri từ đó.
  const cookie = taoSetCookie(auth.TEN_FLOW, state, { maxAge: 600, secure });
  return { url, state, cookie };
}

/** Đổi code → thông tin khách. */
export async function doiCodeKhach(auth, code) {
  // `doiCodeGoogle` mong `auth.google` có clientId/clientSecret/redirectUri —
  // đúng hình dạng `cauHinhKhachGoogle` trả về.
  return doiCodeGoogle({ google: auth.google }, code);
}

/** So state nhận về với cookie tạm. */
export function kiemState(auth, req, stateNhan) {
  const giu = docCookie(req, auth.TEN_FLOW);
  const a = Buffer.from(String(giu ?? ''));
  const b = Buffer.from(String(stateNhan ?? ''));
  if (!a.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function cookieXoaFlow(auth, { secure = true } = {}) {
  return taoSetCookie(auth.TEN_FLOW, '', { maxAge: 0, secure });
}
