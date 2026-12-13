#!/usr/bin/env node
// Sinh cặp khoá Ed25519 cho license, một lần cho mỗi shop.
//
// Khoá riêng in ra màn hình kèm dạng một dòng để dán vào OWAY_LICENSE_PRIVATE_KEY.
// Khoá công khai dán vào app khách (nhúng sẵn) để app tự kiểm key offline.
//
//   node tools/tao-khoa.mjs            # in ra
//   node tools/tao-khoa.mjs --ghi      # ghi license-private.pem (đã nằm trong .gitignore)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ghi = process.argv.includes('--ghi');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

const pub = publicKey.toString();
const privMotDong = privateKey.toString().replace(/\n/g, '\\n');

console.log('=== KHOÁ CÔNG KHAI (nhúng vào app khách) ===');
console.log(pub);
console.log('=== KHOÁ RIÊNG (OWAY_LICENSE_PRIVATE_KEY, một dòng) ===');
console.log(privMotDong);

if (ghi) {
  const goc = path.dirname(fileURLToPath(import.meta.url));
  const tep = path.join(goc, '..', 'license-private.pem');
  if (fs.existsSync(tep)) {
    console.error(`\nĐÃ CÓ ${tep} — không ghi đè. Xoá tay nếu thật muốn tạo khoá mới (mọi key đã phát sẽ vô hiệu).`);
    process.exit(1);
  }
  fs.writeFileSync(tep, privateKey, { mode: 0o600 });
  console.log(`\nĐã ghi ${tep}`);
  console.log('Nạp vào tiến trình: đặt OWAY_LICENSE_PRIVATE_KEY = nội dung một dòng ở trên.');
}
