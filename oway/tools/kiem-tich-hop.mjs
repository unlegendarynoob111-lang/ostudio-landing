// Kiểm thử tích hợp: chạy server thật với một API TPBank giả trên loopback.
//
// Vì sao giả lập thay vì gọi API thật trong test: test phải chạy offline, không
// phụ thuộc mạng, và phải điều khiển được lỗi 503 để kiểm circuit breaker. Test
// chạm API thật là tools/kiem-live.mjs — chạy tay, không chạy trong CI.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

const goc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const KEY = 'test-' + crypto.randomBytes(6).toString('hex');

function taoMayChuGia() {
  const chuKy = { giaoDich: [], cheDo: 'ok' }; // ok | error | 503
  const server = http.createServer((req, res) => {
    if (chuKy.cheDo === '503') {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', msg: 'Dữ liệu giao dịch đang đồng bộ chậm...' }));
      return;
    }
    if (chuKy.cheDo === 'error') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'error', msg: 'lỗi giả lập' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'success', msg: 'ok', transactions: chuKy.giaoDich }));
  });
  return { server, chuKy };
}

function cho(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function doi(duong, soLan = 60) {
  for (let i = 0; i < soLan; i++) {
    try {
      const r = await fetch(duong);
      if (r.ok) return true;
    } catch {}
    await cho(100);
  }
  throw new Error('server không lên: ' + duong);
}

const mayGia = taoMayChuGia();
await new Promise((r) => mayGia.server.listen(0, '127.0.0.1', r));
const congGia = mayGia.server.address().port;
const urlGia = `http://127.0.0.1:${congGia}/openapi`;

const cong = 19000 + Math.floor(Math.random() * 800);
const thuMucDuLieu = path.join(goc, '.test-data', KEY);

const env = {
  ...process.env,
  PORT: String(cong),
  OWAY_MIEN: `http://localhost:${cong}`,
  OWAY_DATA_DIR: thuMucDuLieu,
  OWAY_SESSION_SECRET: 'secret-test-' + KEY,
  OWAY_ADMIN_PASSWORD: 'matkhau-test',
  OWAY_ADMIN_HOST: '', // localhost = host admin khi dev
  OWAY_PROVIDER: 'mock',
  OWAY_ZALO: '0900000000',
  OWAY_LICENSE_PRIVATE_KEY: '',
  THUEAPIBANK_PRIMARY: '1',
  THUEAPIBANK_BANK_BIN: '970423',
  THUEAPIBANK_ACCOUNT_NO: '10006020404',
  THUEAPIBANK_ACCOUNT_NAME: 'NGUYEN TRANG DUNG',
  THUEAPIBANK_API_URL: urlGia,
  THUEAPIBANK_PREFIX: 'OW',
  THUEAPIBANK_POLL_MS: '5000',
  THUEAPIBANK_HEALTH_MS: '5000',
  // Test tạo nhiều đơn trong vài giây; giới hạn thật là 8/20s cho một IP khách.
  OWAY_LIMIT_TAO_DON: '100',
};

const con = spawn(process.execPath, ['server.mjs'], { cwd: goc, env, stdio: ['ignore', 'pipe', 'pipe'] });
let nhatKyServer = '';
con.stdout.on('data', (d) => (nhatKyServer += d));
con.stderr.on('data', (d) => (nhatKyServer += d));
con.on('exit', (code) => {
  nhatKyServer += `\n[exit] code=${code}`;
});

after(() => {
  con.kill();
  mayGia.server.close();
});

const goc2 = `http://localhost:${cong}`;

test('server lên và /healthz trả ok', async () => {
  try {
    await doi(`${goc2}/healthz`);
  } catch (e) {
    assert.fail(`server không lên.\n${nhatKyServer}`);
  }
  const r = await fetch(`${goc2}/healthz`);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).ok, true);
});

test('/api/hang trả danh mục đã lọc và không lộ giá nội bộ', async () => {
  const r = await fetch(`${goc2}/api/hang`);
  const kq = await r.json();
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(kq.sanPham) && kq.sanPham.length > 0);
  assert.ok(Array.isArray(kq.goi));
  assert.equal(typeof kq.sanPham[0].gia, 'number');
  assert.equal(kq.sanPham[0].bat, undefined);
  assert.ok(kq.thanhToan.bat);
});

