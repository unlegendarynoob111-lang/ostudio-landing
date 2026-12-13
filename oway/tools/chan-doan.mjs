#!/usr/bin/env node
// Chẩn đoán một phát: in ra mọi thứ cần để biết vì sao trang không mở được.
//
// Chỉ ĐỌC và gọi thử endpoint nội bộ trên localhost. Không gửi gì ra ngoài,
// không in token/URL ngân hàng.
//
//   node tools/chan-doan.mjs            # kiểm cổng trong .env / 8800
//   node tools/chan-doan.mjs 9000       # kiểm cổng cụ thể
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { napEnv } from '../lib/nap-env.mjs';

const goc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envNap = napEnv(goc);

const dong = (s = '') => console.log(s);
const duong = '─'.repeat(60);

dong(duong);
dong('OWay — chẩn đoán');
dong(duong);

// ---- 1. Môi trường ----
dong(`Node        ${process.version}  ${Number(process.versions.node.split('.')[0]) >= 20 ? '✓' : '✗ cần ≥ 20'}`);
dong(`Thư mục     ${goc}`);
dong(`.env        ${envNap.tep ? `có (${envNap.daNap} biến)` : 'KHÔNG có — chạy: copy .env.example .env'}`);
dong(`Máy         ${process.platform} ${process.arch}`);

// ---- 2. Tệp bắt buộc ----
const canCo = [
  'server.mjs', 'catalog.json', 'package.json',
  'lib/routes.mjs', 'lib/thueapibank.mjs', 'lib/vietqr.mjs', 'lib/qr.mjs',
  'public/index.html', 'public/app.js', 'public/style.css', 'public/admin.html',
];
let thieu = 0;
for (const t of canCo) {
  const p = path.join(goc, t);
  const ok = fs.existsSync(p);
  if (!ok) thieu++;
  if (!ok) dong(`  ✗ THIẾU ${t}`);
}
dong(`Tệp nguồn   ${thieu === 0 ? '✓ đủ' : `✗ thiếu ${thieu} tệp`}`);

// ---- 3. Cổng ----
const cong = Number(process.argv[2] ?? process.env.PORT ?? 8800);
dong(`Cổng kiểm   ${cong}`);

function kiemCong(c) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host: '127.0.0.1', port: c });
    s.setTimeout(1500);
    s.on('connect', () => { s.destroy(); resolve(true); });
    s.on('timeout', () => { s.destroy(); resolve(false); });
    s.on('error', () => resolve(false));
  });
}

const dangMo = await kiemCong(cong);
dong(`Cổng ${cong}   ${dangMo ? '✓ đang có chương trình lắng nghe' : '✗ KHÔNG có gì lắng nghe → server chưa chạy'}`);

// ---- 4. Gọi thử endpoint ----
if (dangMo) {
  const goc2 = `http://localhost:${cong}`;
  const thu = [
    ['/healthz', (t) => t.includes('"ok"')],
    ['/', (t) => t.includes('OWay')],
    ['/style.css', (t) => t.includes('--bg')],
    ['/app.js', (t) => t.includes('taiHang')],
    ['/api/hang', (t) => t.includes('sanPham')],
    ['/api/cau-hinh', (t) => t.includes('thanhToan')],
    ['/admin', (t) => t.includes('Quản trị')],
  ];
  dong('');
  dong('Endpoint');
  for (const [p, kiem] of thu) {
    try {
      const r = await fetch(goc2 + p, { signal: AbortSignal.timeout(4000) });
      const t = await r.text();
      const ok = r.ok && kiem(t);
      dong(`  ${ok ? '✓' : '✗'} ${String(r.status).padEnd(3)} ${p.padEnd(16)} ${ok ? '' : 'nội dung không như mong đợi'}`);
    } catch (e) {
      dong(`  ✗ --- ${p.padEnd(16)} ${e?.message || e}`);
    }
  }

  // Trạng thái bán hàng thật.
  try {
    const c = await fetch(`${goc2}/api/cau-hinh`).then((r) => r.json());
    dong('');
    dong('Bán hàng');
    dong(`  shop mở          ${c.moBan ? 'có' : 'KHÔNG (OWAY_STORE_OPEN=false)'}`);
    dong(`  nhận chuyển khoản ${c.thanhToan?.bat ? 'BẬT' : 'TẮT'}`);
    if (!c.thanhToan?.bat) {
      if (!c.thanhToan?.soTaiKhoan) dong('    · thiếu THUEAPIBANK_ACCOUNT_NO');
      if (!c.thanhToan?.bin) dong('    · thiếu THUEAPIBANK_BANK_BIN');
      if (!process.env.THUEAPIBANK_API_URL) dong('    · thiếu THUEAPIBANK_API_URL → không đối soát được, nên không bán');
      if (c.thanhToan?.khoa) dong('    · đang bị khoá (health lỗi hoặc PAYMENT_LOCKED=1)');
    }
  } catch {}
}

// ---- 5. Kết luận ----
dong('');
dong(duong);
if (!dangMo) {
  dong('KẾT LUẬN: server chưa chạy trên cổng này.');
  dong('');
  dong('  Chạy:');
  dong('    cd "' + goc + '"');
  dong('    .\\start.bat');
  dong('');
  dong('  Rồi mở đúng địa chỉ server in ra ở dòng thứ hai (http://localhost:<cổng>).');
  dong('  KHÔNG dùng https, KHÔNG mở tệp public/index.html trực tiếp.');
} else {
  dong('KẾT LUẬN: server đang chạy và phục vụ được.');
  dong('');
  dong(`  Mở: http://localhost:${cong}`);
  dong('  Nếu trình duyệt vẫn trắng: Ctrl+Shift+R (bỏ cache), rồi F12 → tab Console.');
}
dong(duong);
