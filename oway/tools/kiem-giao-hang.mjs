// Đầu-cuối: đơn thật → tiền vào → giao qua OVOICE giả lập đúng hình dạng thật.
//
// Vì sao vẫn dùng bản giả dù đã có gate thật: test này chạy trong CI và không
// được tiêu tiền của tài khoản thật. Bản giả mô phỏng ĐÚNG hình dạng
// gate.ovoice.app (POST /v1/audio/speech trả mp3, POST /v1/videos trả job,
// GET /v1/videos/<id> trả trạng thái, GET .../content trả mp4) — hình dạng đã
// được xác nhận bằng lần chạy thật ở tools/kiem-ovoice-that.mjs.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';

const GOC = 'D:/subai/ostudio-landing-deploy/oway';
const PORT = 8994;
const PORT_OV = 8995;
const PORT_BANK = 8996;
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = path.join(process.env.TEMP || '/tmp', 'oway-e2e-' + Date.now());

let dat = 0, hong = 0;
const kiem = (t, ok, ct = '') => {
  if (ok) { dat++; console.log(`  OK   ${t}`); } else { hong++; console.log(`  HONG ${t}${ct ? ' — ' + ct : ''}`); }
};
const cho = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(DIR, { recursive: true });

// ── OVoice giả: đúng hình dạng thật ──
const MP3 = Buffer.from('49443303000000000000', 'hex'); // "ID3" + header
const MP4 = Buffer.from('000000206674797069736f6d', 'hex'); // ftyp/isom
const nhan = { tts: [], video: [], anh: [] };
const jobs = new Map();

const ov = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const doc = () => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b ? JSON.parse(b) : {})); });

  if (req.method === 'POST' && u.pathname === '/v1/audio/speech') {
    const b = await doc();
    nhan.tts.push(b);
    res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
    return res.end(MP3);
  }
  if (req.method === 'POST' && u.pathname === '/v1/images/generations') {
    const b = await doc();
    nhan.anh.push(b);
    // Mô phỏng đúng trạng thái thật hiện nay: backend ảnh chưa bật.
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ detail: 'Dich vu tao anh chua duoc cau hinh.' }));
  }
  if (req.method === 'POST' && u.pathname === '/v1/videos') {
    const b = await doc();
    nhan.video.push(b);
    const id = 'job-' + Date.now();
    jobs.set(id, 0);
    res.writeHead(202, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ id, object: 'video', status: 'queued' }));
  }
  const m = /^\/v1\/videos\/([^/]+)(\/content)?$/.exec(u.pathname);
  if (m && req.method === 'GET') {
    const id = m[1];
    if (m[2]) { res.writeHead(200, { 'Content-Type': 'video/mp4' }); return res.end(MP4); }
    const lan = (jobs.get(id) ?? 0) + 1;
    jobs.set(id, lan);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // Lượt đầu trả `running` để kiểm được vòng poll, lượt sau `done`.
    return res.end(JSON.stringify(lan < 2
      ? { status: 'running' }
      : { status: 'done', content_url: `/v1/videos/${id}/content` }));
  }
  res.writeHead(404); res.end();
});
await new Promise((r) => ov.listen(PORT_OV, '127.0.0.1', r));

// ── Feed ngân hàng giả ──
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
    OVOICE_URL: `http://127.0.0.1:${PORT_OV}`,
    OVOICE_KEY: 'k-test',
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
const datDonVaTra = async (monId, gia, ghiChu) => {
  const r = await fetch(BASE + '/api/don', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mon: [{ id: monId, soLuong: 1 }], khach: { ten: 'Khach Test', lienHe: 'k@example.com' }, ghiChu }),
  });
  const j = await r.json();
  if (!j.ma) return { loi: j.loi };
  giaoDich = [{ transactionID: 'tx-' + j.ma, amount: String(gia), description: 'OW' + j.ma.replace(/^OW/, ''), type: 'IN', transactionDate: null }];
  // Video thật mất ~105 giây (đo trên gate), và `giao-hang` poll mỗi 3 giây tới
  // 40 lượt. Chờ đủ để job giả (2 lượt) đi hết, không chờ 2 phút thật.
  for (let i = 0; i < 60; i++) {
    await cho(1000);
    const d = docKho().don?.[j.ma];
    if (d && ['da-giao', 'cho-giao'].includes(d.trangThai)) return { ma: j.ma, don: d };
  }
  return { ma: j.ma, don: docKho().don?.[j.ma] };
};

