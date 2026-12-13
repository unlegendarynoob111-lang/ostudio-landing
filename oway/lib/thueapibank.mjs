// ThueApiBank — TPBank V2. Cổng thanh toán duy nhất của OWay.
//
// Đặc điểm khác mọi cổng khác: KHÔNG có webhook. Máy chủ phải tự GET một URL
// JSON để lấy feed giao dịch. Vì vậy có hai nhịp chạy song song, tách hẳn nhau:
//   - health probe 5s : URL có trả 200 + JSON hợp lệ không → khóa/mở thanh toán
//   - đối soát 8s     : CHỈ khi còn đơn chờ → khớp đơn, chốt
//
// CẢ HỆ SINH THÁI DÙNG CHUNG MỘT TÀI KHOẢN TPBank. Tiền tố nội dung chuyển khoản
// là ranh giới an toàn DUY NHẤT giữa các dự án:
//   OD=ODance · OVE=OVeo · OVC=OTTS/OVoice · OSB=OSub · OZ=OZalo · OW=OWay
// Khớp nhầm tiền tố = cấp quyền OWay bằng tiền của dự án khác — lỗi nặng nhất
// module này có thể gây ra, nên toàn bộ phần lọc viết theo hướng CHẶN.
import { taoChuoiVietQRChiTiet } from './vietqr.mjs';

export const TIEN_TO_NGOAI = Object.freeze(['OD', 'OVE', 'OVC', 'OSB', 'OZ']);
const TIEN_TO_MAC_DINH = 'OW';

// Boundary hai đầu để "OWAY" hay "OW100000011" không khớp nhầm, và để nội dung
// ngân hàng ghép "MBVCB.123.OW10000001.CT" vẫn khớp đúng một lần.
function rxTienTo(tienTo) {
  return new RegExp(`(?<![A-Z0-9])${tienTo}\\s*(\\d{8,12})(?!\\d)`);
}

export function thueApiBankConfig(env = process.env) {
  const lay = (hoa, thuong) => {
    const a = env?.[hoa];
    if (a !== undefined && a !== null && String(a).trim() !== '') return a;
    return env?.[thuong];
  };

  const soTaiKhoan = String(lay('THUEAPIBANK_ACCOUNT_NO', 'accountNumber') ?? '').trim();
  const bankBin = String(lay('THUEAPIBANK_BANK_BIN', 'bankBin') ?? '970423').trim();
  const chuTaiKhoan = String(lay('THUEAPIBANK_ACCOUNT_NAME', 'accountName') ?? '').trim();
  const apiUrlTho = String(lay('THUEAPIBANK_API_URL', 'apiUrl') ?? '').trim();
  const pollRaw = Number(lay('THUEAPIBANK_POLL_MS', 'pollMs') ?? 8000);
  const pollMs = Number.isFinite(pollRaw) ? Math.max(5000, pollRaw) : 8000;
  const healthRaw = Number(lay('THUEAPIBANK_HEALTH_MS', 'healthMs') ?? 5000);
  const healthMs = Number.isFinite(healthRaw) ? Math.max(5000, healthRaw) : 5000;
  const primary = String(lay('THUEAPIBANK_PRIMARY', 'primary') ?? '').trim() === '1';

  const tienToTho = String(lay('THUEAPIBANK_PREFIX', 'tienTo') ?? '').trim().toUpperCase();
  const tienTo = /^[A-Z]{2,4}$/.test(tienToTho) ? tienToTho : TIEN_TO_MAC_DINH;

  // URL này cầm toàn bộ dòng tiền. HTTP trần = ai trên đường truyền cũng đọc
  // được. Ngoại lệ duy nhất: loopback (proxy nội bộ, chạy test) không qua mạng.
  const loopback = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:\/|$)/i.test(apiUrlTho);
  const apiUrl = /^https:\/\/[^\s]+$/i.test(apiUrlTho) || loopback ? apiUrlTho : '';

  return {
    soTaiKhoan,
    bankBin,
    chuTaiKhoan,
    apiUrl,
    apiUrlSai: Boolean(apiUrlTho) && !apiUrl,
    pollMs,
    healthMs,
    tienTo,
    primary,
    qrEnabled: Boolean(soTaiKhoan && /^\d{6}$/.test(bankBin)),
    pollEnabled: Boolean(apiUrl),
    checkoutEnabled: Boolean(soTaiKhoan && /^\d{6}$/.test(bankBin) && apiUrl),
  };
}

