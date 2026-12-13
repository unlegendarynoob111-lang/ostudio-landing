// Dựng chuỗi QR chuyển khoản VietQR (NAPAS 247 / EMVCo) — Node thuần.
//
// Nguyên tắc: KHÔNG BAO GIỜ "sửa" đích nhận tiền. Đầu vào sai thì từ chối kèm
// lý do, chứ không dựng một mã trỏ sai người nhận — sai đích nghĩa là tiền khách
// chảy vào một tài khoản khác và không ai biết cho tới khi khách phàn nàn.
//
// TLV: 2 byte mã + 2 byte độ dài (đếm theo BYTE UTF-8) + giá trị.
//   00 Payload Format Indicator      "01"
//   01 Point of Initiation Method    "12" khi có số tiền
//   38 Merchant Account (VietQR)
//        00 GUID "A000000727"
//        01 Beneficiary: 00 BIN (6 số) + 01 số tài khoản (nguyên văn)
//        02 Service Code "QRIBFTTA"
//   53 Currency "704" (VND)
//   54 Amount (số nguyên VND)
//   58 Country "VN"
//   62 Additional Data: 08 nội dung chuyển khoản (≤ 25 BYTE)
//   63 CRC-16/CCITT-FALSE trên toàn chuỗi đứng trước "6304"

export const GUID_VIETQR = 'A000000727';
export const SERVICE_CODE = 'QRIBFTTA';
export const TIEN_TE_VND = '704';
export const TOI_DA_NOI_DUNG = 25;
export const TOI_DA_TAI_KHOAN = 19;

export function tlv(ma, giaTri) {
  const v = String(giaTri ?? '');
  const dai = Buffer.byteLength(v, 'utf8');
  if (dai > 99) throw new Error(`TLV ${ma}: ${dai} byte > 99`);
  return `${ma}${String(dai).padStart(2, '0')}${v}`;
}

