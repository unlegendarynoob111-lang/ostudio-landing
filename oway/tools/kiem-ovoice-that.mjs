// Đầu-cuối với OVOICE THẬT: đơn TTS → tiền vào → gọi gate.ovoice.app → ra MP3.
// Không giả lập nhà cung cấp: đây là lần chạy thật, mất tiền thật của tài khoản.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';

const GOC = 'D:/subai/ostudio-landing-deploy/oway';
const PORT = 8991;
const PORT_BANK = 8992;
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = path.join(process.env.TEMP || '/tmp', 'oway-ov-' + Date.now());
const KEY = 'sk-kf96rJjcAHjvhWAwm1afqljTjIE0ILntJ7Cfa9_jNAQ';

let dat = 0, hong = 0;
const kiem = (t, ok, ct = '') => {
  if (ok) { dat++; console.log(`  OK   ${t}`); } else { hong++; console.log(`  HONG ${t}${ct ? ' — ' + ct : ''}`); }
};
const cho = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(DIR, { recursive: true });

// Feed ngân hàng giả (thanh toán vẫn kiểm bằng đường thật được, nhưng đỡ tốn)
let giaoDich = [];
const bank = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'success', msg: 'ok', transactions: giaoDich }));
});
await new Promise((r) => bank.listen(PORT_BANK, '127.0.0.1', r));

const con = spawn(process.execPath, ['server.mjs'], {
  cwd: GOC,
  env: {
    ...process.env,
    PORT: String(PORT),
    OWAY_DATA_DIR: DIR,
    OWAY_STORE_OPEN: 'true',
    OWAY_PROVIDER: 'that',
    OVOICE_URL: 'https://gate.ovoice.app',
    OVOICE_KEY: KEY,
    THUEAPIBANK_PRIMARY: '1',
    THUEAPIBANK_BANK_BIN: '970423',
    THUEAPIBANK_ACCOUNT_NO: '10006020404',
    THUEAPIBANK_ACCOUNT_NAME: 'NGUYEN TRANG DUNG',
    THUEAPIBANK_API_URL: `http://127.0.0.1:${PORT_BANK}/feed`,
    THUEAPIBANK_PREFIX: 'OW',
    THUEAPIBANK_POLL_MS: '5000',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
con.stdout.on('data', (d) => { log += d.toString(); });
con.stderr.on('data', (d) => { log += d.toString(); });

const docKho = () => {
  const f = path.join(DIR, 'so.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : {};
};

try {
  let len = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) { len = true; break; } } catch {}
    await cho(250);
  }
  if (!len) { console.log('server không lên:\n' + log.slice(-1500)); process.exitCode = 1; }

  console.log('1) OVoice được nhận');
  kiem('banner báo OVoice bật', /OVoice bật/.test(log), log.match(/\[ncc\].*/)?.[0] ?? '');

  console.log('\n2) Đơn TTS → gọi OVoice thật → ra MP3');
  let ma = null;
  {
    const r = await fetch(BASE + '/api/don', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mon: [{ id: 'giong-doc-tts', soLuong: 1 }],
        khach: { ten: 'Khach TTS', lienHe: 't@example.com' },
        ghiChu: 'Xin chào, đây là bản thử giọng đọc của OStudio.',
      }),
    });
    const j = await r.json();
    ma = j.ma;
    kiem('tạo đơn được', Boolean(ma), JSON.stringify(j).slice(0, 100));

    giaoDich = [{
      transactionID: 'tx-ov-1', amount: '39000',
      description: 'OW' + String(ma).replace(/^OW/, ''), type: 'IN', transactionDate: null,
    }];

    let d = null;
    for (let i = 0; i < 40; i++) {
      await cho(1000);
      d = docKho().don?.[ma];
      if (d && ['da-giao', 'cho-giao', 'dang-giao'].includes(d.trangThai)) break;
    }
    console.log(`   trạng thái: ${d?.trangThai} · lỗi: ${d?.loiGiao ?? '(không)'}`);
    kiem('đơn đã giao xong', d?.trangThai === 'da-giao', String(d?.trangThai));

    const viec = d?.viec?.[0];
    kiem('có kết quả trả về', Boolean(viec?.ketQua?.length), JSON.stringify(viec?.ketQua ?? []));

    const url = viec?.ketQua?.[0];
    if (url) {
      kiem('kết quả là đường dẫn nội bộ /ket-qua/', String(url).startsWith('/ket-qua/'), String(url));
      // Tải qua server, phải ra file MP3 thật
      const r2 = await fetch(BASE + url);
      kiem('tải được từ shop', r2.ok, String(r2.status));
      const buf = Buffer.from(await r2.arrayBuffer());
      const laMp3 = buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33; // "ID3"
      const laMp3khung = buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
      kiem('file là MP3 thật', laMp3 || laMp3khung, `header ${buf.subarray(0, 3).toString('hex')}`);
      kiem('file có nội dung', buf.length > 5000, `${Math.round(buf.length / 1024)} KB`);
    }
  }

  console.log('\n3) Đơn video → tạo job OVoice');
  {
    const r = await fetch(BASE + '/api/don', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mon: [{ id: 'video-tu-chu', soLuong: 1 }],
        khach: { ten: 'Khach Video', lienHe: 'v@example.com' },
        ghiChu: 'a cat sitting on a wooden chair',
      }),
    });
    const j = await r.json();
    giaoDich = [{
      transactionID: 'tx-ov-2', amount: '15000',
      description: 'OW' + String(j.ma).replace(/^OW/, ''), type: 'IN', transactionDate: null,
    }];
    let d = null;
    for (let i = 0; i < 20; i++) {
      await cho(1000);
      d = docKho().don?.[j.ma];
      if (d && d.viec?.length) break;
    }
    const viec = d?.viec?.[0];
    kiem('có job id từ OVoice', Boolean(viec?.viecId) && !viec?.xong, JSON.stringify(viec ?? {}));
    console.log(`   job: ${viec?.viecId}`);
  }

  console.log(`\nKết quả: ${dat} đạt · ${hong} hỏng`);
} catch (e) {
  console.error('LOI:', e);
  hong++;
} finally {
  con.kill();
  bank.close();
  await cho(600);
  // Giữ file kết quả để kiểm, chỉ xoá kho
  try {
    for (const f of fs.readdirSync(DIR)) if (f.endsWith('.json') || f.endsWith('.jsonl')) fs.unlinkSync(path.join(DIR, f));
  } catch {}
  console.log(`Thư mục: ${DIR}`);
  process.exitCode = hong ? 1 : 0;
}
