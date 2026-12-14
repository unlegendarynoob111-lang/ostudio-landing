// Kiểm thử đơn vị cho phần tiền: CRC, VietQR, bộ phân tích giao dịch, cô lập
// tiền tố, license. Không chạm mạng, không chạm đĩa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import { crc16, taoChuoiVietQR, taoChuoiVietQRChiTiet, kiemChuoiVietQR, docNoiDungTuEmv, docTlv } from '../lib/vietqr.mjs';
import { taoSvgQr, taoMaTran, sucChua, chonVersion } from '../lib/qr.mjs';
import {
  thueApiBankConfig, layGiaoDich, bocDon, doiSoatMotLuot, noiDungChuyen, taoThanhToan, anUrl, taoBoDieuPhoi,
} from '../lib/thueapibank.mjs';
import { dungDon } from '../lib/danh-muc.mjs';
import { taoKey, kiemKey } from '../lib/license.mjs';

// ---------- CRC ----------

test('CRC-16/CCITT-FALSE khớp vector chuẩn', () => {
  assert.equal(crc16('123456789'), '29B1');
  assert.equal(crc16(''), 'FFFF');
});

test('CRC tính trên BYTE UTF-8, không phải code unit', () => {
  const a = crc16('ạ');
  const b = crc16(Buffer.from('ạ', 'utf8'));
  assert.equal(a, b);
});

// ---------- VietQR ----------

test('VietQR dựng đúng cấu trúc EMVCo và CRC tự kiểm', () => {
  const chuoi = taoChuoiVietQR({ bin: '970423', soTaiKhoan: '10006020404', soTien: 150000, noiDung: 'OW20000001' });
  assert.ok(chuoi);
  assert.equal(kiemChuoiVietQR(chuoi).ok, true);
  const ngoai = docTlv(chuoi);
  assert.equal(ngoai['00'], '01');
  assert.equal(ngoai['01'], '12'); // có số tiền → động
  assert.equal(ngoai['53'], '704');
  assert.equal(ngoai['54'], '150000');
  assert.equal(ngoai['58'], 'VN');

  const tk = docTlv(ngoai['38']);
  assert.equal(tk['00'], 'A000000727');
  assert.equal(tk['02'], 'QRIBFTTA');
  const ben = docTlv(tk['01']);
  assert.equal(ben['00'], '970423');
  assert.equal(ben['01'], '10006020404');

  assert.equal(docNoiDungTuEmv(chuoi), 'OW20000001');
});

test('VietQR không số tiền dùng chỉ báo tĩnh 11 và bỏ trường 54', () => {
  const chuoi = taoChuoiVietQR({ bin: '970423', soTaiKhoan: '10006020404', soTien: 0, noiDung: 'OW20000001' });
  const ngoai = docTlv(chuoi);
  assert.equal(ngoai['01'], '11');
  assert.equal(ngoai['54'], undefined);
});

test('VietQR từ chối đầu vào sai thay vì dựng mã trỏ sai người nhận', () => {
  const saiBin = taoChuoiVietQRChiTiet({ bin: '97042', soTaiKhoan: '10006020404', soTien: 1000, noiDung: 'OW1' });
  assert.equal(saiBin.chuoi, null);
  assert.match(saiBin.lyDo, /BIN/);

  const saiStk = taoChuoiVietQRChiTiet({ bin: '970423', soTaiKhoan: 'abc-@@', soTien: 1000 });
  assert.equal(saiStk.chuoi, null);

  const saiTien = taoChuoiVietQRChiTiet({ bin: '970423', soTaiKhoan: '10006020404', soTien: 1.5 });
  assert.equal(saiTien.chuoi, null);

  const daiNd = taoChuoiVietQRChiTiet({ bin: '970423', soTaiKhoan: '10006020404', soTien: 1000, noiDung: 'X'.repeat(40) });
  assert.equal(daiNd.chuoi, null);
});