/** Nội dung chuyển khoản của một đơn: `<TIỀN TỐ><mã đơn>`. */
export function noiDungChuyen(tienTo, ma) {
  const tt = String(tienTo || '').trim().toUpperCase();
  const m = String(ma ?? '').replace(/\D/g, '');
  if (!/^[A-Z]{2,4}$/.test(tt)) throw new Error('Tiền tố dự án không hợp lệ.');
  if (!/^\d{8,12}$/.test(m)) throw new Error(`Mã đơn "${ma}" phải là 8–12 chữ số.`);
  return `${tt}${m}`;
}

/** Thông tin thanh toán cho một đơn, QR dựng OFFLINE tại máy chủ. */
export function taoThanhToan(cfg, { ma, soTien }) {
  if (!cfg.qrEnabled) return { ok: false, lyDo: 'Thiếu THUEAPIBANK_ACCOUNT_NO / THUEAPIBANK_BANK_BIN' };
  const noiDung = noiDungChuyen(cfg.tienTo, ma);
  const qr = taoChuoiVietQRChiTiet({
    bin: cfg.bankBin,
    soTaiKhoan: cfg.soTaiKhoan,
    soTien,
    noiDung,
  });
  if (!qr.chuoi) return { ok: false, lyDo: qr.lyDo };
  return {
    ok: true,
    noiDung,
    qrChuoi: qr.chuoi,
    bin: cfg.bankBin,
    soTaiKhoan: cfg.soTaiKhoan,
    chuTaiKhoan: cfg.chuTaiKhoan,
    nganHang: 'TPBank',
  };
}

/**
 * Chuẩn hoá payload thành danh sách giao dịch.
 *
 * Dữ liệu thật của TPBank V2 (đã gặp trên prod): mảng nằm ở `transactions`,
 * `amount` trả về dạng CHUỖI ("199000"), KHÔNG có `reference` — mã chống cộng
 * đúp phải là `transactionID`. Vẫn nhận thêm `data` / array root vì các bản API
 * khác nhau trả hình dạng khác nhau.
 */
export function layGiaoDich(payload) {
  if (!payload || typeof payload !== 'object') return [];
  let ds;
  if (Array.isArray(payload)) ds = payload;
  else if (Array.isArray(payload.transactions)) ds = payload.transactions;
  else if (Array.isArray(payload.data)) ds = payload.data;
  else if (payload.data && typeof payload.data === 'object') ds = [payload.data];
  else if (payload.transaction && typeof payload.transaction === 'object') ds = [payload.transaction];
  else return [];

  return ds
    .filter((x) => x && typeof x === 'object')
    .map((tx) => {
      const loaiTho = String(tx.type ?? tx.transferType ?? tx.CD ?? tx.creditDebit ?? '').trim().toUpperCase();
      // amount có thể là chuỗi "199000" — Number() xử lý được cả hai.
      const tienTho = Number(tx.amount ?? tx.transferAmount ?? tx.creditAmount ?? tx.Amount ?? 0);
      const soTien = Number.isFinite(tienTho) ? tienTho : 0;
      const laRa =
        loaiTho === 'OUT' || loaiTho === '-' || loaiTho === 'DEBIT' || loaiTho === 'DR' || soTien < 0;
      const maGiaoDich = String(tx.transactionID ?? tx.transactionId ?? tx.id ?? tx.tid ?? '').trim();
      return {
        maGiaoDich,
        reference: String(tx.reference ?? tx.referenceCode ?? tx.refNo ?? maGiaoDich ?? '').trim(),
        amount: Math.abs(soTien),
        type: laRa ? 'OUT' : 'IN',
        description: String(
          tx.description ?? tx.content ?? tx.transaction_content ?? tx.Description ?? tx.remark ?? tx.memo ?? '',
        ),
        transactionDateTime: tx.transactionDate ?? tx.transactionDateTime ?? tx.when ?? null,
        raw: tx,
      };
    });
}

/**
 * Bóc mã đơn khỏi nội dung chuyển khoản — CHỈ khi đó là đơn của OWay.
 *
 * Trả `{ ma, lyDo }`. `ma` null = không phải của mình, bỏ qua im lặng. Rất quan
 * trọng: feed có bao nhiêu giao dịch của dự án khác thì cũng không được log ầm ĩ
 * mỗi 8 giây.
 */
export function bocDon(noiDung, tienTo) {
  const tt = String(tienTo || '').trim().toUpperCase();
  if (!/^[A-Z]{2,4}$/.test(tt)) return { ma: null, lyDo: 'tiền tố không hợp lệ' };

  const sach = String(noiDung || '').toUpperCase();
  if (!sach.trim()) return { ma: null, lyDo: 'không có nội dung' };

  // 1) Có mã đơn của dự án KHÁC → của dự án khác, bỏ qua ngay. Một lần chuyển
  //    khoản chỉ được mang một mã đơn; hai mã thì không biết đường nào là thật.
  for (const khac of TIEN_TO_NGOAI) {
    if (khac === tt) continue;
    if (rxTienTo(khac).test(sach)) return { ma: null, lyDo: `của dự án khác (${khac})` };
  }

  // 2) Mã của mình, đúng boundary hai đầu.
  const m = sach.match(rxTienTo(tt));
  if (!m) return { ma: null, lyDo: 'không khớp tiền tố đơn của mình' };
  if (!/^\d{8,12}$/.test(m[1])) return { ma: null, lyDo: 'mã đơn sai định dạng' };
  return { ma: m[1], lyDo: '' };
}

