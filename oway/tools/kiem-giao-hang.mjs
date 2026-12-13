// Đầu-cuối: đơn thật → tiền vào → tự giao qua OVoice/OVeo3 giả lập.
// Hai nhà cung cấp giả chạy trên loopback, mỗi cái trả kết quả riêng để biết
// đơn được định tuyến đúng chỗ.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';

const GOC = 'D:/subai/ostudio-landing-deploy/oway';
const PORT = 8981;
const PORT_VOICE = 8982;
const PORT_VEO = 8983;
const PORT_BANK = 8984;
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = path.join(process.env.TEMP || '/tmp', 'oway-ncc-' + Date.now());

let dat = 0;
let hong = 0;
const kiem = (t, ok, ct = '') => {
  if (ok) { dat++; console.log(`  OK   ${t}`); } else { hong++; console.log(`  HONG ${t}${ct ? ' — ' + ct : ''}`); }
};
const cho = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(DIR, { recursive: true });

// ── Hai nhà cung cấp giả ──
const nhanViec = { OVoice: [], OVeo3: [] };
function dungNcc(ten, port, nhan) {
  const viec = new Map();
  const s = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const doc = () => new Promise((r) => {
      let b = '';
      req.on('data', (c) => (b += c));
      req.on('end', () => r(b ? JSON.parse(b) : {}));
    });

    if (req.method === 'POST' && url.pathname === '/jobs') {
      const body = await doc();
      nhanViec[ten].push(body);
      const id = `${ten}-${body.orderCode}-${Date.now()}`;
      viec.set(id, 1);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ id }));
    }
    const m = /^\/jobs\/(.+)$/.exec(url.pathname);
    if (req.method === 'GET' && m) {
      const id = decodeURIComponent(m[1]);
      const lan = (viec.get(id) ?? 0) + 1;
      viec.set(id, lan);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (lan < 2) return res.end(JSON.stringify({ status: 'running' }));
      return res.end(JSON.stringify({ status: 'done', result: [`https://cdn.example/${ten}/${id}.mp4`] }));
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((r) => s.listen(port, '127.0.0.1', () => r(s)));
}

// ── Feed ngân hàng giả ──
let giaoDich = [];
const bank = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'success', msg: 'ok', transactions: giaoDich }));
});
await new Promise((r) => bank.listen(PORT_BANK, '127.0.0.1', r));

const sVoice = await dungNcc('OVoice', PORT_VOICE);
const sVeo = await dungNcc('OVeo3', PORT_VEO);