test('VietQR giữ nguyên số tài khoản định danh chữ-số (NAPAS cho phép)', () => {
  const chuoi = taoChuoiVietQR({ bin: '970423', soTaiKhoan: 'THU175100000000001', soTien: 5000 });
  assert.ok(chuoi);
  assert.equal(docTlv(docTlv(chuoi)['38'])['01'] && docTlv(docTlv(docTlv(chuoi)['38'])['01'])['01'], 'THU175100000000001');
});

test('QR encoder: sức chứa tăng theo version và từ chối quá dài', () => {
  for (let v = 2; v <= 20; v++) assert.ok(sucChua(v) > sucChua(v - 1));
  assert.throws(() => taoMaTran('A'.repeat(2000)), /vượt sức chứa/);
  assert.equal(chonVersion(10) <= chonVersion(100), true);
});

test('QR SVG hợp lệ và giữ đủ vùng lặng', () => {
  const svg = taoSvgQr('OW20000001', { px: 4 });
  assert.match(svg, /^<svg[^>]+viewBox="0 0 29 29"/); // v1 = 21 module + 4*2 quiet
  assert.match(svg, /<path /);
});

test('QR: ma trận vuông, mọi module là 0/1, có ba pattern tìm ở góc', () => {
  const m = taoMaTran('OW20000001');
  const n = m.length;
  assert.equal(n, 21);
  for (const row of m) {
    assert.equal(row.length, n);
    for (const x of row) assert.ok(x === 0 || x === 1);
  }
  for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    assert.equal(m[oy][ox], 1, 'góc ngoài của finder phải tối');
    assert.equal(m[oy + 1][ox + 1], 0, 'vòng trắng trong finder');
    assert.equal(m[oy + 3][ox + 3], 1, 'tâm finder tối');
  }
});

// ---------- Cấu hình ----------

test('cấu hình đọc đúng env và từ chối URL HTTP công khai', () => {
  const cfg = thueApiBankConfig({
    THUEAPIBANK_ACCOUNT_NO: '10006020404',
    THUEAPIBANK_BANK_BIN: '970423',
    THUEAPIBANK_API_URL: 'https://thueapibank.vn/openapitpbankv2/abc',
    THUEAPIBANK_PREFIX: 'OW',
    THUEAPIBANK_POLL_MS: '8000',
    THUEAPIBANK_HEALTH_MS: '5000',
  });
  assert.equal(cfg.soTaiKhoan, '10006020404');
  assert.equal(cfg.tienTo, 'OW');
  assert.equal(cfg.pollMs, 8000);
  assert.equal(cfg.healthMs, 5000);
  assert.equal(cfg.checkoutEnabled, true);

  const http = thueApiBankConfig({ THUEAPIBANK_API_URL: 'http://thueapibank.vn/x' });
  assert.equal(http.apiUrl, '');
  assert.equal(http.apiUrlSai, true);
  assert.equal(http.pollEnabled, false);

  const loop = thueApiBankConfig({ THUEAPIBANK_API_URL: 'http://127.0.0.1:9999/x' });
  assert.equal(loop.pollEnabled, true, 'loopback phải được nhận cho test nội bộ');

  const macDinh = thueApiBankConfig({ THUEAPIBANK_PREFIX: 'owe' });
  assert.equal(macDinh.tienTo, 'OWE', 'tiền tố 3 ký tự hợp lệ');

  const sai = thueApiBankConfig({ THUEAPIBANK_PREFIX: 'O' });
  assert.equal(sai.tienTo, 'OW', 'tiền tố 1 ký tự rơi về mặc định');
});

test('noiDungChuyen từ chối mã đơn sai định dạng', () => {
  assert.equal(noiDungChuyen('OW', '20000001'), 'OW20000001');
  assert.equal(noiDungChuyen('ow', 20000001), 'OW20000001');
  assert.throws(() => noiDungChuyen('OW', '123'), /8–12/);
  assert.throws(() => noiDungChuyen('OWW1', '20000001'), /Tiền tố/);
});

