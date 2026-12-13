// Ghi cấu hình vận hành vào .env — chỉ MỘT lần, khi bàn giao.
// Không in secret ra màn hình; chỉ in tên khoá đã đặt.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const goc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tepEnv = path.join(goc, '.env');

const API_URL = 'https://thueapibank.vn/openapitpbankv2/0b10421654b91b3644bc055d8a31f14f38097b4df9df08aea45d28eb578cc04d';

// ---- Khoá license ----
const tepPriv = path.join(goc, 'license-private.pem');
const tepPub = path.join(goc, 'license-public.pem');
let privPem;
if (fs.existsSync(tepPriv)) {
  privPem = fs.readFileSync(tepPriv, 'utf8');
} else {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  privPem = privateKey;
  fs.writeFileSync(tepPriv, privateKey, { mode: 0o600 });
  fs.writeFileSync(tepPub, publicKey);
}
if (!fs.existsSync(tepPub)) {
  fs.writeFileSync(tepPub, crypto.createPublicKey(privPem).export({ type: 'spki', format: 'pem' }));
}
const pubPem = fs.readFileSync(tepPub, 'utf8');

// ---- Đọc .env hiện tại thành map ----
const raw = fs.existsSync(tepEnv) ? fs.readFileSync(tepEnv, 'utf8') : '';
const dongGoc = raw.split(/\r?\n/);
const map = new Map();
for (const d of dongGoc) {
  const i = d.indexOf('=');
  if (i > 0 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(d.slice(0, i).trim())) {
    map.set(d.slice(0, i).trim(), d.slice(i + 1));
  }
}

const matKhauQuanTri = map.get('OWAY_ADMIN_PASSWORD') && map.get('OWAY_ADMIN_PASSWORD').length >= 8
  ? map.get('OWAY_ADMIN_PASSWORD')
  : crypto.randomBytes(9).toString('base64url');
const phienSecret = map.get('OWAY_SESSION_SECRET') && map.get('OWAY_SESSION_SECRET').length >= 24
  ? map.get('OWAY_SESSION_SECRET')
  : crypto.randomBytes(32).toString('hex');

const dat = {
  PORT: '8800',
  OWAY_MIEN: '',
  OWAY_TEN: 'OWay',
  OWAY_STORE_OPEN: 'true',
  OWAY_DATA_DIR: 'data',
  OWAY_SESSION_SECRET: phienSecret,
  OWAY_ADMIN_HOST: '',
  OWAY_ADMIN_PASSWORD: matKhauQuanTri,
  THUEAPIBANK_PRIMARY: '1',
  THUEAPIBANK_BANK_BIN: '970423',
  THUEAPIBANK_ACCOUNT_NO: '10006020404',
  THUEAPIBANK_ACCOUNT_NAME: 'NGUYEN TRANG DUNG',
  THUEAPIBANK_API_URL: API_URL,
  THUEAPIBANK_PREFIX: 'OW',
  THUEAPIBANK_POLL_MS: '8000',
  THUEAPIBANK_HEALTH_MS: '5000',
  PAYMENT_LOCKED: '0',
  OWAY_PROVIDER: 'mock',
  OWAY_LICENSE_PRIVATE_KEY: privPem.trim().replace(/\n/g, '\\n'),
  OWAY_LICENSE_PUBLIC_KEY: pubPem.trim().replace(/\n/g, '\\n'),
  OWAY_SERIAL_START: '20000001',
  OWAY_LIMIT_TAO_DON: '8',
};

for (const [k, v] of Object.entries(dat)) map.set(k, v);

const noiDung =
  '# OWay — cấu hình vận hành. Sinh bởi tools/cau-hinh-lan-dau.mjs.\n' +
  '# Tệp này chứa secret: KHÔNG commit (đã nằm trong .gitignore).\n' +
  [...map.entries()].map(([k, v]) => `${k}=${v}`).join('\n') + '\n';
fs.writeFileSync(tepEnv, noiDung, 'utf8');

console.log('Đã ghi .env với các khoá:');
for (const k of Object.keys(dat)) console.log('  ·', k);
console.log('\nMật khẩu quản trị:', matKhauQuanTri);
console.log('Khoá công khai license (để nhúng vào app khách):');
console.log(pubPem.trim());
console.log('\nĐã ghi license-private.pem (0600) và license-public.pem');
