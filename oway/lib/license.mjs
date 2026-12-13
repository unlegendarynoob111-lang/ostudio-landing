// Cấp license Ed25519 cho sản phẩm dạng tool.
//
// Key ngắn, tự chứa, app khách kiểm bằng KHOÁ CÔNG KHAI nhúng sẵn — không cần
// gọi mạng mỗi lần chạy, nên mất mạng vẫn dùng được. Khoá riêng nằm ngoài repo
// (OWAY_LICENSE_PRIVATE_KEY, dạng PEM một dòng), máy chủ chỉ đọc từ env.
//
// Định dạng: "OW1-" + base64url(32 byte payload ‖ 64 byte chữ ký)
//   [0]      phiên bản = 1
//   [1]      loại: 2 = pro, 3 = vĩnh viễn
//   [2..3]   ngày phát hành, uint16BE — số ngày kể từ 2026-01-01
//   [4..5]   ngày hết hạn,   uint16BE — 0 = không hết hạn
//   [6]      gắn máy: 0 = mở
//   [7..14]  dự trữ
//   [15..17] số sê-ri, uint24BE
//   [18]     bậc: 1 newbie · 2 pro · 3 master
import crypto from 'node:crypto';

const MOC_MS = Date.UTC(2026, 0, 1);
const NGAY_MS = 86_400_000;
export const TIEN_TO_KEY = 'OW1-';

export function docKhoaRieng(pem) {
  const s = String(pem ?? '').trim();
  if (!s) return null;
  // Cho phép PEM một dòng với "\n" đã bị escape khi đặt qua env.
  const chuan = s.includes('\\n') ? s.replace(/\\n/g, '\n') : s;
  try {
    return crypto.createPrivateKey(chuan);
  } catch {
    return null;
  }
}

export function khoaCongKhaiTuRieng(priv) {
  if (!priv) return '';
  return crypto.createPublicKey(priv).export({ type: 'spki', format: 'pem' });
}

function dongGoi({ phatHanhMs, ngayHieuLuc, serial, bac = 2, loai = 2 }) {
  const b = Buffer.alloc(32);
  b[0] = 1;
  b[1] = loai;
  const phatHanhNgay = Math.max(0, Math.floor((phatHanhMs - MOC_MS) / NGAY_MS));
  b.writeUInt16BE(phatHanhNgay & 0xffff, 2);
  b.writeUInt16BE(ngayHieuLuc ? (phatHanhNgay + ngayHieuLuc) & 0xffff : 0, 4);
  b[6] = 0;
  b.writeUIntBE(serial & 0xffffff, 15, 3);
  b[18] = [1, 2, 3].includes(bac) ? bac : 2;
  return b;
}

export function taoKey({ priv, serial, ngayHieuLuc = 0, bac = 2, loai = 2, now = Date.now() }) {
  if (!priv) throw new Error('Thiếu khoá riêng để ký license.');
  const payload = dongGoi({ phatHanhMs: now, ngayHieuLuc, serial, bac, loai });
  const chuKy = crypto.sign(null, payload, priv);
  return TIEN_TO_KEY + Buffer.concat([payload, chuKy]).toString('base64url');
}

export function kiemKey(raw, pubPem) {
  const s = String(raw ?? '').replace(/[\s\u200b]+/g, '');
  if (!/^ow1-/i.test(s)) return { ok: false, lyDo: 'Key phải bắt đầu bằng “OW1-”.' };
  const buf = Buffer.from(s.slice(4), 'base64url');
  if (buf.length !== 96) return { ok: false, lyDo: 'Độ dài key không đúng.' };
  const payload = buf.subarray(0, 32);
  const chuKy = buf.subarray(32);
  if (!pubPem) return { ok: false, lyDo: 'Chưa cấu hình khoá công khai.' };
  let hopLe = false;
  try {
    hopLe = crypto.verify(null, payload, crypto.createPublicKey(pubPem), chuKy);
  } catch {
    hopLe = false;
  }
  if (!hopLe) return { ok: false, lyDo: 'Chữ ký không hợp lệ.' };
  return { ok: true, payload: moGoi(payload) };
}

export function moGoi(buf) {
  if (buf.length !== 32 || buf[0] !== 1) return null;
  const phatHanhNgay = buf.readUInt16BE(2);
  const hetHanNgay = buf.readUInt16BE(4);
  return {
    phienBan: 1,
    loai: buf[1],
    bac: buf[18],
    phatHanhMs: MOC_MS + phatHanhNgay * NGAY_MS,
    hetHanMs: hetHanNgay ? MOC_MS + hetHanNgay * NGAY_MS : null,
    serial: buf.readUIntBE(15, 3),
  };
}