// ---------- Parser giao dịch ----------

test('parser đọc payload thật: transactions, amount chuỗi, transactionID', () => {
  const payload = {
    status: 'success',
    transactions: [
      { transactionID: 'FT24010100001', amount: '199000', description: 'MBVCB.123.OW20000001.CT', type: 'IN', transactionDate: '2026-12-12 10:00:00' },
      { transactionID: 'FT24010100002', amount: '50000', description: 'OD20000002', type: 'IN' },
    ],
  };
  const ds = layGiaoDich(payload);
  assert.equal(ds.length, 2);
  assert.equal(ds[0].amount, 199000);
  assert.equal(typeof ds[0].amount, 'number');
  assert.equal(ds[0].maGiaoDich, 'FT24010100001');
  assert.equal(ds[0].reference, 'FT24010100001', 'thiếu reference thì lấy transactionID');
  assert.equal(ds[0].type, 'IN');
  assert.equal(ds[1].amount, 50000);
});

test('parser nhận fallback data / array root / transaction đơn', () => {
  assert.equal(layGiaoDich({ data: [{ transactionID: 'a', amount: '1', type: 'IN' }] }).length, 1);
  assert.equal(layGiaoDich([{ transactionID: 'b', amount: 2, type: 'IN' }]).length, 1);
  assert.equal(layGiaoDich({ transaction: { transactionID: 'c', amount: 3, type: 'IN' } }).length, 1);
  assert.equal(layGiaoDich({ status: 'error', msg: 'x' }).length, 0);
  assert.equal(layGiaoDich(null).length, 0);
});

test('parser phân loại tiền ra đúng: OUT, DEBIT, số âm', () => {
  const ds = layGiaoDich([
    { transactionID: '1', amount: '100', type: 'OUT' },
    { transactionID: '2', amount: '100', type: 'DEBIT' },
    { transactionID: '3', amount: '-100', type: 'IN' },
    { transactionID: '4', amount: '100' },
  ]);
  assert.deepEqual(ds.map((x) => x.type), ['OUT', 'OUT', 'OUT', 'IN']);
  assert.deepEqual(ds.map((x) => x.amount), [100, 100, 100, 100]);
});

// ---------- Cô lập tiền tố ----------

test('bóc đơn: chỉ khớp tiền tố OW, đúng boundary', () => {
  assert.equal(bocDon('OW20000001', 'OW').ma, '20000001');
  assert.equal(bocDon('MBVCB.123456.OW20000001.CT DEN:10006020404', 'OW').ma, '20000001');
  assert.equal(bocDon('ow 20000001', 'OW').ma, '20000001');
  assert.equal(bocDon('OW20000001 OW20000002', 'OW').ma, '20000001');
});

test('bóc đơn: KHÔNG khớp tiền tố dự án khác', () => {
  for (const nd of ['OD20000001', 'OVE20000001', 'OVC20000001', 'OSB20000001', 'OZ20000001']) {
    assert.equal(bocDon(nd, 'OW').ma, null, `không được nhận ${nd}`);
  }
});

test('bóc đơn: chặn khi nội dung mang mã của dự án khác dù có OW', () => {
  const kq = bocDon('MBVCB.1.OD20000001.OW20000001.CT', 'OW');
  assert.equal(kq.ma, null);
  assert.match(kq.lyDo, /dự án khác/);
});

test('bóc đơn: không khớp OWAY, OW1 hay mã quá ngắn/dài', () => {
  assert.equal(bocDon('OWAY2026', 'OW').ma, null);
  assert.equal(bocDon('OW1234567', 'OW').ma, null); // 7 số
  assert.equal(bocDon('OW1234567890123', 'OW').ma, null); // 13 số
  assert.equal(bocDon('', 'OW').ma, null);
  assert.equal(bocDon('không có mã', 'OW').ma, null);
});

test('bóc đơn: OW là tiền tố con của OWE — nội dung OWE không lọt vào OW', () => {
  assert.equal(bocDon('OWE20000001', 'OW').ma, null);
  assert.equal(bocDon('OWE20000001', 'OWE').ma, '20000001');
});

