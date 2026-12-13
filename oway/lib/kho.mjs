// Sổ đơn + nhật ký. Toàn bộ trạng thái nằm trong MỘT tệp JSON, ghi nguyên tử.
//
// Vì sao một tệp: shop này chạy một tiến trình, và một đơn ở đây là một chuỗi
// thay đổi nhỏ (chờ → trả → giao). Một tệp JSON ghi bằng write-tmp-then-rename
// là giao dịch trọn vẹn: không bao giờ có nửa đơn trên đĩa. Tách sang DB chỉ khi
// có nhiều tiến trình ghi cùng lúc — lúc đó mới có chuyện để giải quyết.
//
// Chống cộng đúp KHÔNG dựa vào trạng thái đơn. Nó dựa vào `daXuLy`: một mục
// trong sổ giao dịch đã dùng, khoá theo mã giao dịch ngân hàng. Trạng thái đơn
// có thể bị người vận hành sửa tay; sổ giao dịch thì chỉ được thêm.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const HAN_DON_MS = 24 * 60 * 60 * 1000; // đơn chờ giữ 24 giờ
const NGAY_MS = 86_400_000;

function docJson(duong, macDinh) {
  try {
    const raw = fs.readFileSync(duong, 'utf8');
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : macDinh;
  } catch {
    return macDinh;
  }
}

function ghiNguyenTu(duong, duLieu) {
  const tmp = `${duong}.${process.pid}.${Date.now()}.tmp`;
  const noiDung = JSON.stringify(duLieu);
  fs.writeFileSync(tmp, noiDung, 'utf8');
  fs.renameSync(tmp, duong);
}

