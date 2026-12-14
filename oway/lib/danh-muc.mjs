// Danh mục là DỮ LIỆU, không phải if/else rải trong server và giao diện.
// Sửa `catalog.json` là đổi hàng; không đụng code. Giá luôn đọc từ đây ở phía
// máy chủ — giá do client gửi lên không bao giờ được tin.
import fs from 'node:fs';
import path from 'node:path';

export function taoDanhMuc(goc) {
  const duong = path.join(goc, 'catalog.json');
  const raw = JSON.parse(fs.readFileSync(duong, 'utf8'));

  const sanPham = new Map();
  for (const sp of raw.sanPham ?? []) {
    if (!sp?.id || !Number.isSafeInteger(sp.gia) || sp.gia < 0) continue;
    sanPham.set(String(sp.id), Object.freeze({
      id: String(sp.id),
      ten: String(sp.ten ?? ''),
      danhMuc: String(sp.danhMuc ?? ''),
      moTa: String(sp.moTa ?? ''),
      gia: sp.gia,
      donVi: String(sp.donVi ?? ''),
      art: Number(sp.art ?? 0),
      kieuGiao: sp.kieuGiao === 'tu-dong' ? 'tu-dong' : 'thu-cong',
      gio: Number(sp.gio ?? 0),
      license: sp.license === true,
      thoiHanNgay: Number(sp.thoiHanNgay ?? 0),
      bat: sp.bat !== false,
      // Giọng mặc định cho món giọng nói. Thiếu trường này thì adapter TTS không
      // có giọng nào để gửi và nhà cung cấp tự chọn — khách nhận giọng khác
      // giọng đã nghe thử.
      giong: sp.giong ? String(sp.giong).slice(0, 64) : null,
      model: sp.model ? String(sp.model).slice(0, 64) : null,
    }));
  }

  const goi = new Map();
  for (const g of raw.goi ?? []) {
    if (!g?.id || !Number.isSafeInteger(g.gia) || g.gia < 0) continue;
    goi.set(String(g.id), Object.freeze({
      id: String(g.id),
      ten: String(g.ten ?? ''),
      gia: g.gia,
      credit: Number(g.credit ?? 0),
      moTa: String(g.moTa ?? ''),
      quyenLoi: Array.isArray(g.quyenLoi) ? g.quyenLoi.map(String) : [],
      noiBat: g.noiBat === true,
      bat: g.bat !== false,
    }));
  }

  const sanPhamBat = () => [...sanPham.values()].filter((x) => x.bat);

  return {
    phienBan: Number(raw.phienBan ?? 1),
    danhMuc: Array.isArray(raw.danhMuc) ? raw.danhMuc.map(String) : [],
    model: Array.isArray(raw.model) ? raw.model : [],
    faq: Array.isArray(raw.faq) ? raw.faq : [],
    laySanPham: (id) => sanPham.get(String(id ?? '')) ?? null,
    layGoi: (id) => goi.get(String(id ?? '')) ?? null,
    sanPhamBat,
    goiBat: () => [...goi.values()].filter((x) => x.bat),
    tatCaSanPham: () => [...sanPham.values()],
  };
}

/**
 * Dựng đơn từ giỏ hàng của client. Trả { ok, mon, soTien } hoặc { ok:false, loi }.
 *
 * Client chỉ gửi id + số lượng. Giá, tên, đơn vị, thời hạn đều đọc lại từ danh
 * mục. Đây là ranh giới duy nhất chống "sửa giá trong DevTools".
 */
export function dungDon(danhMuc, gioHang) {
  if (!Array.isArray(gioHang) || gioHang.length === 0) return { ok: false, loi: 'Giỏ hàng trống.' };
  if (gioHang.length > 50) return { ok: false, loi: 'Một đơn tối đa 50 món.' };

  const mon = [];
  let soTien = 0;
  for (const dong of gioHang) {
    const idTho = String(dong?.id ?? '');
    const soLuong = Number(dong?.soLuong ?? dong?.qty ?? 1);
    if (!Number.isSafeInteger(soLuong) || soLuong < 1 || soLuong > 999) {
      return { ok: false, loi: 'Số lượng không hợp lệ.' };
    }

    // Gói credit: id dạng "goi:<id>". Bán như một món, thời hạn 0 (không phải license).
    if (idTho.startsWith('goi:')) {
      const g = danhMuc.layGoi(idTho.slice(4));
      if (!g || !g.bat) return { ok: false, loi: 'Gói không còn bán.' };
      if (soLuong > 10) return { ok: false, loi: 'Mỗi lần mua tối đa 10 gói.' };
      soTien += g.gia * soLuong;
      mon.push({
        id: `goi:${g.id}`,
        ten: g.ten,
        gia: g.gia,
        donVi: 'gói',
        soLuong,
        kieuGiao: 'thu-cong',
        license: false,
        thoiHanNgay: 0,
        danhMuc: 'Gói',
        credit: g.credit,
      });
      continue;
    }

    const sp = danhMuc.laySanPham(idTho);
    if (!sp || !sp.bat) return { ok: false, loi: `Món "${idTho}" không còn bán.` };
    soTien += sp.gia * soLuong;
    mon.push({
      id: sp.id,
      ten: sp.ten,
      gia: sp.gia,
      donVi: sp.donVi,
      soLuong,
      kieuGiao: sp.kieuGiao,
      license: sp.license,
      thoiHanNgay: sp.thoiHanNgay,
      danhMuc: sp.danhMuc,
      // Giọng khách chọn thắng giọng mặc định của món. Không kiểm tính hợp lệ ở
      // đây — nhà cung cấp mới biết giọng nào tồn tại, và nó trả 403 rõ ràng.
      ...(sp.giong || dong?.giong ? { giong: String(dong?.giong || sp.giong).slice(0, 64) } : {}),
      ...(sp.model ? { model: String(sp.model).slice(0, 64) } : {}),
    });
  }
  // Đơn 0đ là hợp lệ: nhân bản giọng miễn phí là một món thật, chỉ không có đồng
  // nào đi qua ngân hàng. Chặn `soTien <= 0` như trước thì món miễn phí không bao
  // giờ đặt được. Giá âm không tới được đây — `taoDanhMuc` đã bỏ món có giá < 0.
  if (soTien > 500_000_000) return { ok: false, loi: 'Đơn quá lớn — liên hệ shop trực tiếp.' };
  return { ok: true, mon, soTien, mienPhi: soTien === 0 };
}