try {
  let len = false;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) { len = true; break; } } catch {}
    await cho(250);
  }
  if (!len) { console.log('server không lên:\n' + log.slice(-1200)); process.exitCode = 1; } else {

  console.log('1) OVoice giả được nhận');
  kiem('banner báo OVoice bật', /OVoice bật/.test(log), '');

  console.log('\n2) TTS → ra file, ghi đúng nội dung + giọng khách chọn');
  {
    const kq = await datDonVaTra('giong-doc-tts', 39000, 'Xin chào thế giới');
    kiem('đơn giao xong', kq.don?.trangThai === 'da-giao', String(kq.don?.trangThai));
    const v = kq.don?.viec?.[0];
    kiem('có kết quả', Boolean(v?.ketQua?.length), JSON.stringify(v?.ketQua ?? []));
    kiem('kết quả ở /ket-qua/', String(v?.ketQua?.[0] ?? '').startsWith('/ket-qua/'), String(v?.ketQua?.[0]));
    kiem('OVoice nhận đúng input', nhan.tts[0]?.input === 'Xin chào thế giới', String(nhan.tts[0]?.input));
    kiem('dùng model tts mặc định', /^tts\//.test(String(nhan.tts[0]?.model)), String(nhan.tts[0]?.model));
    kiem('gửi giọng mặc định của món', Boolean(nhan.tts[0]?.voice), String(nhan.tts[0]?.voice));
    // Tải file qua shop
    const f = await fetch(BASE + v.ketQua[0]);
    const buf = Buffer.from(await f.arrayBuffer());
    kiem('tải được file thật', f.ok && buf.length > 0, `${buf.length} byte`);
  }

  console.log('\n3) Video → tạo job, poll, tải mp4');
  {
    const kq = await datDonVaTra('video-tu-chu', 15000, 'a cat on a chair');
    kiem('OVoice nhận job video', nhan.video.length === 1, String(nhan.video.length));
    kiem('gửi đúng model video', /^video\//.test(String(nhan.video[0]?.model)), String(nhan.video[0]?.model));
    kiem('gửi đúng prompt', nhan.video[0]?.prompt === 'a cat on a chair', String(nhan.video[0]?.prompt));
    kiem('duration được kẹp 4–60', (() => { const d = Number(nhan.video[0]?.duration); return !d || (d >= 4 && d <= 60); })(), String(nhan.video[0]?.duration));
    kiem('đơn giao xong', kq.don?.trangThai === 'da-giao', `${kq.don?.trangThai} · ${(log.match(/\[giao\].*/g) ?? []).slice(-2).join(' | ')}`);
  }

  console.log('\n4) Ảnh: gate trả 503 → đơn chờ giao tay, KHÔNG báo thành công giả');
  {
    const kq = await datDonVaTra('nang-cap-anh', 25000, 'a red apple');
    kiem('đơn không bị coi là đã giao', kq.don?.trangThai !== 'da-giao', String(kq.don?.trangThai));
    kiem('ghi lý do rõ ràng', /chưa mở|chưa cấu hình|503/i.test(kq.don?.loiGiao ?? ''), String(kq.don?.loiGiao));
    kiem('tiền vẫn ghi nhận', Boolean(kq.don?.daTraLuc));
  }

  console.log(`\nKết quả: ${dat} đạt · ${hong} hỏng`);
  }
} catch (e) {
  console.error('LOI:', e);
  hong++;
} finally {
  con.kill();
  ov.close();
  bank.close();
  await cho(600);
  fs.rmSync(DIR, { recursive: true, force: true });
  process.exitCode = hong ? 1 : 0;
}