// CRC-16/CCITT-FALSE: poly 0x1021, init 0xFFFF, không reflect, xorout 0.
// Vector chuẩn: crc16("123456789") === "29B1".
export function crc16(chuoi) {
  const b = Buffer.isBuffer(chuoi) ? chuoi : Buffer.from(String(chuoi ?? ''), 'utf8');
  let c = 0xffff;
  for (let i = 0; i < b.length; i++) {
    c ^= b[i] << 8;
    for (let j = 0; j < 8; j++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c.toString(16).toUpperCase().padStart(4, '0');
}

export function kiemDauVao({ bin, soTaiKhoan, soTien, noiDung } = {}) {
  const ma = String(bin ?? '').trim();
  if (!/^\d{6}$/.test(ma)) return { ok: false, lyDo: 'BIN ngân hàng phải đúng 6 chữ số.' };

  const tk = String(soTaiKhoan ?? '').trim();
  if (!tk) return { ok: false, lyDo: 'Thiếu số tài khoản nhận tiền.' };
  if (tk.length > TOI_DA_TAI_KHOAN) {
    return { ok: false, lyDo: `Số tài khoản dài ${tk.length} ký tự (> ${TOI_DA_TAI_KHOAN}).` };
  }
  if (!/^[0-9A-Za-z]+$/.test(tk)) {
    return { ok: false, lyDo: 'Số tài khoản chỉ được gồm chữ và số.' };
  }

  const tien = Number(soTien ?? 0);
  if (!Number.isSafeInteger(tien) || tien < 0) return { ok: false, lyDo: 'Số tiền không hợp lệ.' };

  const nd = String(noiDung ?? '').trim();
  if (nd) {
    if (!/^[\x20-\x7E]+$/.test(nd)) return { ok: false, lyDo: 'Nội dung chuyển khoản phải là ASCII in được.' };
    if (Buffer.byteLength(nd, 'utf8') > TOI_DA_NOI_DUNG) {
      return { ok: false, lyDo: `Nội dung dài ${Buffer.byteLength(nd, 'utf8')} byte (> ${TOI_DA_NOI_DUNG}).` };
    }
  }
  return { ok: true, lyDo: '', bin: ma, soTaiKhoan: tk, soTien: tien, noiDung: nd };
}

export function taoChuoiVietQRChiTiet(dauVao = {}) {
  const k = kiemDauVao(dauVao);
  if (!k.ok) return { chuoi: null, lyDo: k.lyDo };

  const toChuc = tlv('00', k.bin) + tlv('01', k.soTaiKhoan);
  const taiKhoan = tlv('00', GUID_VIETQR) + tlv('01', toChuc) + tlv('02', SERVICE_CODE);

  let chuoi =
    tlv('00', '01') +
    tlv('01', k.soTien > 0 ? '12' : '11') +
    tlv('38', taiKhoan) +
    tlv('53', TIEN_TE_VND);
  if (k.soTien > 0) chuoi += tlv('54', String(k.soTien));
  chuoi += tlv('58', 'VN');
  if (k.noiDung) chuoi += tlv('62', tlv('08', k.noiDung));
  chuoi += '6304';
  return { chuoi: chuoi + crc16(chuoi), lyDo: '' };
}

export function taoChuoiVietQR(dauVao = {}) {
  return taoChuoiVietQRChiTiet(dauVao).chuoi;
}

// Đọc lại cấu trúc TLV phía ngoài. Phòng thủ chặt: mã và độ dài phải đúng 2 chữ
// số ASCII, độ dài không được vượt dữ liệu — nếu không thì ném, để chuỗi cụt
// không thể làm vòng lặp chạy mãi.
export function docTlv(chuoi) {
  const b = Buffer.from(String(chuoi ?? ''), 'utf8');
  const ra = {};
  let i = 0;
  let buoc = 0;
  while (i < b.length) {
    if (++buoc > 200) throw new Error('TLV quá nhiều trường.');
    if (i + 4 > b.length) throw new Error(`TLV thiếu mã/độ dài tại offset ${i}`);
    const ma = b.subarray(i, i + 2).toString('latin1');
    const daiChu = b.subarray(i + 2, i + 4).toString('latin1');
    if (!/^\d{2}$/.test(ma)) throw new Error(`TLV mã trường sai tại offset ${i}`);
    if (!/^\d{2}$/.test(daiChu)) throw new Error(`TLV độ dài sai tại offset ${i}`);
    const dai = Number(daiChu);
    const het = i + 4 + dai;
    if (het > b.length) throw new Error(`TLV vượt dữ liệu tại offset ${i}`);
    ra[ma] = b.subarray(i + 4, het).toString('utf8');
    i = het;
  }
  return ra;
}

export function kiemChuoiVietQR(chuoi) {
  const s = String(chuoi ?? '');
  if (!/^00\d{2}01/.test(s)) return { ok: false, lyDo: 'thiếu Payload Format Indicator' };
  const b = Buffer.from(s, 'utf8');
  if (b.length < 8 || b.subarray(-8, -4).toString('utf8') !== '6304') {
    return { ok: false, lyDo: 'thiếu trường CRC 63' };
  }
  const mongDoi = crc16(b.subarray(0, b.length - 4));
  const co = b.subarray(-4).toString('utf8');
  if (co !== mongDoi) return { ok: false, lyDo: `CRC sai: ${co} ≠ ${mongDoi}` };
  return { ok: true, lyDo: '' };
}

// Đọc nội dung chuyển khoản từ chuỗi EMV (tag 62 → 08). Chỉ để tra cứu/kiểm thử.
export function docNoiDungTuEmv(chuoi) {
  try {
    const ngoai = docTlv(chuoi);
    if (!ngoai['62']) return null;
    const trong = docTlv(ngoai['62']);
    return trong['08'] ? String(trong['08']) : null;
  } catch {
    return null;
  }
}