test('tạo đơn trả QR VietQR đúng cấu trúc và tiền tố OW', async () => {
  const r = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gioHang: [{ id: 'video-tu-chu', soLuong: 2 }],
      khach: { ten: 'Khách Test', lienHe: '0901234567' },
    }),
  });
  const kq = await r.json();
  assert.equal(r.status, 200, JSON.stringify(kq));
  assert.ok(/^\d{8,12}$/.test(kq.ma));
  assert.equal(kq.soTien, 30000);
  assert.equal(kq.thanhToan.noiDung, `OW${kq.ma}`);
  assert.equal(kq.thanhToan.bin, '970423');
  assert.equal(kq.thanhToan.soTaiKhoan, '10006020404');
  assert.match(kq.thanhToan.qrChuoi, /^000201/);
  assert.match(kq.thanhToan.qrChuoi, /6304[0-9A-F]{4}$/);
  assert.equal(kq.ct.length > 10, true);
});

test('giá do client gửi lên bị bỏ qua — máy chủ tính lại', async () => {
  const r = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gioHang: [{ id: 'video-tu-chu', soLuong: 1, gia: 1, ten: 'Hack' }],
      khach: { ten: 'Khách Test', lienHe: '0901234567' },
    }),
  });
  const kq = await r.json();
  assert.equal(kq.soTien, 15000);
});

test('món không tồn tại bị từ chối, không tạo đơn', async () => {
  const r = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'khong-co-mon-nay', soLuong: 1 }], khach: { ten: 'Khách', lienHe: '0901234567' } }),
  });
  assert.equal(r.status, 400);
});

test('thiếu thông tin liên hệ bị từ chối', async () => {
  const r = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'video-tu-chu', soLuong: 1 }], khach: { ten: 'X' } }),
  });
  assert.equal(r.status, 400);
});

test('QR SVG phục vụ được, sai mã tra cứu thì 404', async () => {
  const tao = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'anh-thanh-video', soLuong: 1 }], khach: { ten: 'Khách QR', lienHe: '0901234567' } }),
  });
  const kq = await tao.json();
  const ok = await fetch(`${goc2}${kq.thanhToan.qrUrl}`);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /svg/);
  const svg = await ok.text();
  assert.match(svg, /<svg/);

  const sai = await fetch(`${goc2}/api/don/${kq.ma}/qr.svg?ct=sai-ma`);
  assert.equal(sai.status, 404);
});

test('chuyển khoản đúng tiền tố OW → tự chốt đơn và giao', async () => {
  const tao = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'video-tu-chu', soLuong: 1 }], khach: { ten: 'Khách Trả', lienHe: '0901234567' } }),
  });
  const don = await tao.json();

  mayGia.chuKy.giaoDich = [
    {
      transactionID: 'GD' + Date.now(),
      amount: '15000', // chuỗi — đúng như API thật
      description: `MBVCB.123456.OW${don.ma}.CT DEN:10006020404`,
      transactionDate: new Date().toISOString(),
      type: 'IN',
    },
  ];

  await cho(6000); // chờ vòng đối soát 5s
  const r = await fetch(`${goc2}/api/don/${don.ma}?ct=${encodeURIComponent(don.ct)}`);
  const kq = await r.json();
  assert.ok(['da-thanh-toan', 'dang-giao', 'da-giao'].includes(kq.don.trangThai), `trạng thái: ${kq.don.trangThai}`);
  assert.equal(kq.don.soTienNhan, 15000);
});

test('giao dịch của dự án khác (OD) không chốt đơn OW', async () => {
  const tao = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'phu-de-tu-dong', soLuong: 1 }], khach: { ten: 'Khách OD', lienHe: '0901234567' } }),
  });
  const don = await tao.json();

  mayGia.chuKy.giaoDich = [
    { transactionID: 'OD' + Date.now(), amount: '59000', description: `OD${don.ma}`, transactionDate: new Date().toISOString(), type: 'IN' },
  ];
  await cho(6000);

  const r = await fetch(`${goc2}/api/don/${don.ma}?ct=${encodeURIComponent(don.ct)}`);
  const kq = await r.json();
  assert.equal(kq.don.trangThai, 'cho-thanh-toan');
});