// ---------- Đối soát ----------

function khungDoiSoat({ don, giaoDich, daXuLy = () => false }) {
  const chot = [];
  const canhBao = [];
  const ket = doiSoatMotLuot({
    payload: { transactions: giaoDich },
    tienTo: 'OW',
    layDon: (ma) => (don && don[ma]) || null,
    daXuLy,
    chotDon: (d, tt) => { chot.push({ ma: d.ma, ...tt }); d.trangThai = 'da-thanh-toan'; return true; },
    onCanhBao: (cb) => canhBao.push(cb),
  });
  return { ket, chot, canhBao };
}

test('đối soát: chốt khi đủ tiền, đúng tiền tố, chưa xử lý', () => {
  const { ket, chot } = khungDoiSoat({
    don: { 20000001: { ma: '20000001', soTien: 15000, trangThai: 'cho-thanh-toan' } },
    giaoDich: [{ transactionID: 'FT1', amount: '15000', description: 'OW20000001', type: 'IN' }],
  });
  assert.equal(ket.chot, 1);
  assert.equal(chot[0].ma, '20000001');
  assert.equal(chot[0].soTienNhan, 15000);
  assert.equal(chot[0].maGiaoDich, 'FT1');
});

test('đối soát: thiếu tiền thì KHÔNG chốt và sinh cảnh báo', () => {
  const { ket, chot, canhBao } = khungDoiSoat({
    don: { 20000001: { ma: '20000001', soTien: 15000, trangThai: 'cho-thanh-toan' } },
    giaoDich: [{ transactionID: 'FT1', amount: '10000', description: 'OW20000001', type: 'IN' }],
  });
  assert.equal(ket.chot, 0);
  assert.equal(ket.thieuTien, 1);
  assert.equal(chot.length, 0);
  assert.equal(canhBao.length, 1);
  assert.equal(canhBao[0].loai, 'doi-soat');
});

test('đối soát: trả dư tiền vẫn chốt (không phạt khách chuyển dư)', () => {
  const { ket, chot } = khungDoiSoat({
    don: { 20000001: { ma: '20000001', soTien: 15000, trangThai: 'cho-thanh-toan' } },
    giaoDich: [{ transactionID: 'FT1', amount: '20000', description: 'OW20000001', type: 'IN' }],
  });
  assert.equal(ket.chot, 1);
  assert.equal(chot[0].soTienNhan, 20000);
});

test('đối soát: mã giao dịch đã xử lý thì bỏ qua', () => {
  const { ket, chot } = khungDoiSoat({
    don: { 20000001: { ma: '20000001', soTien: 15000, trangThai: 'cho-thanh-toan' } },
    giaoDich: [{ transactionID: 'FT1', amount: '15000', description: 'OW20000001', type: 'IN' }],
    daXuLy: (k) => k === 'thueapibank:FT1',
  });
  assert.equal(ket.chot, 0);
  assert.equal(chot.length, 0);
});

test('đối soát: đơn đã chốt rồi thì không chốt lại', () => {
  const { ket } = khungDoiSoat({
    don: { 20000001: { ma: '20000001', soTien: 15000, trangThai: 'da-thanh-toan' } },
    giaoDich: [{ transactionID: 'FT1', amount: '15000', description: 'OW20000001', type: 'IN' }],
  });
  assert.equal(ket.chot, 0);
});

test('đối soát: tiền ra bị bỏ qua', () => {
  const { ket } = khungDoiSoat({
    don: { 20000001: { ma: '20000001', soTien: 15000, trangThai: 'cho-thanh-toan' } },
    giaoDich: [{ transactionID: 'FT1', amount: '15000', description: 'OW20000001', type: 'OUT' }],
  });
  assert.equal(ket.chot, 0);
});