/**
 * Một lượt đối soát. Không tự giữ trạng thái — sổ đơn ở `lib/kho.mjs`.
 *
 * Thứ tự kiểm tra là thứ tự an toàn, không đổi được:
 *   1 tiền vào, dương → 2 đúng tiền tố của mình → 3 đơn có thật
 *   → 4 đơn chưa chốt → 5 mã giao dịch chưa từng dùng → 6 đủ tiền → chốt
 */
export function doiSoatMotLuot({ payload, tienTo, layDon, daXuLy, chotDon, onCanhBao = () => {} }) {
  const txs = layGiaoDich(payload);
  const ket = { tong: txs.length, khop: 0, chot: 0, thieuTien: 0, boQua: 0 };

  for (const tx of txs) {
    if (tx.type !== 'IN' || !(tx.amount > 0)) {
      ket.boQua++;
      continue;
    }

    const { ma } = bocDon(tx.description, tienTo);
    if (!ma) {
      ket.boQua++;
      continue;
    }

    const don = layDon(ma);
    if (!don) {
      ket.boQua++;
      continue;
    }
    ket.khop++;

    if (don.trangThai !== 'cho-thanh-toan') {
      ket.boQua++;
      continue;
    }

    const maGiaoDich = tx.maGiaoDich || tx.reference;
    if (!maGiaoDich) {
      // Không có mã giao dịch thì không thể chống cộng đúp — không chốt mù.
      ket.boQua++;
      onCanhBao({
        khoa: `thieu-ma-gd:${don.ma}`,
        loai: 'doi-soat',
        mucDo: 'canh-bao',
        tieuDe: 'Giao dịch khớp đơn nhưng thiếu mã giao dịch',
        chiTiet: `Đơn ${don.ma} nhận ${tx.amount}đ nhưng payload không có transactionID. Cần đối soát tay.`,
        maDon: don.ma,
      });
      continue;
    }

    if (daXuLy(`thueapibank:${maGiaoDich}`)) {
      ket.boQua++;
      continue;
    }

    if (tx.amount < Number(don.soTien ?? 0)) {
      ket.thieuTien++;
      onCanhBao({
        khoa: `thieu-tien:${don.ma}:${maGiaoDich}`,
        loai: 'doi-soat',
        mucDo: 'canh-bao',
        tieuDe: 'Chuyển khoản thiếu tiền — cần đối soát',
        chiTiet: `Đơn ${don.ma} yêu cầu ${don.soTien}đ nhưng nhận ${tx.amount}đ (mã GD ${maGiaoDich}). Chưa chốt đơn.`,
        maDon: don.ma,
      });
      continue;
    }

    const daChot = chotDon(don, {
      soTienNhan: tx.amount,
      maGiaoDich,
      reference: tx.reference,
      luc: Date.now(),
      nguon: 'thueapibank-poll',
    });
    if (daChot) ket.chot++;
    else ket.boQua++;
  }
  return ket;
}

/** Che URL khỏi mọi chuỗi trước khi log — URL này là secret. */
export function anUrl(chuoi, apiUrl) {
  const s = String(chuoi ?? '');
  if (!apiUrl) return s;
  return s.split(apiUrl).join('<THUEAPIBANK_API_URL>');
}

// ---- Vòng đời: health probe + đối soát ----

const NGUONG_LOI = 2; // 2 lỗi liên tiếp → khóa
const NGUONG_HOI = 2; // 2 lần 200 liên tiếp → mở

