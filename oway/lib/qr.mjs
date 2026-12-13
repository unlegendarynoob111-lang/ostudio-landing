// QR encoder — byte mode, ECC M, version 1..20. Node thuần.
//
// Vì sao tự viết thay vì gọi api.qrserver.com: chuỗi VietQR chứa SỐ TIỀN và NỘI
// DUNG ĐƠN nguyên văn. Gọi dịch vụ ngoài nghĩa là đẩy hai thứ đó ra khỏi máy chủ
// mỗi lần khách mở trang, và mất mạng thì không có QR để bán hàng.
//
// Phần dễ sai nhất là bảng RS block và việc đặt format info — nên tools/kiem-qr.mjs
// so ma trận sinh ra với thư viện `qrcode` độc lập, module theo module.

// [nNgắn, dataNgắn, nDài, dataDài, eccMỗiBlock] — ECC level M, version 1..20.
// Nguồn: ISO/IEC 18004 Bảng 9. Dòng "dataNgắn=dataDài" là trường hợp một cỡ block.
// Kiểm chứng: tools/kiem-qr.mjs so từng module với thư viện tham chiếu độc lập.
const RS_M = [
  [1, 16, 0, 16, 10],
  [1, 28, 0, 28, 16],
  [1, 44, 0, 44, 26],
  [2, 32, 0, 32, 18],
  [2, 43, 0, 43, 24],
  [4, 27, 0, 27, 16],
  [4, 31, 0, 31, 18],
  [2, 38, 2, 39, 22],
  [3, 36, 2, 37, 22],
  [4, 43, 1, 44, 26],
  [1, 50, 4, 51, 30],
  [6, 36, 2, 37, 22],
  [8, 37, 1, 38, 22],
  [4, 40, 5, 41, 24],
  [5, 41, 5, 42, 24],
  [7, 45, 3, 46, 28],
  [10, 46, 1, 47, 28],
  [9, 43, 4, 44, 26],
  [3, 44, 11, 45, 26],
  [3, 41, 13, 42, 26],
];

const VI_TRI_CAN = [
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70], [6, 26, 50, 74],
  [6, 30, 54, 78], [6, 30, 56, 82], [6, 30, 58, 86], [6, 34, 62, 90],
];

export const SO_VERSION_TOI_DA = 20;

function soCodewordDuLieu(version) {
  const [n1, d1, n2, d2] = RS_M[version - 1];
  return n1 * d1 + n2 * d2;
}

export function kichThuoc(version) {
  return version * 4 + 17;
}

export function sucChua(version) {
  const bits = soCodewordDuLieu(version) * 8;
  const dem = version <= 9 ? 8 : 16;
  return Math.floor((bits - 4 - dem) / 8);
}

export function chonVersion(soByte) {
  for (let v = 1; v <= SO_VERSION_TOI_DA; v++) if (soByte <= sucChua(v)) return v;
  throw new Error(`Dữ liệu ${soByte} byte vượt sức chứa QR version ${SO_VERSION_TOI_DA}`);
}

// ---- GF(256), đa thức 0x11D ----
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

const nhan = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