test('đối soát: giao dịch khớp đơn nhưng thiếu mã giao dịch thì không chốt mù', () => {
  const { ket, canhBao } = khungDoiSoat({
    don: { 20000001: { ma: '20000001', soTien: 15000, trangThai: 'cho-thanh-toan' } },
    giaoDich: [{ amount: '15000', description: 'OW20000001', type: 'IN' }],
  });
  assert.equal(ket.chot, 0);
  assert.equal(canhBao.length, 1);
  assert.match(canhBao[0].tieuDe, /thiếu mã giao dịch/);
});

test('đối soát: feed toàn OD thì không chốt đơn OW nào', () => {
  const don = {};
  for (let i = 1; i <= 46; i++) don[String(30000000 + i)] = { ma: String(30000000 + i), soTien: 100000, trangThai: 'cho-thanh-toan' };
  const giaoDich = [...Array(46)].map((_, i) => ({
    transactionID: 'ODtx' + i,
    amount: '100000',
    description: `MBVCB.${i}.OD${30000000 + i + 1}.CT`,
    type: 'IN',
  }));
  const { ket } = khungDoiSoat({ don, giaoDich });
  assert.equal(ket.chot, 0);
  assert.equal(ket.khop, 0);
});

// ---------- Che URL ----------

test('anUrl che URL ngân hàng khỏi thông điệp lỗi', () => {
  const url = 'https://thueapibank.vn/openapitpbankv2/secret';
  const loi = `request to ${url} failed`;
  assert.equal(anUrl(loi, url).includes('secret'), false);
  assert.match(anUrl(loi, url), /THUEAPIBANK_API_URL/);
});

// ---------- Circuit breaker ----------

test('circuit breaker: 2 lỗi liên tiếp khoá, 2 lần 200 mở lại', () => {
  const doiTrangThai = [];
  const bo = taoBoDieuPhoi({
    cfg: { apiUrl: '', tienTo: 'OW' }, // apiUrl rỗng để không tự chạy
    onDoiTrangThai: (h) => doiTrangThai.push(h),
    log: { log() {}, warn() {} },
  });
  const { ghiKetQua } = bo._test;

  ghiKetQua(false, { http: 503 });
  assert.equal(bo.thongTin().autoKhoa, false, 'một lỗi chưa khoá');
  ghiKetQua(false, { http: 503 });
  assert.equal(bo.thongTin().autoKhoa, true, 'hai lỗi phải khoá');
  assert.deepEqual(doiTrangThai, ['khoa']);

  ghiKetQua(true, { http: 200 });
  assert.equal(bo.thongTin().autoKhoa, true, 'một lần 200 chưa mở');
  ghiKetQua(true, { http: 200 });
  assert.equal(bo.thongTin().autoKhoa, false, 'hai lần 200 phải mở');
  assert.deepEqual(doiTrangThai, ['khoa', 'mo']);
});

test('circuit breaker: khoá tay luôn thắng tự mở', () => {
  const bo = taoBoDieuPhoi({
    cfg: { apiUrl: '', tienTo: 'OW' },
    khoaTay: true,
    log: { log() {}, warn() {} },
  });
  bo._test.ghiKetQua(true, { http: 200 });
  bo._test.ghiKetQua(true, { http: 200 });
  assert.equal(bo.thongTin().autoKhoa, false);
  assert.equal(bo.thongTin().khoa, true, 'khoá tay vẫn giữ thanh toán đóng');
});

test('health probe coi payload status=error là lỗi dù HTTP 200', async () => {
  const cfg = { apiUrl: 'http://x/y', tienTo: 'OW', pollMs: 5000, healthMs: 5000 };
  const bo = taoBoDieuPhoi({
    cfg,
    fetchFn: async () => new Response(JSON.stringify({ status: 'error', msg: 'đồng bộ chậm' }), { status: 200 }),
    log: { log() {}, warn() {} },
  });
  const kq = await bo.kiemSucKhoe();
  assert.equal(kq.loiLienTiep, 1);
  assert.match(kq.loiCuoi, /đồng bộ chậm/);
});

