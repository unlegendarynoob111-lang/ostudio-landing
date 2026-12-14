// Toàn bộ bề mặt HTTP.
//
// Thứ tự xử lý: host admin → tĩnh → public API → admin API. Mỗi nhánh kiểm quyền
// của riêng nó; không có nhánh nào "tin" nhánh trước đã kiểm hộ.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  guiJson, guiText, guiHtml, docJson, LoiHttp, clientIp, taoRateLimit,
  nguonHopLe, MIME,
} from './http.mjs';
import { dungDon } from './danh-muc.mjs';
import { taoThanhToan, noiDungChuyen, bocDon } from './thueapibank.mjs';
import { taoSvgQr } from './qr.mjs';
import { kyPhien, docCookie, taoSetCookie, batDauGoogle, doiCodeGoogle } from './admin-auth.mjs';

const HAN_TRA_CUU = 60 * 1000;
const HAN_TAO_DON = 20 * 1000;

export function taoRouter(deps) {
  const {
    goc, cfg, danhMuc, kho, adminAuth, khachAuth, thanhToan, giaoHang, nhaCungCap, license, bamIp, tpbank,
    thuMucKetQua, mauGiong,
  } = deps;

  const thuMucCongKhai = path.join(goc, 'public');
  const proxy = cfg.proxyCidrs;

  // Giọng OVoice: lấy một lần lúc khởi động. Tệp có thể không tồn tại (chưa
  // chạy tools/lay-giong) — khi đó trả mảng rỗng, giao diện ẩn phần chọn giọng.
  let _giong = null;
  function danhSachGiong() {
    if (_giong) return _giong;
    try {
      const tep = path.join(goc, 'giong-ovoice.json');
      _giong = fs.existsSync(tep) ? (JSON.parse(fs.readFileSync(tep, 'utf8')).giong ?? []) : [];
    } catch {
      _giong = [];
    }
    return _giong;
  }

  const hanTaoDon = taoRateLimit({
    cuaSoMs: HAN_TAO_DON,
    toiDa: Number(process.env.OWAY_LIMIT_TAO_DON ?? 8) || 8,
  });
  const hanTraCuu = taoRateLimit({ cuaSoMs: HAN_TRA_CUU, toiDa: 60 });
  const hanDangNhap = taoRateLimit({ cuaSoMs: 10 * 60 * 1000, toiDa: 10 });
  // Nghe thử tốn tiền thật mỗi lần gọi. 8 lần / 10 phút / IP là đủ để khách
  // chọn được giọng, không đủ để ai đó dùng shop làm máy đọc miễn phí.
  const hanNgheThu = taoRateLimit({ cuaSoMs: 10 * 60 * 1000, toiDa: 8 });

  // Danh mục đã lọc theo `bat` và đúng hình dạng cho giao diện.
  const hangCongKhai = () => ({
    ten: cfg.ten,
    phienBan: danhMuc.phienBan,
    danhMuc: danhMuc.danhMuc,
    model: danhMuc.model,
    faq: danhMuc.faq,
    sanPham: danhMuc.sanPhamBat().map((p) => ({
      id: p.id,
      ten: p.ten,
      danhMuc: p.danhMuc,
      moTa: p.moTa,
      gia: p.gia,
      donVi: p.donVi,
      art: p.art,
      kieuGiao: p.kieuGiao,
      license: p.license,
      giong: p.giong ?? null,
    })),
    goi: danhMuc.goiBat().map((g) => ({
      id: g.id,
      ten: g.ten,
      gia: g.gia,
      credit: g.credit,
      moTa: g.moTa,
      quyenLoi: g.quyenLoi,
      noiBat: g.noiBat,
    })),
    // Danh sách giọng cho ô chọn ở trang chủ. Cùng nguồn với /api/cau-hinh.
    giong: danhSachGiong(),
    thanhToan: { bat: cfg.moBan && Boolean(tpbank.qrEnabled && tpbank.pollEnabled) },
    lienHe: cfg.lienHe,
  });

  const hostAdmin = cfg.admin.host;
  const laHostAdmin = (req) => {
    const host = String(req.headers.host ?? '').split(':')[0].toLowerCase();
    if (hostAdmin) return host === hostAdmin || host === `www.${hostAdmin}`;
    // Chưa đặt OWAY_ADMIN_HOST: chỉ cho localhost/127.0.0.1 — đúng cho máy dev,
    // và trên prod thì admin TẮT thay vì mở toang cho cả domain.
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  };
  // Host admin phục vụ panel, không phục vụ cửa hàng — trừ khi cửa hàng chưa có
  // host riêng (máy dev chưa đặt OWAY_ADMIN_HOST): lúc đó panel nằm ở /admin và
  // mọi đường khác vẫn là cửa hàng, để không phải chạy hai cổng chỉ để xem UI.
  const adminChiemHost = Boolean(hostAdmin);

  const trongNgay = (don) => {
    const an = { ...don };
    delete an.biMat;
    delete an.ipHash;
    delete an.nhatKy;
    delete an.keysTam;
    return an;
  };

  /** Bản đơn cho người mua: không lộ mã tra cứu, không lộ log nội bộ. */
  function donChoKhach(don, { chu = false } = {}) {
    const daTra = ['da-thanh-toan', 'da-giao', 'cho-giao', 'dang-giao'].includes(don.trangThai);
    const tt = daTra ? null : taoThanhToan(tpbank, { ma: don.ma, soTien: don.soTien });
    return {
      ma: don.ma,
      luc: don.luc,
      hetHanLuc: don.hetHanLuc,
      trangThai: don.trangThai,
      soTien: don.soTien,
      mon: don.mon.map((m) => ({ id: m.id, ten: m.ten, soLuong: m.soLuong, gia: m.gia, donVi: m.donVi })),
      khach: { ten: don.khach.ten, email: don.khach.email },
      ghiChu: don.ghiChu,
      daTra,
      daTraLuc: don.daTraLuc ?? null,
      soTienNhan: don.soTienNhan ?? null,
      maGiaoDich: don.maGiaoDich ?? null,
      thanhToan: tt?.ok
        ? {
          noiDung: tt.noiDung,
          bin: tt.bin,
          nganHang: tt.nganHang,
          soTaiKhoan: tt.soTaiKhoan,
          chuTaiKhoan: tt.chuTaiKhoan,
          soTien: don.soTien,
          qrUrl: `/api/don/${don.ma}/qr.svg?ct=${encodeURIComponent(chu ? don.biMat : '')}`,
        }
        : null,
      khoaThanhToan: thanhToan.thongTin().khoa,
      giaoHang: don.giaoHang ?? null,
      choThuCong: don.choThuCong ?? null,
      loiGiao: don.loiGiao ?? null,
    };
  }

  async function phucVuTinh(req, res, duong) {
    // Chỉ phục vụ trong public/. Mọi đầu vào phải đi qua ba cửa: giải mã an toàn,
    // từ chối đường dẫn tuyệt đối / có "..", rồi kiểm lại tiền tố sau khi resolve.
    // Kiểm mỗi ".." ở chuỗi thô là chưa đủ với Windows ("..\\", "\", "C:").
    let giaiMa;
    try {
      giaiMa = decodeURIComponent(duong);
    } catch {
      return guiText(res, 400, 'Đường dẫn không hợp lệ.');
    }
    if (giaiMa.includes('\0')) return guiText(res, 400, 'Đường dẫn không hợp lệ.');
    const tuongDoi = path.normalize(giaiMa).replace(/^[\\/]+/, '');
    if (tuongDoi.split(/[\\/]/).includes('..')) return guiText(res, 403, 'Không có quyền.');
    // Kiểm tuyệt đối SAU khi đã bỏ dấu "/" đầu: "/admin.html" là đường dẫn URL,
    // không phải đường dẫn tuyệt đối trên đĩa.
    if (/^[a-z]:/i.test(tuongDoi)) return guiText(res, 403, 'Không có quyền.');

    const tep = path.resolve(thuMucCongKhai, tuongDoi);
    if (tep !== thuMucCongKhai && !tep.startsWith(thuMucCongKhai + path.sep)) {
      return guiText(res, 403, 'Không có quyền.');
    }
    let stat;
    try {
      stat = fs.statSync(tep);
    } catch {
      return null;
    }
    if (!stat.isFile()) return null;
    const type = MIME[path.extname(tep).toLowerCase()] ?? 'application/octet-stream';
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag });
      return res.end();
    }
    const headers = {
      'Content-Type': type,
      'Content-Length': stat.size,
      ETag: etag,
      'Cache-Control': type.startsWith('text/html') ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(tep).pipe(res);
  }

  // ---------- API công khai ----------

  async function apiCauHinh(req, res) {
    const tt = thanhToan.thongTin();
    // Giao diện cần biết có bật đăng nhập không để hiện/ẩn nút. Không trả email
    // hay `sub` ở đây — thông tin tài khoản chỉ lộ qua /api/khach/toi sau khi
    // đã xác thực.
    const khach = khachAuth?.phienTuReq(req) ?? null;
    guiJson(res, 200, {
      ten: cfg.ten,
      moBan: cfg.moBan,
      phienBanDanhMuc: danhMuc.phienBan,
      thanhToan: {
        bat: Boolean(tpbank.qrEnabled && tpbank.pollEnabled) && !tt.khoa && cfg.moBan,
        khoa: tt.khoa,
        khoaTay: tt.khoaTay,
        nganHang: 'TPBank',
        bin: tpbank.bankBin,
        soTaiKhoan: tpbank.soTaiKhoan,
        chuTaiKhoan: tpbank.chuTaiKhoan,
        tienTo: tpbank.tienTo,
      },
      lienHe: cfg.lienHe,
      nhaCungCap: { sanSang: nhaCungCap.sanSang },
      // Danh sách giọng để khách chọn. Đọc tệp một lần lúc khởi động (ở dưới),
      // không đọc lại mỗi request: danh sách này đổi rất ít.
      giong: danhSachGiong(),
      dangNhap: {
        google: Boolean(khachAuth?.bat),
        daDangNhap: Boolean(khach),
        // Chỉ tên hiển thị để vẽ nút "Xin chào …"; email đầy đủ để ở endpoint riêng.
        ten: khach?.ten ?? null,
      },
    });
  }

  async function apiTaoDon(req, res) {
    if (!nguonHopLe(req)) throw new LoiHttp(403, 'Nguồn gửi không hợp lệ.');
    const ip = clientIp(req.headers, req.socket.remoteAddress, proxy);
    if (!hanTaoDon(bamIp(ip))) throw new LoiHttp(429, 'Bạn tạo đơn quá nhanh — thử lại sau vài phút.');
    if (!cfg.moBan) throw new LoiHttp(503, 'Shop tạm đóng — quay lại sau nhé.');

    const body = await docJson(req, 32 * 1024);
    const kq = dungDon(danhMuc, body.gioHang ?? body.mon);
    if (!kq.ok) throw new LoiHttp(400, kq.loi);

    const khach = body.khach ?? {};
    const ten = String(khach.ten ?? '').trim();
    const lienHe = String(khach.lienHe ?? '').trim();
    const email = String(khach.email ?? '').trim();
    // Đã đăng nhập thì gắn đơn vào `sub` của Google, không chỉ email: người dùng
    // đổi email hiển thị vẫn thấy đơn cũ, và không ai nhận được đơn của người
    // khác bằng cách khai đúng một địa chỉ email.
    const phienKhach = khachAuth?.phienTuReq(req) ?? null;
    if (ten.length < 2) throw new LoiHttp(400, 'Cho shop biết tên bạn (tối thiểu 2 ký tự).');
    if (lienHe.length < 4 && !/^\S+@\S+\.\S+$/.test(email)) {
      throw new LoiHttp(400, 'Cho shop cách liên hệ: số điện thoại, Zalo, hoặc email.');
    }
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw new LoiHttp(400, 'Email không hợp lệ.');

    const don = kho.taoDon({
      mon: kq.mon,
      soTien: kq.soTien,
      khach: {        ten,
        lienHe,
        // Đăng nhập rồi thì lấy email của tài khoản, không lấy email khách gõ tay:
        // hai người khai cùng một địa chỉ là chuyện có thật, và trùng email sẽ
        // làm lẫn đơn khi tra theo email.
        email: phienKhach?.email || email,
        sub: phienKhach?.sub ?? null,
      },
      ghiChu: String(body.ghiChu ?? '').trim().slice(0, 1000),
      nguon: 'web',
      ipHash: bamIp(ip),
    });

    // Đơn 0đ: nhân bản giọng miễn phí là món thật nhưng không có đồng nào đi qua
    // ngân hàng, nên hai điều kiện bên dưới — có URL đối soát, có tài khoản nhận
    // tiền — không áp dụng. Chốt luôn với số tiền nhận 0 rồi đẩy sang giao tay.
    // KHÔNG dựng mã QR: VietQR với số tiền 0 là mã hỏng, và khách không có gì để
    // chuyển.
    if (don.soTien === 0) {
      const daChot = kho.chotDon(don, {
        soTienNhan: 0,
        maGiaoDich: `mien-phi:${don.ma}`,
        reference: null,
        luc: Date.now(),
        nguon: 'mien-phi',
      });
      if (!daChot) throw new LoiHttp(503, 'Không chốt được đơn miễn phí — thử lại.');
      const d = kho.layDon(don.ma) ?? don;
      void giaoHang.chay(d);
      guiJson(res, 200, {
        ok: true,
        ma: d.ma,
        ct: d.biMat,
        soTien: 0,
        mienPhi: true,
        hetHanLuc: null,
        thanhToan: null,
        don: donChoKhach(d, { chu: true }),
      });
      return;
    }

    // Không có URL đối soát thì đơn này KHÔNG BAO GIỜ tự chốt: khách quét QR,
    // tiền vào tài khoản, màn hình đứng nguyên "chờ thanh toán". Không bán được
    // trong trạng thái đó — từ chối tạo đơn còn hơn để khách trả tiền vào chỗ mù.
    if (!tpbank.pollEnabled) {
      kho.huyDon(don.ma, 'máy chủ chưa cấu hình đối soát');
      throw new LoiHttp(503, 'Shop chưa nối được cổng đối soát ngân hàng — chưa nhận chuyển khoản lúc này.');
    }

    const tt = taoThanhToan(tpbank, { ma: don.ma, soTien: don.soTien });
    if (!tt.ok) {
      kho.huyDon(don.ma, 'chưa cấu hình tài khoản nhận tiền');
      throw new LoiHttp(503, `Shop chưa nhận chuyển khoản được: ${tt.lyDo}`);
    }

    guiJson(res, 200, {
      ok: true,
      ma: don.ma,
      ct: don.biMat,
      soTien: don.soTien,
      hetHanLuc: don.hetHanLuc,
      thanhToan: {
        noiDung: tt.noiDung,
        bin: tt.bin,
        nganHang: tt.nganHang,
        soTaiKhoan: tt.soTaiKhoan,
        chuTaiKhoan: tt.chuTaiKhoan,
        qrChuoi: tt.qrChuoi,
        qrUrl: `/api/don/${don.ma}/qr.svg?ct=${encodeURIComponent(don.biMat)}`,
      },
      don: donChoKhach(don, { chu: true }),
    });
  }

  async function apiTraCuu(req, res, ma, url) {
    const ip = clientIp(req.headers, req.socket.remoteAddress, proxy);
    if (!hanTraCuu(bamIp(ip))) throw new LoiHttp(429, 'Tra cứu quá nhanh — thử lại sau.');

    const ct = String(url.searchParams.get('ct') ?? '');
    const don = ct ? kho.timDonTheoBiMat(ma, ct) : null;
    if (!don) throw new LoiHttp(404, 'Không tìm thấy đơn. Kiểm tra lại mã đơn và mã tra cứu.');

    // Đơn chờ quá hạn thì đóng lại ngay khi có người mở, để panel không đầy đơn chết.
    if (don.trangThai === 'cho-thanh-toan' && Date.now() > don.hetHanLuc) {
      kho.huyDon(don.ma, 'quá hạn thanh toán');
    }
    guiJson(res, 200, { ok: true, don: donChoKhach(kho.layDon(ma) ?? don, { chu: true }) });
  }

  async function apiQr(req, res, ma, url) {
    const ct = String(url.searchParams.get('ct') ?? '');
    const don = ct ? kho.timDonTheoBiMat(ma, ct) : null;
    if (!don) return guiText(res, 404, 'Không tìm thấy đơn.');
    if (don.trangThai !== 'cho-thanh-toan' || Date.now() > don.hetHanLuc) {
      return guiText(res, 410, 'Đơn đã đóng.');
    }
    const tt = taoThanhToan(tpbank, { ma: don.ma, soTien: don.soTien });
    if (!tt.ok) return guiText(res, 503, 'Chưa dựng được mã QR.');
    const svg = taoSvgQr(tt.qrChuoi, { px: 8 });
    res.writeHead(200, {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(svg);
  }

  // ---------- API quản trị ----------

  function yeuCauAdmin(req, res) {
    if (!laHostAdmin(req)) {
      guiJson(res, 404, { loi: 'Không tìm thấy.' });
      return null;
    }
    const phien = adminAuth.phienTuReq(req);
    if (!phien) {
      guiJson(res, 401, { loi: 'Chưa đăng nhập quản trị.' });
      return null;
    }
    return phien;
  }

  const secureCookie = cfg.mien.startsWith('https://');

  async function apiAdmin(req, res, url) {
    const p = url.pathname;

    // Đăng nhập / đăng xuất: chỉ mở trên host admin.
    if (p === '/api/admin/session' && req.method === 'GET') {
      if (!laHostAdmin(req)) return guiJson(res, 404, { loi: 'Không tìm thấy.' });
      const phien = adminAuth.phienTuReq(req);
      return guiJson(res, phien ? 200 : 401, phien
        ? { ok: true, email: phien.email ?? null, via: phien.via ?? 'password', googleBat: adminAuth.coGoogle }
        : { ok: false, googleBat: adminAuth.coGoogle, matKhauBat: adminAuth.coMatKhau });
    }

    if (p === '/api/admin/login' && req.method === 'POST') {
      if (!laHostAdmin(req)) return guiJson(res, 404, { loi: 'Không tìm thấy.' });
      if (!nguonHopLe(req)) throw new LoiHttp(403, 'Nguồn gửi không hợp lệ.');
      if (!adminAuth.bat) return guiJson(res, 503, { loi: 'Quản trị chưa được cấu hình.' });
      const ip = clientIp(req.headers, req.socket.remoteAddress, proxy);
      if (!hanDangNhap(bamIp(ip))) throw new LoiHttp(429, 'Sai quá nhiều lần — thử lại sau 10 phút.');
      const body = await docJson(req, 4096);
      if (!adminAuth.kiemMatKhau(body.matKhau)) {
        setTimeout(() => {}, 250); // làm chậm dò mật khẩu, không cần chính xác tuyệt đối
        return guiJson(res, 401, { loi: 'Sai mật khẩu.' });
      }
      const token = kyPhien(cfg.phienSecret, { p: 'admin', via: 'password', email: 'admin' }, 8 * 3600);
      return guiJson(res, 200, { ok: true }, {
        'Set-Cookie': taoSetCookie(adminAuth.TEN_COOKIE, token, { maxAge: 8 * 3600, secure: secureCookie }),
      });
    }

    if (p === '/api/admin/logout' && req.method === 'POST') {
      if (!laHostAdmin(req)) return guiJson(res, 404, { loi: 'Không tìm thấy.' });
      return guiJson(res, 200, { ok: true }, {
        'Set-Cookie': taoSetCookie(adminAuth.TEN_COOKIE, '', { maxAge: 0, secure: secureCookie }),
      });
    }


    if (p === '/api/admin/google/start' && req.method === 'GET') {
      if (!laHostAdmin(req) || !adminAuth.coGoogle) return guiJson(res, 404, { loi: 'Không tìm thấy.' });
      const { url: u, state } = batDauGoogle(
        { google: { clientId: cfg.admin.googleClientId, clientSecret: cfg.admin.googleClientSecret, redirectUri: cfg.admin.googleRedirectUri } },
        { mien: cfg.mien },
      );
      return guiJson(res, 200, { ok: true, url: u }, {
        'Set-Cookie': taoSetCookie(adminAuth.TEN_FLOW, state, { maxAge: 600, secure: secureCookie }),
      });
    }

    if (p === '/api/admin/google/callback' && req.method === 'GET') {
      if (!laHostAdmin(req) || !adminAuth.coGoogle) return guiHtml(res, 404, 'Không tìm thấy.');
      const state = docCookie(req, adminAuth.TEN_FLOW);
      if (!state || state !== String(url.searchParams.get('state') ?? '')) {
        return guiHtml(res, 400, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Thử lại.');
      }
      const code = String(url.searchParams.get('code') ?? '');
      if (!code) return guiHtml(res, 400, 'Google không trả mã đăng nhập.');
      const kq = await doiCodeGoogle(
        { google: { clientId: cfg.admin.googleClientId, clientSecret: cfg.admin.googleClientSecret, redirectUri: cfg.admin.googleRedirectUri } },
        code,
      );
      if (!kq.ok) return guiHtml(res, 401, `Đăng nhập thất bại: ${kq.loi}`);
      if (!adminAuth.emailDuocPhep(kq.email)) {
        return guiHtml(res, 403, `Email ${kq.email} không có quyền quản trị.`);
      }
      const token = kyPhien(cfg.phienSecret, { p: 'admin', via: 'google', email: kq.email, sub: kq.sub }, 8 * 3600);
      res.writeHead(302, {
        Location: '/admin',
        'Set-Cookie': [
          taoSetCookie(adminAuth.TEN_COOKIE, token, { maxAge: 8 * 3600, secure: secureCookie }),
          taoSetCookie(adminAuth.TEN_FLOW, '', { maxAge: 0, secure: secureCookie }),
        ],
      });
      return res.end();
    }

    // Từ đây trở xuống đều cần phiên.
    if (!p.startsWith('/api/admin/')) return false;
    const phien = yeuCauAdmin(req, res);
    if (!phien) return true;

    if (p === '/api/admin/tong-quan' && req.method === 'GET') {
      const tu = Number(url.searchParams.get('tu') ?? 0) || 0;
      const tt = thanhToan.thongTin();
      return guiJson(res, 200, {
        ok: true,
        thongKe: kho.thongKe({ tu }),
        thanhToan: { ...tt, bat: cfg.moBan && !tt.khoa, tienTo: tpbank.tienTo },
        canhBao: kho.danhSachCanhBao().slice(0, 20),
        nhaCungCap: { ten: nhaCungCap.ten, sanSang: nhaCungCap.sanSang },
        license: { coKhoaKy: Boolean(license.priv) },
        kho: kho.soSan(),
      });
    }

    if (p === '/api/admin/don' && req.method === 'GET') {
      const ds = kho.danhSachDon({
        trangThai: url.searchParams.get('trangThai') || null,
        tim: url.searchParams.get('tim') ?? '',
        tu: Number(url.searchParams.get('tu') ?? 0) || null,
        gioiHan: Math.min(500, Number(url.searchParams.get('gioiHan') ?? 200) || 200),
      });
      return guiJson(res, 200, { ok: true, don: ds.map(trongNgay) });
    }

    const mDon = /^\/api\/admin\/don\/([0-9]{4,20})(?:\/([a-z-]+))?$/.exec(p);
    if (mDon) {
      const ma = mDon[1];
      const hanhDong = mDon[2] ?? '';
      const don = kho.layDon(ma);
      if (!don) return guiJson(res, 404, { loi: 'Không tìm thấy đơn.' });

      if (!hanhDong && req.method === 'GET') return guiJson(res, 200, { ok: true, don: trongNgay(don) });

      if (hanhDong === 'giao' && req.method === 'POST') {
        if (don.trangThai !== 'da-thanh-toan' && don.trangThai !== 'cho-giao') {
          return guiJson(res, 409, { loi: `Đơn đang ở trạng thái "${don.trangThai}", không giao tay được.` });
        }
        kho.capNhatDon(ma, { trangThai: 'da-giao', giaoHang: { luc: Date.now(), keys: don.keysTam ?? [], ketQua: [], ghiChu: 'Giao tay từ panel' } }, 'giao-tay');
        return guiJson(res, 200, { ok: true });
      }

      if (hanhDong === 'huy' && req.method === 'POST') {
        const ok = kho.huyDon(ma, 'huỷ từ panel');
        return guiJson(res, ok ? 200 : 409, ok ? { ok: true } : { loi: 'Không huỷ được đơn này.' });
      }

      if (hanhDong === 'giao-lai' && req.method === 'POST') {
        if (!['da-thanh-toan', 'cho-giao', 'dang-giao'].includes(don.trangThai)) {
          return guiJson(res, 409, { loi: 'Chỉ giao lại đơn đã trả tiền.' });
        }
        void giaoHang.chay(don);
        return guiJson(res, 200, { ok: true });
      }
      return guiJson(res, 405, { loi: 'Hành động không hợp lệ.' });
    }

    if (p === '/api/admin/canh-bao' && req.method === 'GET') {
      return guiJson(res, 200, { ok: true, canhBao: kho.danhSachCanhBao({ chuaXuLy: url.searchParams.get('tatCa') !== '1' }) });
    }

    if (p === '/api/admin/canh-bao' && req.method === 'POST') {
      const body = await docJson(req, 4096);
      const ok = kho.xuLyCanhBao(String(body.khoa ?? ''), String(body.ghiChu ?? ''));
      return guiJson(res, ok ? 200 : 404, ok ? { ok: true } : { loi: 'Không tìm thấy cảnh báo.' });
    }

    if (p === '/api/admin/doi-soat' && req.method === 'POST') {
      const kq = await thanhToan.doiSoatMotLan();
      return guiJson(res, 200, { ok: true, ketQua: kq });
    }

    if (p === '/api/admin/kiem-ngan-hang' && req.method === 'POST') {
      const tt = await thanhToan.kiemSucKhoe();
      return guiJson(res, 200, { ok: true, thanhToan: tt });
    }

    if (p === '/api/admin/xuat' && req.method === 'GET') {
      const tu = Number(url.searchParams.get('tu') ?? 0) || 0;
      const den = Number(url.searchParams.get('den') ?? Date.now()) || Date.now();
      const ds = kho.danhSachDon({ tu, den, gioiHan: 100000 });
      const dong = ['ma,luc,trangThai,soTien,soTienNhan,khach,lienHe,email,mon'];
      for (const d of ds) {
        const mon = d.mon.map((m) => `${m.ten} x${m.soLuong}`).join(' | ');
        const esc = (x) => `"${String(x ?? '').replace(/"/g, '""')}"`;
        dong.push([d.ma, new Date(d.luc).toISOString(), d.trangThai, d.soTien, d.soTienNhan ?? '', d.khach?.ten ?? '', d.khach?.lienHe ?? '', d.khach?.email ?? '', esc(mon)].join(','));
      }
      return guiText(res, 200, dong.join('\n'), {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="oway-don-${new Date().toISOString().slice(0, 10)}.csv"`,
      });
    }

    if (p === '/api/admin/sao-luu' && req.method === 'POST') {
      const ten = kho.saoLuu();
      return guiJson(res, 200, { ok: true, ten });
    }

    if (p === '/api/admin/kiem-tra-tien-to' && req.method === 'GET') {
      // Chỉ để kiểm: đọc feed thật, đếm đơn khớp tiền tố của các dự án khác.
      // Không trả payload gốc — nội dung giao dịch là dữ liệu khách.
      const r = await thanhToan.doiSoatMotLan();
      return guiJson(res, 200, { ok: true, ketQua: r, tienTo: tpbank.tienTo });
    }

    return guiJson(res, 404, { loi: 'Không tìm thấy.' });
  }

  // ---------- Điều phối ----------

  return async function router(req, res) {
    const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
    const p = url.pathname;
    const method = req.method ?? 'GET';

    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );

    try {
      if (p.startsWith('/api/admin/')) return await apiAdmin(req, res, url);

      if (p === '/api/cau-hinh' && method === 'GET') return await apiCauHinh(req, res);

    // Nghe thử: trả MẪU CỐ ĐỊNH của giọng, sinh một lần rồi cache trên đĩa.
    // Không đọc câu khách gõ: mỗi lần gọi là một lần trả tiền cho OVoice, và
    // hàng trăm khách bấm thử là hàng trăm lần trả cho cùng một câu.
    if (p === '/api/nghe-thu' && method === 'GET') {
      const giong = String(url.searchParams.get('giong') ?? '').trim();
      if (!giong) return guiJson(res, 400, { loi: 'thiếu giọng' });
      if (!nhaCungCap.sanSangCho?.({ danhMuc: 'Giọng nói' })) {
        return guiJson(res, 503, { loi: 'Chưa bật đọc thử.' });
      }
      const ipThu = clientIp(req.headers, req.socket.remoteAddress, proxy);
      // Chỉ giới hạn khi phải SINH mẫu (tốn tiền). Mẫu đã có thì trả free — khách
      // nghe lại vài lần là chuyện bình thường.
      if (!mauGiong.daCo(giong) && !hanNgheThu(bamIp(ipThu))) {
        return guiJson(res, 429, { loi: 'Thử quá nhiều giọng mới — chờ vài phút.' });
      }
      const kq = await mauGiong.layMau(giong);
      if (!kq.ok) return guiJson(res, 502, { loi: kq.loi });
      return guiJson(res, 200, { ok: true, url: kq.url, moi: kq.moi === true });
    }

    // ── Đăng nhập khách bằng Google ──
    // Chỉ có Google: không mật khẩu, không đăng ký, không email "quên mật khẩu".
    // Mỗi tài khoản đăng nhập bằng Gmail của chính họ; đơn gắn vào `sub` của
    // Google, nên đổi email hiển thị vẫn thấy đơn cũ.
    if (p === '/api/khach/google/start' && req.method === 'GET') {
      if (!khachAuth?.bat) return guiJson(res, 404, { loi: 'Chưa bật đăng nhập Google.' });
      // Dùng `khachAuth.google` — đã qua `cauHinhKhachGoogle`, tức đã fallback sang
      // client của admin khi chưa khai client riêng. Đọc thẳng
      // `cfg.google.khachClientId` sẽ ra chuỗi rỗng và URL mất `client_id`,
      // Google trả `invalid_request` ngay ở bước đăng nhập.
      const { url: u, state } = batDauGoogle({ google: khachAuth.google }, { mien: cfg.mien });
      return guiJson(res, 200, { ok: true, url: u }, {
        'Set-Cookie': taoSetCookie(khachAuth.TEN_FLOW, state, { maxAge: 600, secure: secureCookie }),
      });
    }

    if (p === '/api/khach/google/callback' && req.method === 'GET') {
      if (!khachAuth?.bat) return guiHtml(res, 404, 'Không tìm thấy.');
      const state = docCookie(req, khachAuth.TEN_FLOW);
      if (!state || state !== String(url.searchParams.get('state') ?? '')) {
        return guiHtml(res, 400, 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Thử lại.');
      }
      const code = String(url.searchParams.get('code') ?? '');
      if (!code) return guiHtml(res, 400, 'Google không trả mã đăng nhập. Thử lại.');
      const kq = await doiCodeGoogle({ google: khachAuth.google }, code);
      if (!kq.ok) return guiHtml(res, 400, `Đăng nhập không thành công: ${kq.loi}`);

      const phien = khachAuth.taoPhienKhach({ sub: kq.sub, email: kq.email });
      // Hai cookie cùng lúc: đặt phiên, xoá state tạm. Phải là MẢNG — nối bằng
      // dấu phân cách sẽ tạo một Set-Cookie sai cú pháp và không cookie nào được đặt.
      return guiHtml(res, 302, '', {
        Location: '/tai-khoan',
        'Set-Cookie': [
          khachAuth.cookiePhien(phien, secureCookie),
          taoSetCookie(khachAuth.TEN_FLOW, '', { maxAge: 0, secure: secureCookie }),
        ],
      });
    }

    if (p === '/api/khach/thoat' && req.method === 'POST') {
      return guiJson(res, 200, { ok: true }, {
        'Set-Cookie': khachAuth?.cookieXoa(secureCookie) ?? '',
      });
    }

    // Thông tin tài khoản đang đăng nhập + danh sách đơn của chính họ.
    // Trả 200 kèm `daDangNhap:false` thay vì 401: "chưa đăng nhập" là trạng thái
    // bình thường của trang này, không phải lỗi. Trả 401 làm trình duyệt ghi một
    // dòng đỏ và người vận hành tưởng shop hỏng.
    if (p === '/api/khach/toi' && req.method === 'GET') {
      const khach = khachAuth?.phienTuReq(req);
      if (!khach) return guiJson(res, 200, { ok: true, daDangNhap: false });
      const donCuaToi = Object.values(kho.xuat?.()?.don ?? {})
        .filter((d) => d.khach?.sub === khach.sub)
        .sort((a, b) => (b.luc ?? 0) - (a.luc ?? 0))
        .slice(0, 50)
        .map((d) => ({
          ma: d.ma,
          luc: d.luc,
          trangThai: d.trangThai,
          soTien: d.soTien,
          mon: (d.mon ?? []).map((m) => ({ ten: m.ten, soLuong: m.soLuong })),
          daTra: ['da-thanh-toan', 'da-giao', 'cho-giao', 'dang-giao'].includes(d.trangThai),
        }));
      return guiJson(res, 200, {
        ok: true,
        daDangNhap: true,
        email: khach.email,
        ten: khach.ten,
        anh: khach.anh,
        don: donCuaToi,
      });
    }
      if (p === '/api/hang' && method === 'GET') return guiJson(res, 200, hangCongKhai());
      if (p === '/api/don' && method === 'POST') return await apiTaoDon(req, res);

      const mTraCuu = /^\/api\/don\/([0-9]{4,20})$/.exec(p);
      if (mTraCuu && method === 'GET') return await apiTraCuu(req, res, mTraCuu[1], url);

      const mQr = /^\/api\/don\/([0-9]{4,20})\/qr\.svg$/.exec(p);
      if (mQr && method === 'GET') return await apiQr(req, res, mQr[1], url);

      if (p === '/healthz') return guiJson(res, 200, { ok: true, luc: Date.now() });

      if (p.startsWith('/api/')) return guiJson(res, 404, { loi: 'Không tìm thấy.' });

      if (method !== 'GET' && method !== 'HEAD') return guiText(res, 405, 'Phương thức không được phép.');

      // Host admin riêng: chỉ /admin và tài nguyên; mọi đường khác về /admin.
      if (laHostAdmin(req) && adminChiemHost) {
        if (p === '/admin' || p === '/admin/') return await phucVuTinh(req, res, '/admin.html');
        if (p === '/') return res.writeHead(302, { Location: '/admin' }).end();
      }

      if (p === '/admin' || p === '/admin/') {
        if (!laHostAdmin(req)) return guiText(res, 404, 'Không tìm thấy.');
        return await phucVuTinh(req, res, '/admin.html');
      }

      // Đường dẫn có dấu hiệu thoát thư mục bị từ chối NGAY, trước khi rơi về
      // index.html — trả 200 kèm trang chủ cho một URL kiểu /%2e%2e/ là hành vi
      // gây nhầm lẫn cho cả người đọc log lẫn máy quét.
      if (/%2e|\.\.|%5c|\\/i.test(p)) return guiText(res, 400, 'Đường dẫn không hợp lệ.');

      // Pretty URL cho trang đơn: /don/20000001
      const mDonKhach = /^\/don\/([0-9]{4,20})$/.exec(p);
      if (mDonKhach) return await phucVuTinh(req, res, '/don.html');

      // Kết quả nhà cung cấp trả (mp3/mp4). Nằm ngoài `public/` nên phải phục vụ
      // riêng, và phải chặn thoát thư mục: tên tệp do máy sinh, nhưng đường dẫn
      // vẫn đến từ URL.
      if (p.startsWith('/ket-qua/')) {
        const ten = p.slice('/ket-qua/'.length);
        // `/ket-qua/mau-giong/<id>.mp3` là mẫu nghe thử, nằm trong thư mục con.
        let goc = thuMucKetQua;
        let tenTep = ten;
        const m = /^mau-giong\/([a-zA-Z0-9_-]{1,64}\.mp3)$/.exec(ten);
        if (m) {
          goc = path.join(thuMucKetQua, 'mau-giong');
          tenTep = m[1];
        } else if (!/^[a-zA-Z0-9._-]{1,120}$/.test(ten)) {
          return guiText(res, 400, 'Tên tệp không hợp lệ.');
        }
        const tep = path.join(goc, tenTep);
        if (!fs.existsSync(tep) || !fs.statSync(tep).isFile()) return guiText(res, 404, 'Không tìm thấy.');
        const type = tenTep.endsWith('.mp4') ? 'video/mp4'
          : tenTep.endsWith('.png') ? 'image/png'
            : tenTep.endsWith('.jpg') ? 'image/jpeg' : 'audio/mpeg';
        const st = fs.statSync(tep);
        res.writeHead(200, {
          'Content-Type': type,
          'Content-Length': st.size,
          'Cache-Control': 'private, max-age=3600',
        });
        return fs.createReadStream(tep).pipe(res);
      }

      // /tai-khoan là trang riêng, không phải index. Không khai ở đây thì nó rơi
      // vào SPA-fallback và khách thấy trang chủ thay vì tài khoản của mình.
      if (p === '/tai-khoan' || p === '/tai-khoan/') return await phucVuTinh(req, res, '/tai-khoan.html');

      const duong = p === '/' ? '/index.html' : p;
      const kq = await phucVuTinh(req, res, duong);
      if (kq === null) {
        // Chỉ SPA-fallback cho đường dẫn không có đuôi tệp. Trả trang chủ kèm 200
        // cho "/server.mjs" hay "/%2e%2e/..." là che mất lỗi 404 thật và làm log
        // nhiễu khi có máy quét.
        const coDuoiTep = /\.[a-z0-9]{1,8}$/i.test(p);
        if (coDuoiTep) return guiText(res, 404, 'Không tìm thấy tệp.');
        const indexFallback = await phucVuTinh(req, res, '/index.html');
        if (indexFallback === null) guiText(res, 404, 'Không tìm thấy trang.');
      }
    } catch (e) {
      if (e instanceof LoiHttp) return guiJson(res, e.status, { loi: e.message });
      throw e;
    }
  };
}