function daThucGen(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= nhan(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function tinhEcc(data, soEcc) {
  const gen = daThucGen(soEcc);
  const res = new Uint8Array(data.length + soEcc);
  res.set(data);
  for (let i = 0; i < data.length; i++) {
    const heSo = res[i];
    if (heSo === 0) continue;
    for (let j = 0; j < gen.length; j++) res[i + j] ^= nhan(gen[j], heSo);
  }
  return res.subarray(data.length);
}

function bitstream(bytes, version) {
  const bits = [];
  const put = (v, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((v >>> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) put(b, 8);

  const tong = soCodewordDuLieu(version) * 8;
  for (let i = 0; i < Math.min(4, tong - bits.length); i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    out.push(v);
  }
  const can = soCodewordDuLieu(version);
  let pad = 0;
  while (out.length < can) out.push(pad++ % 2 === 0 ? 0xec : 0x11);
  return Uint8Array.from(out);
}

function chiaBlock(data, version) {
  const [n1, d1, n2, d2, ecc] = RS_M[version - 1];
  const blocks = [];
  let offset = 0;
  for (let b = 0; b < n1; b++) {
    const phan = data.subarray(offset, offset + d1);
    offset += d1;
    blocks.push({ data: phan, ecc: tinhEcc(phan, ecc) });
  }
  for (let b = 0; b < n2; b++) {
    const phan = data.subarray(offset, offset + d2);
    offset += d2;
    blocks.push({ data: phan, ecc: tinhEcc(phan, ecc) });
  }
  if (offset !== data.length) throw new Error(`QR: chia block lệch ${offset}/${data.length}`);
  return blocks;
}

function xenKe(blocks) {
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.data.length));
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  const maxEcc = Math.max(...blocks.map((b) => b.ecc.length));
  for (let i = 0; i < maxEcc; i++) for (const b of blocks) if (i < b.ecc.length) out.push(b.ecc[i]);
  return Uint8Array.from(out);
}

const MASK = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function veDinhDang(m, size, mask, version) {
  // ECC M có 2 bit = 00.
  const data = mask; // (eccBits << 3) | mask với eccBits = 0
  let du = data << 10;
  for (let i = 14; i >= 10; i--) if ((du >>> i) & 1) du ^= 0x537 << (i - 10);
  const bits = ((data << 10) | du) ^ 0x5412;
  const bit = (i) => (bits >>> i) & 1;

  for (let i = 0; i <= 5; i++) m[i][8] = bit(i);
  m[7][8] = bit(6);
  m[8][8] = bit(7);
  m[8][7] = bit(8);
  for (let i = 9; i < 15; i++) m[8][14 - i] = bit(i);

  for (let i = 0; i < 8; i++) m[8][size - 1 - i] = bit(i);
  for (let i = 8; i < 15; i++) m[size - 15 + i][8] = bit(i);
  m[size - 8][8] = 1;

  if (version >= 7) {
    let v = version << 12;
    for (let i = 17; i >= 12; i--) if ((v >>> i) & 1) v ^= 0x1f25 << (i - 12);
    const vbits = (version << 12) | v;
    for (let i = 0; i < 18; i++) {
      const b = (vbits >>> i) & 1;
      const a = Math.floor(i / 3);
      const c = i % 3;
      m[a][size - 11 + c] = b;
      m[size - 11 + c][a] = b;
    }
  }
}

function phieuPhat(m, size) {
  let p = 0;
  for (let y = 0; y < size; y++) {
    let run = 1;
    for (let x = 1; x < size; x++) {
      if (m[y][x] === m[y][x - 1]) run++;
      else {
        if (run >= 5) p += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) p += 3 + (run - 5);
  }
  for (let x = 0; x < size; x++) {
    let run = 1;
    for (let y = 1; y < size; y++) {
      if (m[y][x] === m[y - 1][x]) run++;
      else {
        if (run >= 5) p += 3 + (run - 5);
        run = 1;
      }
    }
    if (run >= 5) p += 3 + (run - 5);
  }
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const v = m[y][x];
      if (v === m[y][x + 1] && v === m[y + 1][x] && v === m[y + 1][x + 1]) p += 3;
    }
  }
  const p1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const p2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
  const khop = (get, at, pat) => {
    for (let k = 0; k < 11; k++) if (get(at + k) !== pat[k]) return false;
    return true;
  };
  for (let y = 0; y < size; y++) {
    const get = (i) => m[y][i];
    for (let x = 0; x <= size - 11; x++) if (khop(get, x, p1) || khop(get, x, p2)) p += 40;
  }
  for (let x = 0; x < size; x++) {
    const get = (i) => m[i][x];
    for (let y = 0; y <= size - 11; y++) if (khop(get, y, p1) || khop(get, y, p2)) p += 40;
  }
  let toi = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) toi += m[y][x];
  p += Math.floor(Math.abs((toi * 100) / (size * size) - 50) / 5) * 10;
  return p;
}

// Dựng khung: finder, timing, alignment, vạch định dạng/version. Trả về ma trận
// đã có khung + bản đồ module chức năng. Tách riêng để phần rải codeword không
// thể vô tình sửa bản đồ đó (sửa là mask sai toàn bộ).
function dungKhung(v) {
  const size = kichThuoc(v);
  const m = Array.from({ length: size }, () => new Array(size).fill(0));
  const chucNang = Array.from({ length: size }, () => new Array(size).fill(false));
  const dat = (x, y, val) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    m[y][x] = val;
    chucNang[y][x] = true;
  };

  for (const [fx, fy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const trong = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        const vien = dx === 0 || dx === 6 || dy === 0 || dy === 6;
        const loi = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        dat(fx + dx, fy + dy, trong && (vien || loi) ? 1 : 0);
      }
    }
  }
  for (let i = 8; i < size - 8; i++) {
    dat(i, 6, i % 2 === 0 ? 1 : 0);
    dat(6, i, i % 2 === 0 ? 1 : 0);
  }

  if (v >= 2) {
    const pos = VI_TRI_CAN[v - 1];
    for (const y of pos) {
      for (const x of pos) {
        if ((x === 6 && y === 6) || (x === 6 && y === size - 7) || (x === size - 7 && y === 6)) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const vong = Math.max(Math.abs(dx), Math.abs(dy));
            dat(x + dx, y + dy, vong === 2 || vong === 0 ? 1 : 0);
          }
        }
      }
    }
  }

  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      dat(8, i, 0);
      dat(i, 8, 0);
    }
  }
  for (let i = 0; i < 8; i++) {
    dat(8, size - 1 - i, 0);
    dat(size - 1 - i, 8, 0);
  }
  dat(8, size - 8, 1);
  if (v >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = Math.floor(i / 3);
      const c = i % 3;
      dat(size - 11 + c, a, 0);
      dat(a, size - 11 + c, 0);
    }
  }
  return { m, chucNang, size };
}