export function taoBoDieuPhoi({
  cfg,
  layDonCho = () => [],
  layDon = () => null,
  daXuLy = () => false,
  chotDon = () => false,
  onCanhBao = () => {},
  onDoiTrangThai = () => {},
  fetchFn = fetch,
  khoaTay = false,
  log = console,
} = {}) {
  const trangThai = {
    autoKhoa: false,
    loiLienTiep: 0,
    thanhCongLienTiep: 0,
    lanKiemCuoi: 0,
    httpCuoi: null,
    loiCuoi: null,
    lanDoiSoatCuoi: 0,
  };

  let dangKiem = false;
  let dangDoiSoat = false;

  const thongTin = () => ({
    ...trangThai,
    khoaTay,
    khoa: khoaTay || trangThai.autoKhoa,
  });

  function ghiKetQua(ok, { http = null, loi = null } = {}) {
    trangThai.lanKiemCuoi = Date.now();
    trangThai.httpCuoi = http;
    trangThai.loiCuoi = ok ? null : anUrl(loi || `HTTP ${http ?? '?'}`, cfg.apiUrl).slice(0, 200);

    if (ok) {
      trangThai.thanhCongLienTiep++;
      trangThai.loiLienTiep = 0;
      if (trangThai.autoKhoa && trangThai.thanhCongLienTiep >= NGUONG_HOI) {
        trangThai.autoKhoa = false;
        log.log('[tpbank] health hồi phục — tự MỞ thanh toán');
        onDoiTrangThai('mo', thongTin());
      }
    } else {
      trangThai.loiLienTiep++;
      trangThai.thanhCongLienTiep = 0;
      if (!trangThai.autoKhoa && trangThai.loiLienTiep >= NGUONG_LOI) {
        trangThai.autoKhoa = true;
        log.warn(`[tpbank] health lỗi ${trangThai.loiLienTiep} lần (${trangThai.loiCuoi}) — tự KHÓA thanh toán`);
        onDoiTrangThai('khoa', thongTin());
      }
    }
  }

  async function goiApi() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const resp = await fetchFn(cfg.apiUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: ctrl.signal,
      });
      if (!resp?.ok) return { ok: false, http: resp?.status ?? null, loi: `HTTP ${resp?.status ?? '?'}` };
      let payload;
      try {
        payload = await resp.json();
      } catch {
        return { ok: false, http: resp.status, loi: 'JSON không hợp lệ' };
      }
      if (!payload || typeof payload !== 'object') return { ok: false, http: resp.status, loi: 'payload rỗng' };
      // TPBank V2 báo lỗi đồng bộ bằng HTTP 503 + {"status":"error","msg":"..."} —
      // nhưng vẫn phòng trường hợp 200 + status error.
      if (String(payload.status ?? '').toLowerCase() === 'error') {
        return { ok: false, http: resp.status, loi: String(payload.msg ?? 'status=error'), payload };
      }
      return { ok: true, http: resp.status, payload };
    } catch (e) {
      return { ok: false, http: null, loi: e?.name === 'AbortError' ? 'timeout 10s' : e?.message || String(e) };
    } finally {
      clearTimeout(timer);
    }
  }

  async function kiemSucKhoe() {
    if (!cfg.apiUrl || dangKiem) return thongTin();
    dangKiem = true;
    try {
      const kq = await goiApi();
      ghiKetQua(kq.ok, { http: kq.http, loi: kq.loi });
      return thongTin();
    } finally {
      dangKiem = false;
    }
  }

  async function doiSoatMotLan() {
    if (!cfg.apiUrl || dangDoiSoat) return { checked: 0, settled: 0, skipped: true };
    if (thongTin().khoa) return { checked: 0, settled: 0, skipped: 'khoa-thanh-toan' };

    let donCho = [];
    try {
      donCho = layDonCho() ?? [];
    } catch {
      donCho = [];
    }
    if (!donCho.length) return { checked: 0, settled: 0, skipped: 'khong-co-don-cho' };

    dangDoiSoat = true;
    trangThai.lanDoiSoatCuoi = Date.now();
    try {
      const kq = await goiApi();
      ghiKetQua(kq.ok, { http: kq.http, loi: kq.loi });
      if (!kq.ok) return { checked: 0, settled: 0, error: kq.loi };

      const ket = doiSoatMotLuot({
        payload: kq.payload,
        tienTo: cfg.tienTo,
        layDon,
        daXuLy,
        chotDon,
        onCanhBao,
      });
      return { checked: ket.tong, settled: ket.chot, ...ket };
    } catch (e) {
      ghiKetQua(false, { loi: e?.message || String(e) });
      return { checked: 0, settled: 0, error: String(e?.message || e) };
    } finally {
      dangDoiSoat = false;
    }
  }

  return { kiemSucKhoe, doiSoatMotLan, thongTin, _test: { ghiKetQua } };
}

export function startThueApiBank({ cfg, ...rest } = {}) {
  const bo = taoBoDieuPhoi({ cfg, ...rest });
  let healthTimer = null;
  let pollTimer = null;

  void bo.kiemSucKhoe();
  healthTimer = setInterval(() => void bo.kiemSucKhoe(), cfg.healthMs);
  pollTimer = setInterval(() => void bo.doiSoatMotLan(), cfg.pollMs);
  for (const t of [healthTimer, pollTimer]) if (typeof t.unref === 'function') t.unref();

  return {
    ...bo,
    stop() {
      clearInterval(healthTimer);
      clearInterval(pollTimer);
    },
  };
}
