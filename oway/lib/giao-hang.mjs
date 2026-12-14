// Giao hàng: từ "đã trả tiền" thành "đã giao".
//
// Ba loại món:
//   license → ký key Ed25519 ngay, tức thời (tool).
//   tu-dong → đẩy việc sang nhà cung cấp AI, hỏi lại tới khi xong (ảnh/video/tts).
//   thu-cong → chờ người vận hành bấm "đã giao" trên panel.
//
// Nguyên tắc: đơn đã trả tiền KHÔNG BAO GIỜ mất dấu. Nếu nhà cung cấp chết,
// đơn nằm ở "cho-giao" kèm cảnh báo — người thật thấy trên panel và xử lý.
import { taoKey } from './license.mjs';

export function taoGiaoHang({ kho, nhaCungCap, license, log = console, onCanhBao = () => {} }) {
  // Đơn đang chạy, giữ trong bộ nhớ. Restart thì quét lại từ sổ — trạng thái
  // thật luôn nằm trên đĩa, không nằm ở Map này.
  const dangChay = new Set();

  function coLicense() {
    return Boolean(license?.priv);
  }

  function capLicense(don, mon) {
    // Sê-ri lấy từ bộ đếm riêng, không từ mã đơn: nhiều key trong một đơn và
    // nhiều đơn khác nhau phải ra sê-ri khác nhau, nếu không thì không tra ngược
    // được một key về đúng lần phát hành khi khách báo lỗi.
    const serial = kho.serialLicense();
    const ngay = Math.max(0, Number(mon.thoiHanNgay ?? 0));
    return taoKey({
      priv: license.priv,
      serial,
      ngayHieuLuc: ngay,
      bac: 2,
      loai: ngay > 0 ? 2 : 3,
    });
  }

  function nhanGiao(don, { keys = [], ketQua = [], ghiChu = '' } = {}) {
    const daGiao = {
      luc: Date.now(),
      keys,
      ketQua,
      ghiChu,
    };
    kho.capNhatDon(don.ma, { trangThai: 'da-giao', giaoHang: daGiao }, 'giao-hang');
    log.log(`[giao] đơn ${don.ma} đã giao (${keys.length} key, ${ketQua.length} kết quả)`);
  }

  async function chay(don) {
    const banDau = kho.layDon(don.ma) ?? don;
    // Chỉ giao đơn đã trả tiền. Gọi lại trên đơn đang chờ tiền là sai trạng thái,
    // và trên đơn đã giao là phát lại key/nội dung lần hai.
    if (!['da-thanh-toan', 'cho-giao', 'dang-giao'].includes(banDau.trangThai)) return;
    if (dangChay.has(don.ma)) return;
    dangChay.add(don.ma);
    try {
      let hienTai = kho.layDon(don.ma) ?? banDau;

      // Đã có việc từ lần chạy trước (kể cả trước khi restart): theo dõi tiếp,
      // KHÔNG tạo việc mới — tạo lại là nhà cung cấp làm hai lần, tính tiền hai lần.
      if (Array.isArray(hienTai.viec) && hienTai.viec.length) {
        if (hienTai.viec.some((v) => !v.xong)) return await theoDoi(hienTai);
        return hoanTat(hienTai);
      }

      // 1) License: ký ngay, không phụ thuộc mạng.
      const monLicense = hienTai.mon.filter((m) => m.license);
      const keys = Array.isArray(hienTai.keysTam) ? hienTai.keysTam.slice() : [];
      if (monLicense.length && !keys.length) {
        if (!coLicense()) {
          kho.capNhatDon(hienTai.ma, {
            trangThai: 'cho-giao',
            loiGiao: 'Máy chủ chưa cấu hình khoá ký license (OWAY_LICENSE_PRIVATE_KEY).',
          }, 'cho-giao');
          onCanhBao({
            khoa: 'thieu-khoa-license',
            loai: 'giao-hang',
            mucDo: 'nghiem-trong',
            tieuDe: 'Đơn đã trả tiền nhưng máy chủ chưa có khoá ký license',
            chiTiet: `Đơn ${hienTai.ma} cần phát key tool nhưng OWAY_LICENSE_PRIVATE_KEY chưa đặt.`,
            maDon: hienTai.ma,
          });
          return;
        }
        for (const mon of monLicense) {
          for (let i = 0; i < mon.soLuong; i++) {
            keys.push({ monId: mon.id, ten: mon.ten, key: capLicense(hienTai, mon) });
          }
        }
        hienTai = kho.capNhatDon(hienTai.ma, { keysTam: keys }, 'ky-license') ?? hienTai;
      }

      // 2) Món tự động: đẩy sang nhà cung cấp.
      // Kiểm THEO TỪNG MÓN chứ không phải toàn cục: có thể đã nối OVoice mà chưa
      // nối OVeo3. Nhóm nào chưa nối thì đơn rơi về giao tay — khách đã trả tiền,
      // việc của shop là giao, không phải trả lại vì API chưa cấu hình xong.
      const monTuDong = hienTai.mon.filter((m) => m.kieuGiao === 'tu-dong' && !m.license);
      if (monTuDong.length) {
        const chuaNoi = monTuDong.filter((m) => !nhaCungCap?.sanSangCho?.(m));
        if (chuaNoi.length) {
          const dsTen = chuaNoi.map((m) => m.ten).join(', ');
          kho.capNhatDon(hienTai.ma, {
            trangThai: 'cho-giao',
            loiGiao: `Chưa nối nhà cung cấp cho: ${dsTen}.`,
          }, 'cho-giao');
          onCanhBao({
            khoa: `thieu-nha-cung-cap:${hienTai.ma}`,
            loai: 'giao-hang',
            mucDo: 'nghiem-trong',
            tieuDe: 'Đơn đã trả tiền nhưng chưa nối nhà cung cấp cho món này',
            chiTiet: `Đơn ${hienTai.ma}: ${dsTen}. Cần OVOICE_URL hoặc OVEO3_URL tuỳ nhóm hàng.`,
            maDon: hienTai.ma,
          });
          return;
        }
        const viec = [];
        for (const mon of monTuDong) {
          const kq = await nhaCungCap.taoViec({
            ma: hienTai.ma,
            mon,
            soLuong: mon.soLuong,
            ghiChu: hienTai.ghiChu,
            khach: hienTai.khach,
          });
          if (!kq.ok) {
            kho.capNhatDon(hienTai.ma, { loiGiao: `Nhà cung cấp từ chối: ${kq.loi}` }, 'loi-giao');
            onCanhBao({
              khoa: `ncc-tu-choi:${hienTai.ma}`,
              loai: 'giao-hang',
              mucDo: 'canh-bao',
              tieuDe: 'Nhà cung cấp từ chối tạo việc',
              chiTiet: `Đơn ${hienTai.ma}: ${kq.loi}`,
              maDon: hienTai.ma,
            });
            return;
          }
          viec.push({
            monId: mon.id,
            ten: mon.ten,
            // Lưu nhóm hàng cùng việc: khi hỏi lại kết quả phải biết việc này
            // thuộc OVoice hay OVeo3, nếu không sẽ hỏi sai nhà cung cấp.
            danhMuc: mon.danhMuc,
            viecId: kq.viecId ?? null,
            xong: Boolean(kq.xong),
            ketQua: kq.ketQua ?? [],
          });
        }
        hienTai = kho.capNhatDon(hienTai.ma, { trangThai: 'dang-giao', viec }, 'dang-giao') ?? hienTai;
        if (hienTai.viec.some((v) => !v.xong)) return await theoDoi(hienTai);
        return hoanTat(hienTai);
      }

      // 3) Chỉ còn món thủ công → chờ người vận hành. `choThuCong` phải ghi ngay
      // tại đây: đơn thuần thủ công không đi qua `hoanTat` (nhánh đó chỉ chạy khi
      // có món tự động), nên thiếu dòng này thì khách thấy "Chờ shop giao tay"
      // mà không biết shop đang nợ món gì.
      const conThuCong = hienTai.mon.filter((m) => m.kieuGiao === 'thu-cong');
      if (conThuCong.length) {
        kho.capNhatDon(hienTai.ma, {
          trangThai: 'cho-giao',
          choThuCong: conThuCong.map((m) => ({ monId: m.id, ten: m.ten, soLuong: m.soLuong })),
        }, 'cho-giao-tay');
        return;
      }

      nhanGiao(hienTai, { keys });
    } catch (e) {
      log.warn(`[giao] đơn ${don.ma} lỗi: ${e?.message || e}`);
      kho.capNhatDon(don.ma, { loiGiao: String(e?.message || e).slice(0, 300) }, 'loi-giao');
      onCanhBao({
        khoa: `giao-loi:${don.ma}`,
        loai: 'giao-hang',
        mucDo: 'canh-bao',
        tieuDe: 'Giao hàng lỗi',
        chiTiet: `Đơn ${don.ma}: ${e?.message || e}`,
        maDon: don.ma,
      });
    } finally {
      dangChay.delete(don.ma);
    }
  }

  async function theoDoi(don) {
    const LAN_TOI_DA = 40;
    const NGHI_MS = 3000;
    let viec = (kho.layDon(don.ma)?.viec ?? []).slice();
    for (let lan = 0; lan < LAN_TOI_DA; lan++) {
      let conCho = false;
      for (const v of viec) {
        if (v.xong || !v.viecId) continue;
        const kq = await nhaCungCap.kiemViec(v.viecId, v.mon || { danhMuc: v.danhMuc });
        if (!kq.ok) {
          conCho = true;
          continue;
        }
        if (kq.xong) {
          if (kq.thatBai) {
            kho.capNhatDon(don.ma, { loiGiao: `Việc ${v.viecId} thất bại: ${kq.loi ?? ''}` }, 'loi-giao');
            onCanhBao({
              khoa: `viec-that-bai:${don.ma}:${v.viecId}`,
              loai: 'giao-hang',
              mucDo: 'canh-bao',
              tieuDe: 'Việc tạo nội dung thất bại',
              chiTiet: `Đơn ${don.ma}, món ${v.ten}: ${kq.loi ?? 'không rõ lý do'}`,
              maDon: don.ma,
            });
            return;
          }
          v.xong = true;
          v.ketQua = kq.ketQua ?? [];
        } else {
          conCho = true;
        }
      }
      don = kho.capNhatDon(don.ma, { viec }, 'cap-nhat-viec') ?? don;
      if (!conCho) break;
      await new Promise((r) => setTimeout(r, NGHI_MS));
    }
    if (viec.some((v) => !v.xong)) {
      kho.capNhatDon(don.ma, {
        trangThai: 'cho-giao',
        loiGiao: `Nhà cung cấp chưa trả kết quả sau ${LAN_TOI_DA} lượt hỏi (~${Math.round((LAN_TOI_DA * NGHI_MS) / 60000)} phút) — theo dõi tay.`,
      }, 'cho-giao');
      onCanhBao({
        khoa: `ncc-cham:${don.ma}`,
        loai: 'giao-hang',
        mucDo: 'canh-bao',
        tieuDe: 'Nhà cung cấp chậm trả kết quả',
        chiTiet: `Đơn ${don.ma} đã trả tiền, việc còn treo sau ~${Math.round((LAN_TOI_DA * NGHI_MS) / 60000)} phút. Bấm "Giao lại" khi nhà cung cấp xong.`,
        maDon: don.ma,
      });
      return;
    }
    hoanTat(don);
  }

  function hoanTat(don) {
    const moiNhat = kho.layDon(don.ma) ?? don;
    const keys = moiNhat.keysTam ?? [];
    const ketQua = (moiNhat.viec ?? []).flatMap((v) =>
      (v.ketQua ?? []).map((r) => ({ monId: v.monId, ten: v.ten, url: typeof r === 'string' ? r : r?.url ?? null })),
    );
    const conThuCong = moiNhat.mon.filter((m) => m.kieuGiao === 'thu-cong' && !m.license);
    if (conThuCong.length) {
      kho.capNhatDon(
        don.ma,
        {
          trangThai: 'da-giao',
          giaoHang: { luc: Date.now(), keys, ketQua, ghiChu: 'Phần tự động xong; phần thủ công shop liên hệ giao.' },
          choThuCong: conThuCong.map((m) => ({ monId: m.id, ten: m.ten, soLuong: m.soLuong })),
        },
        'giao-hang',
      );
      log.log(`[giao] đơn ${don.ma}: tự động xong, còn ${conThuCong.length} món thủ công`);
      return;
    }
    nhanGiao(don, { keys, ketQua });
  }

  /** Quét đơn đã trả tiền nhưng chưa giao (chạy lúc khởi động + định kỳ). */
  async function quetLai() {
    // "dang-giao" trước: đó là đơn có việc đang treo, dễ trễ nhất.
    for (const don of kho.danhSachDon({ trangThai: 'dang-giao', gioiHan: 50 })) void chay(don);
    for (const don of kho.danhSachDon({ trangThai: 'da-thanh-toan', gioiHan: 100 })) void chay(don);
  }

  let timer = null;
  function batDau() {
    timer = setInterval(() => void quetLai(), 15_000);
    if (typeof timer.unref === 'function') timer.unref();
    void quetLai();
  }

  function dung() {
    if (timer) clearInterval(timer);
  }

  return { chay, quetLai, batDau, dung, hoanTat };
}
