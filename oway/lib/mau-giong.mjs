// Mẫu nghe thử theo giọng — SINH MỘT LẦN rồi giữ.
//
// Vì sao không đọc câu khách gõ: mỗi lần gọi là một lần trả tiền cho OVoice. Một
// trang bán hàng có 100 khách bấm thử là 100 lần trả tiền cho cùng một câu. Khách
// chỉ cần biết giọng đó nghe thế nào; câu mẫu cố định là đủ, và nó còn cho phép
// so sánh công bằng giữa các giọng.
//
// Mẫu nằm trên đĩa: sống qua restart, không phụ thuộc tiến trình.
import fs from 'node:fs';
import path from 'node:path';

// Câu mẫu: đủ dài để nghe ra chất giọng, đủ ngắn để sinh nhanh và rẻ.
export const CAU_MAU = 'Xin chào, đây là giọng đọc tiếng Việt của OWay. '
  + 'Chúc bạn một ngày làm việc hiệu quả.';

// Giới hạn cứng: danh sách giọng có thể đổi phía nhà cung cấp, nhưng mẫu thì
// không được phép sinh vô hạn. 200 giọng là dư cho một shop.
const TOI_DA_MAU = 200;

export function taoKhoMau({ thuMuc, nhaCungCap, log = console, cauMau = CAU_MAU }) {
  fs.mkdirSync(thuMuc, { recursive: true });

  // Đang sinh dở thì gộp: hai khách bấm cùng lúc trên cùng giọng chỉ sinh một lần.
  const dangSinh = new Map();

  const tepCua = (giong) => path.join(thuMuc, `${String(giong).replace(/[^a-zA-Z0-9_-]/g, '')}.mp3`);

  function daCo(giong) {
    const tep = tepCua(giong);
    try {
      const st = fs.statSync(tep);
      return st.isFile() && st.size > 1000;
    } catch {
      return false;
    }
  }

  function demMau() {
    try {
      return fs.readdirSync(thuMuc).filter((x) => x.endsWith('.mp3')).length;
    } catch {
      return 0;
    }
  }

  /**
   * Trả đường dẫn tĩnh của mẫu. Sinh nếu chưa có.
   *
   * `{ ok, url }` khi có, `{ ok:false, loi }` khi không sinh được — và lỗi đó phải
   * nói thật: khách bấm "nghe thử" mà im lặng là mất niềm tin vào cả shop.
   */
  async function layMau(giong) {
    const g = String(giong ?? '').trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(g)) return { ok: false, loi: 'giọng không hợp lệ' };

    if (daCo(g)) return { ok: true, url: `/ket-qua/mau-giong/${g}.mp3`, moi: false };

    if (demMau() >= TOI_DA_MAU) {
      return { ok: false, loi: 'đã đạt giới hạn số mẫu — liên hệ shop' };
    }

    // Cùng giọng, hai khách bấm cùng lúc: chờ chung một lần sinh.
    if (dangSinh.has(g)) return dangSinh.get(g);

    const viec = (async () => {
      const kq = await nhaCungCap.taoViec({
        ma: 'MAU',
        mon: { id: 'mau-giong', ten: 'Mẫu nghe thử', danhMuc: 'Giọng nói', giong: g },
        ghiChu: cauMau,
        soLuong: 1,
      });
      if (!kq.ok || !kq.ketQua?.length) {
        return { ok: false, loi: kq.loi || 'không sinh được mẫu' };
      }
      // Adapter đã lưu file vào thư mục kết quả chung; chuyển vào kho mẫu để lần
      // sau tìm thấy ngay mà không phải quét cả thư mục kết quả.
      const nguon = path.join(thuMuc, '..', path.basename(String(kq.ketQua[0])));
      const dich = tepCua(g);
      try {
        if (fs.existsSync(nguon)) {
          fs.renameSync(nguon, dich);
        } else {
          // Adapter có thể đã trả đường dẫn khác; coi như thất bại thay vì trả
          // một URL trỏ vào file không tồn tại.
          return { ok: false, loi: 'không tìm thấy tệp mẫu vừa sinh' };
        }
      } catch (e) {
        return { ok: false, loi: 'không lưu được mẫu: ' + (e?.message ?? e) };
      }
      log.log(`[mau-giong] sinh mẫu cho ${g} (${demMau()} mẫu)`);
      return { ok: true, url: `/ket-qua/mau-giong/${g}.mp3`, moi: true };
    })();

    dangSinh.set(g, viec);
    try {
      return await viec;
    } finally {
      dangSinh.delete(g);
    }
  }

  return { layMau, daCo, demMau, thuMuc };
}
