// OWay — máy chủ. Node thuần, không dependency ngoài.
//
// Trách nhiệm ở đây chỉ là LẮP RÁP: đọc cấu hình, dựng kho, dựng bộ điều phối
// thanh toán, dựng bộ giao hàng, rồi giao hết cho router. Không có logic
// nghiệp vụ nào nằm trong tệp này — để thay một mảnh không phải đọc cả tệp.
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { docCauHinh } from './lib/cau-hinh.mjs';
import { napEnv } from './lib/nap-env.mjs';
import { taoDanhMuc } from './lib/danh-muc.mjs';
import { taoKho } from './lib/kho.mjs';
import { taoNhaCungCap, cauHinhNhaCungCap } from './lib/nha-cung-cap.mjs';
import { taoKhoMau } from './lib/mau-giong.mjs';
import { taoGiaoHang } from './lib/giao-hang.mjs';
import { taoAdminAuth } from './lib/admin-auth.mjs';
import { taoKhachAuth, cauHinhKhachGoogle } from './lib/khach-auth.mjs';
import { docKhoaRieng, khoaCongKhaiTuRieng } from './lib/license.mjs';
import { thueApiBankConfig, startThueApiBank } from './lib/thueapibank.mjs';
import { taoRouter } from './lib/routes.mjs';
import { bamIp } from './lib/http.mjs';

const goc = path.dirname(fileURLToPath(import.meta.url));
// Nạp .env TRƯỚC khi đọc cấu hình: mọi thứ bên dưới đọc process.env.
const envNap = napEnv(goc);
const cfg = docCauHinh(goc);

const danhMuc = taoDanhMuc(goc);
const thuMucDuLieu = path.isAbsolute(cfg.thuMucDuLieu) ? cfg.thuMucDuLieu : path.join(goc, cfg.thuMucDuLieu);
const kho = taoKho({ thuMuc: thuMucDuLieu, soSerialDau: cfg.serialDau });

const priv = docKhoaRieng(cfg.license.privateKey);
const pubPem = cfg.license.publicKey || khoaCongKhaiTuRieng(priv);

// Kết quả do nhà cung cấp trả về (file MP3/MP4) nằm NGOÀI thư mục mã nguồn: mã
// nguồn bị thay mỗi lần deploy, còn file khách phải sống sót.
const THU_MUC_KET_QUA = path.join(thuMucDuLieu, 'ket-qua');
const nhaCungCap = taoNhaCungCap(cauHinhNhaCungCap(process.env), {
  log: console,
  thuMucKetQua: THU_MUC_KET_QUA,
});

const adminAuth = taoAdminAuth({
  secret: cfg.phienSecret,
  password: cfg.admin.password,
  emails: cfg.admin.emails,
  production: cfg.mien.startsWith('https://'),
  google: {
    clientId: cfg.admin.googleClientId,
    clientSecret: cfg.admin.googleClientSecret,
    redirectUri: cfg.admin.googleRedirectUri,
  },
});

// Đăng nhập khách: cùng khoá ký phiên, nhưng payload `p:'khach'` và cookie tên
// riêng, nên một cookie khách không bao giờ mở được /api/admin/*.
const khachAuth = taoKhachAuth({
  secret: cfg.phienSecret,
  production: cfg.mien.startsWith('https://'),
  google: cauHinhKhachGoogle(cfg),
});

const tpbank = thueApiBankConfig(process.env);