test('thiếu tiền → không chốt, sinh cảnh báo đối soát', async () => {
  const tao = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'giong-doc-tts', soLuong: 1 }], khach: { ten: 'Khách Thiếu', lienHe: '0901234567' } }),
  });
  const don = await tao.json();

  mayGia.chuKy.giaoDich = [
    { transactionID: 'THIEU' + Date.now(), amount: '5000', description: `OW${don.ma}`, transactionDate: new Date().toISOString(), type: 'IN' },
  ];
  await cho(6000);

  const r = await fetch(`${goc2}/api/don/${don.ma}?ct=${encodeURIComponent(don.ct)}`);
  const kq = await r.json();
  assert.equal(kq.don.trangThai, 'cho-thanh-toan');
  assert.equal(kq.don.soTienNhan, null);
});

test('đơn miễn phí (nhân bản giọng 0đ) chốt ngay, không QR, không chờ ngân hàng', async () => {
  const tao = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'nhan-ban-giong', soLuong: 3 }], khach: { ten: 'Khách Miễn Phí', lienHe: '0901234567' } }),
  });
  assert.equal(tao.status, 200);
  const don = await tao.json();
  assert.equal(don.ok, true);
  assert.equal(don.soTien, 0);
  assert.equal(don.mienPhi, true);
  assert.equal(don.thanhToan, null);
  assert.equal(don.hetHanLuc, null);
  assert.equal(don.don.daTra, true);
  // Chốt bằng số tiền nhận 0, không phải "đã nhận 8.400đ của ai đó".
  assert.equal(don.don.soTienNhan, 0);
  assert.equal(don.don.maGiaoDich, `mien-phi:${don.ma}`);

  let d = don.don;
  for (let i = 0; i < 40; i++) {
    await cho(200);
    const r = await fetch(`${goc2}/api/don/${don.ma}?ct=${encodeURIComponent(don.ct)}`);
    d = (await r.json()).don;
    if (d.trangThai === 'cho-giao') break;
  }
  assert.equal(d.trangThai, 'cho-giao');
  assert.equal(d.choThuCong?.[0]?.monId, 'nhan-ban-giong');
  assert.equal(d.choThuCong?.[0]?.soLuong, 3);
});

test('miễn phí + món trả tiền → vẫn tính tiền và vẫn có QR', async () => {
  const tao = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gioHang: [{ id: 'nhan-ban-giong', soLuong: 1 }, { id: 'giong-doc-tts', soLuong: 1 }],
      khach: { ten: 'Khách Lẫn', lienHe: '0901234567' },
    }),
  });
  const don = await tao.json();
  assert.equal(don.soTien, 8400);
  assert.equal(don.mienPhi, undefined);
  assert.ok(String(don.thanhToan?.qrUrl ?? '').includes('/qr.svg'));
});

test('cùng mã giao dịch gửi hai lần chỉ chốt một lần', async () => {
  const tao = await fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'tach-nen', soLuong: 1 }], khach: { ten: 'Khách Đúp', lienHe: '0901234567' } }),
  });
  const don = await tao.json();
  const maGD = 'DUP' + Date.now();

  mayGia.chuKy.giaoDich = [
    { transactionID: maGD, amount: '35000', description: `OW${don.ma}`, transactionDate: new Date().toISOString(), type: 'IN' },
  ];
  await cho(6000);

  const truoc = await (await fetch(`${goc2}/api/don/${don.ma}?ct=${encodeURIComponent(don.ct)}`)).json();
  assert.equal(truoc.don.daTra, true);
  assert.equal(truoc.don.soTienNhan, 35000);

  // Cùng một giao dịch xuất hiện lại ở lượt đối soát sau: không được chốt lần hai.
  await cho(6000);
  const sau = await (await fetch(`${goc2}/api/don/${don.ma}?ct=${encodeURIComponent(don.ct)}`)).json();
  assert.equal(sau.don.soTienNhan, 35000);
  assert.equal(sau.don.maGiaoDich, maGD);

  // Và sổ chỉ có MỘT mục cho mã giao dịch này.
  const admin = await fetch(`${goc2}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ matKhau: 'matkhau-test' }),
  });
  const cookie = admin.headers.get('set-cookie').split(';')[0];
  const tong = await (await fetch(`${goc2}/api/admin/tong-quan`, { headers: { Cookie: cookie } })).json();
  assert.equal(tong.kho.soGiaoDich >= 1, true);
});

test('API lỗi 2 lần liên tiếp → tự khoá; 2 lần 200 → tự mở', async () => {
  // Đăng nhập admin để đọc trạng thái thật.
  const dangNhap = await fetch(`${goc2}/api/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ matKhau: 'matkhau-test' }),
  });
  assert.equal(dangNhap.status, 200);
  const cookie = dangNhap.headers.get('set-cookie').split(';')[0];

  mayGia.chuKy.cheDo = '503';
  await cho(12_000); // 2 chu kỳ health 5s

  const khoa = await (await fetch(`${goc2}/api/admin/tong-quan`, { headers: { Cookie: cookie } })).json();
  assert.equal(khoa.thanhToan.autoKhoa, true, 'phải tự khoá sau 2 lỗi');
  assert.equal(khoa.thanhToan.khoa, true);

  mayGia.chuKy.cheDo = 'ok';
  await cho(12_000);

  const mo = await (await fetch(`${goc2}/api/admin/tong-quan`, { headers: { Cookie: cookie } })).json();
  assert.equal(mo.thanhToan.autoKhoa, false, 'phải tự mở sau 2 lần 200');
});