// ── Shop thật ──
const con = spawn(process.execPath, ['server.mjs'], {
  cwd: GOC,
  env: {
    ...process.env,
    PORT: String(PORT),
    OWAY_DATA_DIR: DIR,
    OWAY_STORE_OPEN: 'true',
    OWAY_PROVIDER: 'that',
    OVOICE_URL: `http://127.0.0.1:${PORT_VOICE}`,
    OVOICE_KEY: 'k-voice',
    OVEO3_URL: `http://127.0.0.1:${PORT_VEO}`,
    OVEO3_KEY: 'k-veo',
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
  if (!len) { console.log('server không lên:\n' + log.slice(-1500)); con.kill(); process.exitCode = 1; }

  console.log('1) Banner báo nhà cung cấp nào đã nối');
  {
    kiem('OVoice ✓', /OVoice ✓/.test(log), log.match(/nhà cung cấp.*/)?.[0] ?? '');
    kiem('OVeo3 ✓', /OVeo3 ✓/.test(log));
  }

  console.log('\n2) Đơn VIDEO → đi OVeo3, KHÔNG đi OVoice');
  {
    const r = await fetch(BASE + '/api/don', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mon: [{ id: 'video-tu-chu', soLuong: 1 }], khach: { ten: 'Khach Video', lienHe: 'v@example.com' } }),
    });
    const j = await r.json();
    kiem('tạo đơn được', Boolean(j.ma), JSON.stringify(j).slice(0, 100));

    // Tiền vào: nội dung đúng tiền tố + mã đơn
    giaoDich = [{
      transactionID: 'tx-v-1', amount: '15000',
      description: 'OW' + String(j.ma).replace(/^OW/, ''),
      type: 'IN', transactionDate: null,
    }];
    let xong = false;
    for (let i = 0; i < 30; i++) {
      await cho(1000);
      const d = docKho().don?.[j.ma];
      if (d && ['da-giao', 'dang-giao', 'cho-giao'].includes(d.trangThai)) { xong = true; break; }
    }
    kiem('đơn được xử lý sau khi tiền vào', xong);
    kiem('OVeo3 nhận việc video', nhanViec.OVeo3.length === 1, String(nhanViec.OVeo3.length));
    kiem('OVoice KHÔNG nhận việc nào', nhanViec.OVoice.length === 0, String(nhanViec.OVoice.length));
    if (nhanViec.OVeo3[0]) {
      kiem('gửi đúng kind=video', nhanViec.OVeo3[0].kind === 'video', nhanViec.OVeo3[0].kind);
      kiem('gửi đúng mã đơn', nhanViec.OVeo3[0].orderCode === j.ma, nhanViec.OVeo3[0].orderCode);
    }
  }

  console.log('\n3) Đơn GIỌNG NÓI → đi OVoice, KHÔNG đi OVeo3');
  {
    const truocVeo = nhanViec.OVeo3.length;
    const r = await fetch(BASE + '/api/don', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mon: [{ id: 'giong-doc-tts', soLuong: 1 }], khach: { ten: 'Khach TTS', lienHe: 't@example.com' } }),
    });
    const j = await r.json();
    kiem('tạo được đơn TTS', Boolean(j.ma), JSON.stringify(j).slice(0, 120));
    giaoDich = [{
      transactionID: 'tx-t-1', amount: '39000',
      description: 'OW' + String(j.ma).replace(/^OW/, ''),
      type: 'IN', transactionDate: null,
    }];
    for (let i = 0; i < 30; i++) {
      await cho(1000);
      const d = docKho().don?.[j.ma];
      if (d && ['da-giao', 'dang-giao', 'cho-giao'].includes(d.trangThai)) break;
    }
    kiem('OVoice nhận việc tts', nhanViec.OVoice.length === 1, String(nhanViec.OVoice.length));
    kiem('OVeo3 KHÔNG nhận thêm', nhanViec.OVeo3.length === truocVeo, String(nhanViec.OVeo3.length));
    if (nhanViec.OVoice[0]) {
      kiem('gửi đúng kind=tts', nhanViec.OVoice[0].kind === 'tts', nhanViec.OVoice[0].kind);
    }
  }

  console.log('\n4) Đơn ẢNH (chưa nối nhà cung cấp) → chờ giao tay, KHÔNG làm hỏng đơn');
  {
    const r = await fetch(BASE + '/api/don', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mon: [{ id: 'nang-cap-anh', soLuong: 1 }], khach: { ten: 'Khach Anh', lienHe: 'a@example.com' } }),
    });
    const j = await r.json();
    giaoDich = [{
      transactionID: 'tx-a-1', amount: '25000',
      description: 'OW' + String(j.ma).replace(/^OW/, ''),
      type: 'IN', transactionDate: null,
    }];
    let d = null;
    for (let i = 0; i < 30; i++) {
      await cho(1000);
      d = docKho().don?.[j.ma];
      if (d && ['cho-giao', 'dang-giao', 'da-giao'].includes(d.trangThai)) break;
    }
    kiem('đơn chuyển sang chờ giao', d?.trangThai === 'cho-giao', String(d?.trangThai));
    kiem('có ghi lý do rõ ràng', /chưa nối nhà cung cấp/i.test(d?.loiGiao ?? ''), String(d?.loiGiao));
    kiem('tiền vẫn được ghi nhận', Boolean(d?.daTraLuc));
  }

  console.log(`\nKết quả: ${dat} đạt · ${hong} hỏng`);
} catch (e) {
  console.error('LOI:', e);
  hong++;
} finally {
  con.kill();
  sVoice.close();
  sVeo.close();
  bank.close();
  await cho(500);
  fs.rmSync(DIR, { recursive: true, force: true });
  process.exitCode = hong ? 1 : 0;
}
