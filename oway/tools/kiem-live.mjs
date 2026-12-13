#!/usr/bin/env node
// Kiểm trước khi bật live: đọc FEED THẬT của TPBank và xác nhận cô lập tiền tố.
//
// In ra: HTTP, số giao dịch, số giao dịch khớp tiền tố của mình, và số giao dịch
// thuộc từng dự án khác đang dùng chung tài khoản. KHÔNG in URL, KHÔNG in nội
// dung/nội dung giao dịch của khách — chỉ số đếm.
//
//   node tools/kiem-live.mjs            # chỉ đọc, không ghi gì
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { napEnv } from '../lib/nap-env.mjs';
import { thueApiBankConfig, layGiaoDich, bocDon, anUrl } from '../lib/thueapibank.mjs';
import { taoChuoiVietQR, kiemChuoiVietQR } from '../lib/vietqr.mjs';

napEnv(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));

const cfg = thueApiBankConfig(process.env);
const duong = '='.repeat(58);

console.log(duong);
console.log('OWay — kiểm trước khi bật live');
console.log(duong);

if (!cfg.checkoutEnabled) {
  console.log('✗ Chưa đủ cấu hình để bán hàng.');
  if (!cfg.soTaiKhoan) console.log('  · thiếu THUEAPIBANK_ACCOUNT_NO');
  if (!/^\d{6}$/.test(cfg.bankBin)) console.log('  · THUEAPIBANK_BANK_BIN phải là 6 chữ số');
  if (!cfg.apiUrl) console.log(`  · THUEAPIBANK_API_URL trống hoặc không phải HTTPS hợp lệ${cfg.apiUrlSai ? ' (đã đặt nhưng sai)' : ''}`);
  process.exit(1);
}

console.log(`Tiền tố        ${cfg.tienTo}`);
console.log(`Ngân hàng      TPBank · BIN ${cfg.bankBin} · STK ${cfg.soTaiKhoan}`);
console.log(`Chủ tài khoản  ${cfg.chuTaiKhoan || '(chưa đặt)'}`);
console.log(`Chu kỳ         đối soát ${cfg.pollMs}ms · health ${cfg.healthMs}ms`);
console.log('');

// 1) QR tự dựng phải qua kiểm CRC và mang đúng nội dung.
const tt = taoChuoiVietQR({ bin: cfg.bankBin, soTaiKhoan: cfg.soTaiKhoan, soTien: 15000, noiDung: `${cfg.tienTo}20000001` });
const qrKiem = kiemChuoiVietQR(tt);
console.log(qrKiem.ok ? '✓ QR: CRC hợp lệ, cấu trúc EMVCo đúng' : `✗ QR: ${qrKiem.lyDo}`);

// 2) Đọc feed thật.
let resp;
try {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  resp = await fetch(cfg.apiUrl, { headers: { Accept: 'application/json' }, signal: ctrl.signal }).finally(() => clearTimeout(timer));
} catch (e) {
  console.log(`✗ Không gọi được API ngân hàng: ${anUrl(e?.message || e, cfg.apiUrl)}`);
  process.exit(1);
}

console.log(`HTTP           ${resp.status}`);
const text = await resp.text();
let payload = null;
try {
  payload = JSON.parse(text);
} catch {
  console.log('✗ Payload không phải JSON.');
  process.exit(1);
}

if (String(payload?.status ?? '').toLowerCase() === 'error') {
  console.log(`✗ API báo lỗi: ${payload?.msg ?? '(không có msg)'}`);
  process.exit(1);
}
if (!resp.ok) {
  console.log(`✗ HTTP ${resp.status} — đối soát tự động sẽ tự khoá thanh toán.`);
  process.exit(1);
}

const txs = layGiaoDich(payload);
console.log(`Giao dịch      ${txs.length}`);

// 3) Cô lập tiền tố trên feed thật.
const cuaMinh = [];
const cuaDuAnKhac = new Map();
for (const tx of txs) {
  const kq = bocDon(tx.description, cfg.tienTo);
  if (kq.ma) {
    cuaMinh.push({ ma: kq.ma, soTien: tx.amount, type: tx.type, maGiaoDich: tx.maGiaoDich });
    continue;
  }
  for (const khac of ['OD', 'OVE', 'OVC', 'OSB', 'OZ']) {
    if (bocDon(tx.description, khac).ma) cuaDuAnKhac.set(khac, (cuaDuAnKhac.get(khac) ?? 0) + 1);
  }
}

console.log(`Khớp ${cfg.tienTo}        ${cuaMinh.length}`);
for (const [khac, dem] of cuaDuAnKhac) console.log(`  dự án khác ${khac}: ${dem} giao dịch (bị bỏ qua)`);

// 4) Phát hiện bất thường: một nội dung mang cả mã của mình và của dự án khác.
let xungDot = 0;
for (const tx of txs) {
  if (!bocDon(tx.description, cfg.tienTo).ma) continue;
  for (const khac of ['OD', 'OVE', 'OVC', 'OSB', 'OZ']) {
    if (bocDon(tx.description, khac).ma) xungDot++;
  }
}
if (xungDot) console.log(`⚠ ${xungDot} giao dịch mang cả mã ${cfg.tienTo} và mã dự án khác — kiểm tay.`);

const tongVao = txs.filter((t) => t.type === 'IN').length;
const tongRa = txs.filter((t) => t.type === 'OUT').length;
console.log(`Chiều          ${tongVao} vào · ${tongRa} ra`);
console.log(duong);
console.log(cuaMinh.length === 0
  ? '✓ Cô lập: chưa có giao dịch nào mang tiền tố của OWay — sạch.'
  : `✓ Cô lập: ${cuaMinh.length} giao dịch thuộc OWay (không lẫn dự án khác ở trên).`);
console.log('Không in URL, không in nội dung giao dịch của khách.');