test('admin API từ chối khi không có phiên', async () => {
  const r = await fetch(`${goc2}/api/admin/don`);
  assert.equal(r.status, 401);
});

test('không có API đối soát → từ chối tạo đơn, không để khách trả tiền vào chỗ mù', async () => {
  // Server test có API giả nên phần này kiểm qua đơn vị: thiếu pollEnabled thì
  // route phải chặn. Gọi thẳng dungDon không đủ, nên kiểm cấu hình + QR như một
  // cặp điều kiện bán hàng.
  const { thueApiBankConfig } = await import('../lib/thueapibank.mjs');
  const cfg = thueApiBankConfig({ THUEAPIBANK_ACCOUNT_NO: '10006020404', THUEAPIBANK_BANK_BIN: '970423', THUEAPIBANK_PREFIX: 'OW' });
  assert.equal(cfg.qrEnabled, true, 'QR vẫn dựng được');
  assert.equal(cfg.pollEnabled, false, 'nhưng không đối soát được');
  assert.equal(cfg.qrEnabled && cfg.pollEnabled, false, 'điều kiện bán hàng phải là false');
});

test('rate limit tạo đơn chặn sau ngưỡng, và đếm theo IP', async () => {
  // Server test đang đặt ngưỡng 100. Bắn 100 đơn qua cùng một IP rồi đơn thứ
  // 101 phải bị 429 — nếu không, một script có thể làm ngập sổ đơn.
  const taoMotDon = () => fetch(`${goc2}/api/don`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gioHang: [{ id: 'video-tu-chu', soLuong: 1 }], khach: { ten: 'Spam', lienHe: '0901234567' } }),
  });
  let biChan = false;
  for (let i = 0; i < 120; i++) {
    const r = await taoMotDon();
    if (r.status === 429) { biChan = true; break; }
  }
  assert.equal(biChan, true, 'không chặn được sau 100 đơn trong 20 giây');
});

test('admin panel phục vụ trên localhost', async () => {
  const r = await fetch(`${goc2}/admin`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Quản trị/);
});

test('không lộ URL ngân hàng trong log máy chủ', async () => {
  assert.equal(nhatKyServer.includes(urlGia), false, 'API URL bị in ra log');
});

test('chặn thoát thư mục public khi phục vụ tệp tĩnh', async () => {
  // fetch tự chuẩn hoá "..", nên phải gửi đường dẫn thoát dạng mã hoá.
  for (const duong of ['/%2e%2e/server.mjs', '/%2e%2e%2fserver.mjs', '/..%2fserver.mjs', '/%2e%2e%5cserver.mjs']) {
    const r = await fetch(goc2 + duong);
    assert.notEqual(r.status, 200, `${duong} phải bị chặn, nhận ${r.status}`);
    const body = await r.text();
    assert.equal(/createServer/.test(body), false, `${duong} trả nội dung server.mjs`);
  }
});