test('health probe coi timeout là lỗi', async () => {
  const bo = taoBoDieuPhoi({
    cfg: { apiUrl: 'http://x/y', tienTo: 'OW' },
    fetchFn: async () => { const e = new Error('aborted'); e.name = 'AbortError'; throw e; },
    log: { log() {}, warn() {} },
  });
  const kq = await bo.kiemSucKhoe();
  assert.equal(kq.loiLienTiep, 1);
  assert.match(kq.loiCuoi, /timeout/);
});

test('đối soát không gọi API khi không có đơn chờ', async () => {
  let soLanGoi = 0;
  const bo = taoBoDieuPhoi({
    cfg: { apiUrl: 'http://x/y', tienTo: 'OW' },
    layDonCho: () => [],
    fetchFn: async () => { soLanGoi++; return new Response('{}', { status: 200 }); },
    log: { log() {}, warn() {} },
  });
  const kq = await bo.doiSoatMotLan();
  assert.equal(kq.skipped, 'khong-co-don-cho');
  assert.equal(soLanGoi, 0, 'không được gọi API khi không có đơn chờ');
});

// ---------- Danh mục ----------

function danhMucGia() {
  const sp = new Map([
    ['a', { id: 'a', ten: 'A', gia: 10000, donVi: 'cái', kieuGiao: 'tu-dong', license: false, thoiHanNgay: 0, danhMuc: 'Tool', bat: true }],
    ['key', { id: 'key', ten: 'Key', gia: 500000, donVi: 'license', kieuGiao: 'tu-dong', license: true, thoiHanNgay: 365, danhMuc: 'Tool', bat: true }],
    ['tat', { id: 'tat', ten: 'Tắt', gia: 1000, donVi: 'x', kieuGiao: 'tu-dong', license: false, thoiHanNgay: 0, danhMuc: 'Tool', bat: false }],
    ['mien', { id: 'mien', ten: 'Miễn phí', gia: 0, donVi: 'giọng', kieuGiao: 'thu-cong', license: false, thoiHanNgay: 0, danhMuc: 'Giọng nói', bat: true }],
  ]);
  const goi = new Map([['g1', { id: 'g1', ten: 'G1', gia: 99000, credit: 500, bat: true }]]);
  return { laySanPham: (id) => sp.get(id) ?? null, layGoi: (id) => goi.get(id) ?? null };
}

test('dựng đơn: tính tiền theo danh mục, không theo client', () => {
  const kq = dungDon(danhMucGia(), [{ id: 'a', soLuong: 3, gia: 1 }]);
  assert.equal(kq.ok, true);
  assert.equal(kq.soTien, 30000);
  assert.equal(kq.mon[0].ten, 'A');
});

test('dựng đơn: món 0đ hợp lệ và gắn cờ miễn phí', () => {
  // Nhân bản giọng là món thật, giá 0. Chặn `soTien <= 0` như bản cũ thì món
  // miễn phí không bao giờ đặt được — đây là chốt chống tái phát.
  const kq = dungDon(danhMucGia(), [{ id: 'mien', soLuong: 4 }]);
  assert.equal(kq.ok, true);
  assert.equal(kq.soTien, 0);
  assert.equal(kq.mienPhi, true);
  assert.equal(kq.mon[0].soLuong, 4);
});

test('dựng đơn: 0đ + món trả tiền vẫn tính đúng tổng và không gắn cờ miễn phí', () => {
  const kq = dungDon(danhMucGia(), [{ id: 'mien', soLuong: 1 }, { id: 'a', soLuong: 2 }]);
  assert.equal(kq.ok, true);
  assert.equal(kq.soTien, 20000);
  assert.equal(kq.mienPhi, false);
});

test('dựng đơn: món tắt hoặc không tồn tại bị từ chối', () => {
  assert.equal(dungDon(danhMucGia(), [{ id: 'tat', soLuong: 1 }]).ok, false);
  assert.equal(dungDon(danhMucGia(), [{ id: 'ma', soLuong: 1 }]).ok, false);
  assert.equal(dungDon(danhMucGia(), []).ok, false);
});