export function taoKho({ thuMuc, soSerialDau = 20_000_001, log = console } = {}) {
  const dir = path.resolve(thuMuc);
  fs.mkdirSync(dir, { recursive: true });
  const tep = path.join(dir, 'so.json');
  const tepNhatKy = path.join(dir, 'nhat-ky.jsonl');

  let so = docJson(tep, null);
  if (!so) {
    so = {
      v: 1,
      serial: soSerialDau,
      don: {},
      daXuLy: {}, // "thueapibank:<transactionID>" → { ma, luc, soTien }
      canhBao: {},
      nhatKy: [], // 300 dòng gần nhất; bản đầy đủ ở nhat-ky.jsonl
    };
  }
  for (const k of ['don', 'daXuLy', 'canhBao', 'nhatKy']) {
    if (!so[k] || typeof so[k] !== 'object') so[k] = k === 'nhatKy' ? [] : {};
  }
  if (!Number.isSafeInteger(so.serial)) so.serial = soSerialDau;

  function luu() {
    ghiNguyenTu(tep, so);
  }

  function ghiNhatKy(loai, duLieu = {}) {
    const muc = { luc: Date.now(), loai, ...duLieu };
    so.nhatKy.push(muc);
    if (so.nhatKy.length > 300) so.nhatKy.splice(0, so.nhatKy.length - 300);
    try {
      fs.appendFileSync(tepNhatKy, JSON.stringify(muc) + '\n', 'utf8');
    } catch (e) {
      log.warn('[kho] không ghi được nhật ký:', e.message);
    }
    return muc;
  }

  function canhBao({ khoa, loai = 'chung', mucDo = 'canh-bao', tieuDe, chiTiet = '', maDon = null }) {
    const k = String(khoa || crypto.randomUUID());
    const cu = so.canhBao[k];
    if (cu && cu.trangThai === 'chua-xu-ly') {
      cu.lanCuoi = Date.now();
      cu.soLan = (cu.soLan ?? 1) + 1;
      luu();
      return cu;
    }
    so.canhBao[k] = {
      khoa: k,
      loai,
      mucDo,
      tieuDe: String(tieuDe ?? '').slice(0, 200),
      chiTiet: String(chiTiet ?? '').slice(0, 2000),
      maDon,
      luc: Date.now(),
      lanCuoi: Date.now(),
      soLan: 1,
      trangThai: 'chua-xu-ly',
    };
    luu();
    return so.canhBao[k];
  }

  function danhSachCanhBao({ chuaXuLy = true } = {}) {
    return Object.values(so.canhBao)
      .filter((c) => (chuaXuLy ? c.trangThai === 'chua-xu-ly' : true))
      .sort((a, b) => b.lanCuoi - a.lanCuoi);
  }

  function xuLyCanhBao(khoa, ghiChu = '') {
    const c = so.canhBao[khoa];
    if (!c) return false;
    c.trangThai = 'da-xu-ly';
    c.xuLyLuc = Date.now();
    c.ghiChu = String(ghiChu).slice(0, 500);
    luu();
    return true;
  }

  function maMoi() {
    so.serial += 1;
    return String(so.serial);
  }

  function taoDon({ mon, soTien, khach, ghiChu, nguon = 'web', ipHash = null }) {
    const ma = maMoi();
    const biMat = crypto.randomBytes(16).toString('base64url');
    const luc = Date.now();
    const don = {
      ma,
      biMat,
      luc,
      hetHanLuc: luc + HAN_DON_MS,
      trangThai: 'cho-thanh-toan',
      soTien,
      mon, // [{id, ten, gia, donVi, soLuong, kieuGiao, thoiHanNgay, license, danhMuc}]
      khach: {
        ten: String(khach?.ten ?? '').slice(0, 80),
        lienHe: String(khach?.lienHe ?? '').slice(0, 120),
        email: String(khach?.email ?? '').slice(0, 120),
      },
      ghiChu: String(ghiChu ?? '').slice(0, 1000),
      nguon,
      ipHash,
      daTraLuc: null,
      maGiaoDich: null,
      soTienNhan: null,
      license: null,
      nhatKy: [{ luc, viec: 'tao-don', trangThai: 'cho-thanh-toan' }],
    };
    so.don[ma] = don;
    ghiNhatKy('tao-don', { ma, soTien, soMon: mon.length });
    luu();
    return don;
  }

  function layDon(ma) {
    return so.don[String(ma ?? '').trim()] ?? null;
  }

  function daXuLy(khoa) {
    return Boolean(so.daXuLy[khoa]);
  }

  // Chốt đơn. Trả false (không throw) khi đơn không còn ở trạng thái chờ — nhờ
  // vậy vòng đối soát chạy lại nhiều lần vẫn an toàn.
  function chotDon(don, { soTienNhan, maGiaoDich, reference, luc, nguon }) {
    const hienTai = so.don[don.ma];
    if (!hienTai) return false;
    if (hienTai.trangThai !== 'cho-thanh-toan') return false;

    const khoa = `thueapibank:${maGiaoDich}`;
    if (so.daXuLy[khoa]) return false;

    so.daXuLy[khoa] = { ma: don.ma, luc, soTien: soTienNhan };
    hienTai.trangThai = 'da-thanh-toan';
    hienTai.daTraLuc = luc;
    hienTai.maGiaoDich = maGiaoDich;
    hienTai.soTienNhan = soTienNhan;
    hienTai.reference = reference ?? null;
    hienTai.nguonChot = nguon ?? 'khong-ro';
    hienTai.nhatKy.push({ luc, viec: 'chot-don', maGiaoDich, soTienNhan });

    // Thời hạn: tính MỘT lần từ lúc trả tiền. Sửa giá/gói sau này không được
    // kéo dài hay rút ngắn một đơn đã trả.
    const ngay = hienTai.mon.reduce((m, x) => Math.max(m, Number(x.thoiHanNgay ?? 0)), 0);
    if (ngay > 0) {
      hienTai.quyenBatDauLuc = luc;
      hienTai.quyenHetHanLuc = luc + ngay * NGAY_MS;
      hienTai.soNgayLicense = ngay;
    }

    ghiNhatKy('chot-don', { ma: don.ma, maGiaoDich, soTienNhan });
    luu();
    return true;
  }

  function capNhatDon(ma, thayDoi, viec = 'cap-nhat') {
    const don = layDon(ma);
    if (!don) return null;
    Object.assign(don, thayDoi);
    don.nhatKy.push({ luc: Date.now(), viec });
    ghiNhatKy(viec, { ma });
    luu();
    return don;
  }

  /** Sê-ri license tăng đơn điệu, tách khỏi mã đơn và không tái dùng. */
  function serialLicense() {
    so.serialLicense = (Number(so.serialLicense) || 1000) + 1;
    luu();
    return so.serialLicense;
  }

  function huyDon(ma, lyDo = '') {
    const don = layDon(ma);
    if (!don) return false;
    if (don.trangThai === 'da-thanh-toan') return false;
    don.trangThai = 'da-huy';
    don.lyDoHuy = String(lyDo).slice(0, 300);
    don.nhatKy.push({ luc: Date.now(), viec: 'huy-don' });
    ghiNhatKy('huy-don', { ma, lyDo });
    luu();
    return true;
  }

  function danhSachDon({ trangThai = null, tu = null, den = null, tim = '', gioiHan = 200 } = {}) {
    let ds = Object.values(so.don);
    if (trangThai) ds = ds.filter((d) => d.trangThai === trangThai);
    if (tu) ds = ds.filter((d) => d.luc >= tu);
    if (den) ds = ds.filter((d) => d.luc <= den);
    if (tim) {
      const q = String(tim).toLowerCase();
      ds = ds.filter(
        (d) =>
          d.ma.includes(q) ||
          String(d.khach?.ten ?? '').toLowerCase().includes(q) ||
          String(d.khach?.lienHe ?? '').toLowerCase().includes(q) ||
          String(d.khach?.email ?? '').toLowerCase().includes(q),
      );
    }
    return ds.sort((a, b) => b.luc - a.luc).slice(0, gioiHan);
  }

  function donChoThanhToan() {
    return Object.values(so.don).filter((d) => d.trangThai === 'cho-thanh-toan');
  }

  function thongKe({ tu = 0 } = {}) {
    const ds = Object.values(so.don).filter((d) => d.luc >= tu);
    const daTra = ds.filter((d) => d.trangThai === 'da-thanh-toan' || d.trangThai === 'da-giao');
    const doanhThu = daTra.reduce((s, d) => s + Number(d.soTienNhan ?? d.soTien ?? 0), 0);
    const theoNgay = new Map();
    for (const d of daTra) {
      const k = new Date(d.daTraLuc ?? d.luc).toISOString().slice(0, 10);
      theoNgay.set(k, (theoNgay.get(k) ?? 0) + Number(d.soTienNhan ?? d.soTien ?? 0));
    }
    return {
      tongDon: ds.length,
      donCho: ds.filter((d) => d.trangThai === 'cho-thanh-toan').length,
      donDaTra: daTra.length,
      donDaGiao: ds.filter((d) => d.trangThai === 'da-giao').length,
      donChoGiao: ds.filter((d) => d.trangThai === 'cho-giao' || d.trangThai === 'dang-giao').length,
      donHuy: ds.filter((d) => d.trangThai === 'da-huy').length,
      doanhThu,
      theoNgay: [...theoNgay.entries()].sort(([a], [b]) => a.localeCompare(b)),
    };
  }

  // Tìm đơn bằng mã + mã tra cứu. So sánh timing-safe để không rò rỉ độ dài
  // khớp qua thời gian phản hồi.
  function timDonTheoBiMat(ma, biMat) {
    const don = layDon(ma);
    if (!don) return null;
    const a = Buffer.from(String(biMat ?? ''), 'utf8');
    const b = Buffer.from(String(don.biMat ?? ''), 'utf8');
    if (a.length !== b.length || a.length === 0) return null;
    return crypto.timingSafeEqual(a, b) ? don : null;
  }

  function xuat() {
    return { serial: so.serial, don: so.don, daXuLy: so.daXuLy };
  }

  function saoLuu() {
    const thuMucSaoLuu = path.join(dir, 'sao-luu');
    fs.mkdirSync(thuMucSaoLuu, { recursive: true });
    const ten = `so-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    ghiNguyenTu(path.join(thuMucSaoLuu, ten), so);
    const cu = fs.readdirSync(thuMucSaoLuu).sort();
    while (cu.length > 14) fs.unlinkSync(path.join(thuMucSaoLuu, cu.shift()));
    return ten;
  }

  function soSan() {
    return { serial: so.serial, soDon: Object.keys(so.don).length, soGiaoDich: Object.keys(so.daXuLy).length };
  }

  return {
    dir,
    luu,
    ghiNhatKy,
    nhatKy: () => so.nhatKy,
    canhBao,
    danhSachCanhBao,
    xuLyCanhBao,
    taoDon,
    layDon,
    daXuLy,
    chotDon,
    capNhatDon,
    serialLicense,
    huyDon,
    danhSachDon,
    donChoThanhToan,
    thongKe,
    timDonTheoBiMat,
    xuat,
    saoLuu,
    soSan,
    // chỉ dùng cho kiểm thử
    _so: () => so,
  };
}
