#!/usr/bin/env node
// So bộ mã hoá QR của OWay với một thư viện tham chiếu độc lập, từng module.
//
// Vì sao: một QR sai một module ở vùng định dạng vẫn "trông giống QR" và vẫn
// qua mắt người, nhưng app ngân hàng đọc sai hoặc không đọc được — khách chuyển
// tiền vào đơn không tồn tại. Test đơn vị chỉ kiểm được cấu trúc; phép so này
// kiểm được đúng chuỗi byte mà máy quét thấy.
//
// Cần một bản `qrcode` (npm) trên máy. Không có thì bỏ qua, không fail:
//
//   node tools/kiem-qr.mjs "D:\duong\dan\node_modules\qrcode"
//
// Ép cả hai bên dùng BYTE mode, nếu không thư viện tham chiếu sẽ chọn
// alphanumeric cho chuỗi toàn chữ in hoa và phép so vô nghĩa.
import { createRequire } from 'node:module';
import path from 'node:path';
import { taoMaTran, sucChua } from '../lib/qr.mjs';
import { taoChuoiVietQR } from '../lib/vietqr.mjs';

const qrPkg = process.argv[2];
if (!qrPkg) {
  console.log('Bỏ qua: cần đường dẫn tới node_modules/qrcode. Ví dụ:');
  console.log('  node tools/kiem-qr.mjs "D:\\!tudongdangbai\\oauto-license-server\\node_modules\\qrcode"');
  process.exit(0);
}

let QRCode;
try {
  QRCode = createRequire(path.join(qrPkg, 'index.js'))(qrPkg);
} catch (e) {
  console.log(`Bỏ qua: không nạp được thư viện tham chiếu (${e.message}).`);
  process.exit(0);
}

const cases = [
  'OW20000001',
  taoChuoiVietQR({ bin: '970423', soTaiKhoan: '10006020404', soTien: 1500000, noiDung: 'OW20000001' }),
  taoChuoiVietQR({ bin: '970423', soTaiKhoan: '10006020404', soTien: 899000, noiDung: 'OW20000001' }),
];
for (const len of [8, 20, 40, 60, 90, 120, 160, 200, 260, 320, 380, 420, 480, 540, 600, 640]) {
  let v = 1;
  while (v <= 20 && len > sucChua(v)) v++;
  if (v > 20) continue;
  cases.push({ text: 'a1'.repeat(Math.ceil(len / 2)).slice(0, len), v });
}

let sai = 0;
let kiem = 0;
for (const c of cases) {
  const text = typeof c === 'string' ? c : c.text;
  const forceV = typeof c === 'string' ? null : c.v;
  for (let mask = 0; mask < 8; mask++) {
    const mine = taoMaTran(text, { version: forceV, mask });
    const version = (mine.length - 17) / 4;
    const ref = QRCode.create([{ data: text, mode: 'byte' }], {
      errorCorrectionLevel: 'M',
      version,
      maskPattern: mask,
    });
    const size = ref.modules.size;
    if (size !== mine.length) {
      console.log(`SAI kích thước: ${text.length} byte, v${version}, mask ${mask}: ${mine.length} vs ${size}`);
      sai++;
      continue;
    }
    let lech = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!!ref.modules.get(y, x) !== !!mine[y][x]) lech++;
      }
    }
    if (lech) {
      console.log(`SAI ${lech} module: ${text.length} byte, v${version}, mask ${mask}`);
      sai++;
    }
    kiem++;
  }
}

console.log(sai === 0
  ? `OK — ${kiem} cặp (version, mask) trùng khớp từng module với thư viện tham chiếu.`
  : `HỎNG — ${sai} cặp lệch.`);
process.exit(sai ? 1 : 0);