test('dựng đơn: số lượng âm, lẻ, quá lớn bị từ chối', () => {
  assert.equal(dungDon(danhMucGia(), [{ id: 'a', soLuong: 0 }]).ok, false);
  assert.equal(dungDon(danhMucGia(), [{ id: 'a', soLuong: -2 }]).ok, false);
  assert.equal(dungDon(danhMucGia(), [{ id: 'a', soLuong: 1.5 }]).ok, false);
  assert.equal(dungDon(danhMucGia(), [{ id: 'a', soLuong: 1000 }]).ok, false);
});

test('dựng đơn: gói credit dùng id goi: và mang theo credit', () => {
  const kq = dungDon(danhMucGia(), [{ id: 'goi:g1', soLuong: 2 }]);
  assert.equal(kq.ok, true);
  assert.equal(kq.soTien, 198000);
  assert.equal(kq.mon[0].credit, 500);
  assert.equal(kq.mon[0].license, false);
});

// ---------- License ----------

test('license: ký và kiểm bằng khoá công khai, sai khoá thì trượt', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const key = taoKey({ priv: crypto.createPrivateKey(privateKey), serial: 123, ngayHieuLuc: 365, bac: 2 });
  assert.match(key, /^OW1-/);

  const ok = kiemKey(key, publicKey);
  assert.equal(ok.ok, true);
  assert.equal(ok.payload.serial, 123);
  assert.equal(ok.payload.bac, 2);
  assert.ok(ok.payload.hetHanMs > Date.now());

  const { publicKey: pub2 } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  assert.equal(kiemKey(key, pub2).ok, false, 'khoá công khai khác phải từ chối');

  const sua = key.slice(0, -3) + (key.endsWith('AAA') ? 'BBB' : 'AAA');
  assert.equal(kiemKey(sua, publicKey).ok, false, 'sửa ký tự phải hỏng chữ ký');
});

test('license: key vĩnh viễn không có hạn', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const key = taoKey({ priv: crypto.createPrivateKey(privateKey), serial: 7, ngayHieuLuc: 0, loai: 3 });
  const kq = kiemKey(key, publicKey);
  assert.equal(kq.ok, true);
  assert.equal(kq.payload.hetHanMs, null);
});

// ---------- Thanh toán cho đơn ----------

test('taoThanhToan: QR mang đúng nội dung OW + mã đơn và đúng số tiền', () => {
  const cfg = thueApiBankConfig({
    THUEAPIBANK_ACCOUNT_NO: '10006020404',
    THUEAPIBANK_BANK_BIN: '970423',
    THUEAPIBANK_ACCOUNT_NAME: 'NGUYEN TRANG DUNG',
    THUEAPIBANK_API_URL: 'https://x/y',
    THUEAPIBANK_PREFIX: 'OW',
  });
  const tt = taoThanhToan(cfg, { ma: '20000042', soTien: 149000 });
  assert.equal(tt.ok, true);
  assert.equal(tt.noiDung, 'OW20000042');
  assert.equal(kiemChuoiVietQR(tt.qrChuoi).ok, true);
  const ngoai = docTlv(tt.qrChuoi);
  assert.equal(ngoai['54'], '149000');
  assert.equal(docNoiDungTuEmv(tt.qrChuoi), 'OW20000042');
  assert.equal(tt.chuTaiKhoan, 'NGUYEN TRANG DUNG');
});

test('taoThanhToan: thiếu STK thì báo lý do, không dựng QR rỗng', () => {
  const cfg = thueApiBankConfig({ THUEAPIBANK_BANK_BIN: '970423' });
  const tt = taoThanhToan(cfg, { ma: '20000042', soTien: 1000 });
  assert.equal(tt.ok, false);
  assert.match(tt.lyDo, /THUEAPIBANK_ACCOUNT_NO/);
});