/** Ma trận module 0/1. Ném lỗi nếu không mã hoá được — không trả ảnh hỏng.
 *  `mask` chỉ dùng cho kiểm thử: bỏ trống thì tự chọn mask phạt nhỏ nhất. */
export function taoMaTran(text, { version = null, mask = null } = {}) {
  const bytes = Buffer.from(String(text ?? ''), 'utf8');
  if (!bytes.length) throw new Error('QR: nội dung rỗng');
  const v = version ?? chonVersion(bytes.length);
  if (v < 1 || v > SO_VERSION_TOI_DA) throw new Error(`QR: version ${v} ngoài 1..${SO_VERSION_TOI_DA}`);
  if (bytes.length > sucChua(v)) throw new Error(`QR: ${bytes.length} byte vượt sức chứa version ${v}`);

  const codewords = xenKe(chiaBlock(bitstream(bytes, v), v));
  const { m, chucNang, size } = dungKhung(v);

  // Rải codeword theo đường ziczac từ dưới-phải lên, hai cột một lượt.
  // `chucNang` chỉ chứa module chức năng và KHÔNG được đổi trong vòng này —
  // nó cũng là bộ lọc mask ở dưới, nên sửa nó ở đây là mask sai toàn bộ.
  let i = 0;
  const tongBit = codewords.length * 8;
  let cot = size - 1;
  let len = true;
  while (cot > 0) {
    if (cot === 6) cot--;
    for (let k = 0; k < size; k++) {
      const hang = len ? size - 1 - k : k;
      for (const x of [cot, cot - 1]) {
        if (chucNang[hang][x]) continue;
        m[hang][x] = i < tongBit ? (codewords[i >> 3] >>> (7 - (i & 7))) & 1 : 0;
        i++;
      }
    }
    cot -= 2;
    len = !len;
  }
  if (i < tongBit) throw new Error(`QR: còn ${tongBit - i} bit chưa đặt`);

  // Thử 8 mask, chọn phạt nhỏ nhất (hoặc ép một mask khi kiểm thử).
  let best = null;
  let bestP = Infinity;
  const dsMask = mask === null ? [0, 1, 2, 3, 4, 5, 6, 7] : [mask];
  for (const maskIdx of dsMask) {
    const thu = m.map((r) => r.slice());
    const fn = MASK[maskIdx];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!chucNang[y][x] && fn(x, y)) thu[y][x] ^= 1;
      }
    }
    veDinhDang(thu, size, maskIdx, v);
    const p = phieuPhat(thu, size);
    if (p < bestP) {
      bestP = p;
      best = thu;
    }
  }
  return best;
}

/** SVG QR. `quiet` = 4 module là chuẩn NAPAS; dưới 4 nhiều app đọc sai ở mép. */
export function taoSvgQr(text, { quiet = 4, px = 8, version = null, mau = '#000000', nen = '#ffffff' } = {}) {
  const m = taoMaTran(text, { version });
  const size = m.length;
  const tong = size + quiet * 2;
  const path = [];
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!m[y][x]) {
        x++;
        continue;
      }
      const batDau = x;
      while (x < size && m[y][x]) x++;
      path.push(`M${batDau + quiet} ${y + quiet}h${x - batDau}v1h-${x - batDau}z`);
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${tong * px}" height="${tong * px}" viewBox="0 0 ${tong} ${tong}" shape-rendering="crispEdges" role="img" aria-label="Mã QR chuyển khoản">` +
    `<rect width="${tong}" height="${tong}" fill="${nen}"/>` +
    `<path d="${path.join('')}" fill="${mau}"/></svg>`
  );
}

export const _noiBo = { soCodewordDuLieu, sucChua, kichThuoc };