let telegramSai = false;
async function guiTelegram(text) {
  if (telegramSai || !cfg.telegram.token || !cfg.telegram.chatId) return;
  try {
    const resp = await fetch(`https://api.telegram.org/bot${cfg.telegram.token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: cfg.telegram.chatId, text: String(text).slice(0, 3800), parse_mode: 'HTML' }),
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  } catch (e) {
    telegramSai = true;
    console.warn('[telegram] không gửi được cảnh báo:', e?.message || e);
  }
}

const giaoHang = taoGiaoHang({
  kho,
  nhaCungCap,
  license: { priv, pub: pubPem },
  onCanhBao: (cb) => {
    kho.canhBao(cb);
    const icon = cb.mucDo === 'nghiem-trong' ? '🔴' : '⚠️';
    void guiTelegram(`${icon} <b>${cb.tieuDe}</b>\n${cb.chiTiet}`);
  },
});

const thanhToan = startThueApiBank({
  cfg: tpbank,
  layDonCho: () => kho.donChoThanhToan(),
  layDon: (ma) => kho.layDon(ma),
  daXuLy: (khoa) => kho.daXuLy(khoa),
  chotDon: (don, thongTin) => {
    const ok = kho.chotDon(don, thongTin);
    if (ok) {
      const d = kho.layDon(don.ma);
      void giaoHang.chay(d);
      void guiTelegram(
        `💰 <b>Đơn ${don.ma} đã thanh toán</b>\n${Number(thongTin.soTienNhan).toLocaleString('vi-VN')}đ · ${d?.khach?.ten || 'khách'}`,
      );
    }
    return ok;
  },
  onCanhBao: (cb) => {
    kho.canhBao(cb);
    void guiTelegram(`⚠️ <b>${cb.tieuDe}</b>\n${cb.chiTiet}`);
  },
  onDoiTrangThai: (huong, tt) => {
    kho.canhBao({
      khoa: `tpbank-${huong}`,
      loai: 'thanh-toan',
      mucDo: huong === 'khoa' ? 'nghiem-trong' : 'thong-tin',
      tieuDe: huong === 'khoa' ? 'Thanh toán tự KHÓA' : 'Thanh toán tự MỞ lại',
      chiTiet: huong === 'khoa'
        ? `Health probe lỗi ${tt.loiLienTiep} lần liên tiếp: ${tt.loiCuoi ?? ''}`
        : `Health probe trả 200 ${tt.thanhCongLienTiep} lần liên tiếp.`,
    });
    void guiTelegram(
      huong === 'khoa'
        ? `🔴 <b>Thanh toán đã KHÓA</b> — API ngân hàng lỗi ${tt.loiLienTiep} lần liên tiếp.\n${tt.loiCuoi ?? ''}`
        : '🟢 <b>Thanh toán đã MỞ lại</b> — API ngân hàng trả 200 liên tiếp.',
    );
  },
});

giaoHang.batDau();

// Mẫu nghe thử: sinh một lần mỗi giọng rồi giữ trên đĩa. Khách bấm thử nhiều
// lần không tốn thêm tiền, và mẫu sống qua restart.
const mauGiong = taoKhoMau({
  thuMuc: path.join(THU_MUC_KET_QUA, 'mau-giong'),
  nhaCungCap,
  log: console,
});

const router = taoRouter({
  goc,
  cfg,
  danhMuc,
  kho,
  adminAuth,
  khachAuth,
  thanhToan,
  giaoHang,
  nhaCungCap,
  license: { priv, pub: pubPem },
  bamIp: (ip) => bamIp(ip, cfg.phienSecret),
  tpbank,
  thuMucKetQua: THU_MUC_KET_QUA,
  mauGiong,
});

const server = cfg.tlsCert && cfg.tlsKey
  ? https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey) }, xuLy)
  : http.createServer(xuLy);

export function xuLy(req, res) {
  router(req, res).catch((e) => {
    console.error('[http] lỗi không bắt:', e);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ loi: 'Lỗi máy chủ.' }));
    } else {
      res.end();
    }
  });
}

// Trình duyệt tự nâng lên HTTPS với một số tên miền, và gõ tay "https://localhost"
// là chuyện thường. Cổng này KHÔNG nói TLS, nên handshake chết với EPROTO và
// trình duyệt chỉ hiện "refused to connect" — không manh mối nào. Bắt lỗi socket
// để trả một câu giải thích đọc được bằng curl, và để log không đầy stack trace.
server.on('clientError', (err, socket) => {
  if (!socket.writable) return socket.destroy();
  const laTls = err?.code === 'ECONNRESET' || /SSL|TLS|wrong version|unknown protocol/i.test(err?.message ?? '');
  const noiDung = laTls
    ? 'Đây là cổng HTTP, không phải HTTPS. Mở http://<host>:<cổng> — bỏ chữ "s".\n'
    : 'Yêu cầu không hợp lệ.\n';
  socket.end(`HTTP/1.1 400 Bad Request\r\nContent-Type: text/plain; charset=utf-8\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(noiDung)}\r\n\r\n${noiDung}`);
});

server.on('error', (e) => {
  if (e?.code === 'EADDRINUSE') {
    console.error(`\n[X] Cổng ${cfg.cong} đang bị chương trình khác chiếm.`);
    console.error(`    Xem ai giữ: netstat -ano | findstr :${cfg.cong}`);
    console.error('    Đổi cổng:   $env:PORT=9000; node server.mjs');
    process.exit(1);
  }
  if (e?.code === 'EACCES') {
    console.error(`\n[X] Không có quyền mở cổng ${cfg.cong}. Dùng cổng > 1024.`);
    process.exit(1);
  }
  console.error('[X] Lỗi khởi động:', e);
  process.exit(1);
});

// Chỉ tự mở cổng khi được chạy TRỰC TIẾP (`node server.mjs`). Khi server.js của
// ostudio.io.vn import file này làm thư viện, nó tự quản cổng — nếu ở đây cũng
// listen thì hai cái tranh nhau một cổng và cái sau chết.
const laChayTrucTiep = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (laChayTrucTiep) server.listen(cfg.cong, () => {
  // In rõ nhà cung cấp NÀO đã nối: OVoice và OVeo3 hỏng độc lập, nên "đã nối
  // nhà cung cấp" là câu trả lời vô nghĩa nếu không nói cái nào.
  function motaNhaCungCap() {
    if (nhaCungCap.ten === 'mock') return 'mock (chưa nối thật)';
    const c = cauHinhNhaCungCap(process.env).nhaCungCap;
    const phan = Object.entries(c).map(([k, v]) => `${v.ten} ${v.bat ? '✓' : '—'}`);
    return phan.join(' · ');
  }

  const diaChi = Object.values(os.networkInterfaces())
    .flat()
    .find((x) => x && x.family === 'IPv4' && !x.internal)?.address;
  const dong = [
    `OWay chạy tại ${cfg.mien}`,
    `  mở ${cfg.tlsCert ? 'https' : 'http'}://localhost:${cfg.cong}   ← ${cfg.tlsCert ? 'TLS bật' : 'KHÔNG dùng https, cổng này không có TLS'}`,
    ...(diaChi ? [`  từ máy khác trong LAN: http://${diaChi}:${cfg.cong}`] : []),
    `  cổng ${cfg.cong} · dữ liệu ${thuMucDuLieu}`,
    `  cấu hình ${envNap.tep ? `.env (${envNap.daNap} biến)` : 'chỉ env — chưa có .env'}`,
    `  shop ${cfg.moBan ? 'MỞ' : 'ĐÓNG'} · thanh toán ${tpbank.checkoutEnabled && !cfg.khoaThanhToanTay ? 'BẬT' : 'TẮT'}`,
    `  tiền tố ${tpbank.tienTo} · TPBank ${tpbank.bankBin}/${tpbank.soTaiKhoan || '(chưa đặt STK)'}`,
    `  nhà cung cấp ${motaNhaCungCap()}`,
    `  license ${priv ? 'có khoá ký' : 'THIẾU KHOÁ KÝ'}`,
    `  admin ${adminAuth.bat ? `bật (${adminAuth.coGoogle ? 'google' : ''}${adminAuth.coGoogle && adminAuth.coMatKhau ? '+' : ''}${adminAuth.coMatKhau ? 'mật khẩu' : ''})` : 'TẮT — thiếu OWAY_SESSION_SECRET hoặc cách đăng nhập'}`,
  ];
  console.log(dong.join('\n'));
  if (tpbank.apiUrlSai) console.warn('  ⚠ THUEAPIBANK_API_URL không phải HTTPS hợp lệ — đối soát tự động TẮT');
  if (!tpbank.tienTo) console.warn('  ⚠ thiếu tiền tố OW');
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log(`\n[server] ${sig} — dừng`);
    thanhToan.stop();
    giaoHang.dung();
    server.close(() => {
      try { kho.saoLuu(); } catch {}
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
