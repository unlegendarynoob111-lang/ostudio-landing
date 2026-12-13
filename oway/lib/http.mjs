// Tiện ích HTTP: đọc body có giới hạn, trả JSON, IP khách sau proxy, rate limit.
//
// Giới hạn body là bắt buộc, không phải tối ưu: một POST không giới hạn nghĩa
// là ai đó gửi 2 GB và tiến trình hết RAM — sập shop vì một request rác.
import crypto from 'node:crypto';
import { BlockList, isIP } from 'node:net';

export function guiJson(res, status, body, headers = {}) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(data);
}

export function guiText(res, status, text, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(text);
}

export function guiHtml(res, status, html, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(html);
}

export class LoiHttp extends Error {
  constructor(status, thongDiep) {
    super(thongDiep);
    this.status = status;
  }
}

export async function docJson(req, gioiHan = 32 * 1024) {
  const dai = Number(req.headers['content-length'] ?? 0);
  if (dai > gioiHan) throw new LoiHttp(413, 'Dữ liệu gửi lên quá lớn.');
  const chunks = [];
  let tong = 0;
  for await (const c of req) {
    tong += c.length;
    if (tong > gioiHan) throw new LoiHttp(413, 'Dữ liệu gửi lên quá lớn.');
    chunks.push(c);
  }
  if (!tong) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('không phải object');
    return v;
  } catch {
    throw new LoiHttp(400, 'JSON không hợp lệ.');
  }
}

// ---- IP khách: chỉ tin header proxy khi peer nằm trong dải khai báo ----

const HEADER_EDGE = ['cf-connecting-ip', 'true-client-ip'];

export function chuanHoaIp(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  if (s.startsWith('[') && s.includes(']')) s = s.slice(1, s.indexOf(']'));
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(s);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  return isIP(s) ? s : '';
}

export function parseProxyCidrs(value) {
  const ds = new BlockList();
  const them = (raw) => {
    const s = String(raw ?? '').trim();
    if (!s) return;
    const [ipRaw, tienToRaw] = s.split('/');
    const ip = chuanHoaIp(ipRaw);
    if (!ip) return;
    const family = isIP(ip);
    const toiDa = family === 4 ? 32 : 128;
    const tienTo = tienToRaw === undefined ? toiDa : Number(tienToRaw);
    if (!Number.isInteger(tienTo) || tienTo < 0 || tienTo > toiDa) return;
    ds.addSubnet(ip, tienTo, family === 4 ? 'ipv4' : 'ipv6');
  };
  if (Array.isArray(value)) value.forEach(them);
  else String(value ?? '').split(',').forEach(them);
  return ds;
}

export function clientIp(headers, remoteAddress, proxies = []) {
  const peer = chuanHoaIp(remoteAddress);
  const ds = proxies instanceof BlockList ? proxies : parseProxyCidrs(proxies);
  if (!peer) return 'unknown';
  let laProxy = false;
  try {
    const fam = isIP(peer);
    laProxy = fam ? ds.check(peer, fam === 4 ? 'ipv4' : 'ipv6') : false;
  } catch {
    laProxy = false;
  }
  if (!laProxy) return peer;

  for (const ten of HEADER_EDGE) {
    const ip = chuanHoaIp(headers?.[ten]);
    if (ip) return ip;
  }
  const raw = headers?.['x-forwarded-for'];
  const s = Array.isArray(raw) ? raw.join(',') : String(raw ?? '');
  if (!s.trim()) return peer;
  const parts = s.split(',').map(chuanHoaIp);
  if (parts.some((p) => !p)) return peer;
  for (let i = parts.length - 1; i >= 0; i--) {
    const hop = parts[i];
    let tin = false;
    try {
      const fam = isIP(hop);
      tin = fam ? ds.check(hop, fam === 4 ? 'ipv4' : 'ipv6') : false;
    } catch {
      tin = false;
    }
    if (!tin) return hop;
  }
  return peer;
}

export function bamIp(ip, muoi = '') {
  return crypto.createHash('sha256').update(`${muoi}|${ip}`).digest('hex').slice(0, 16);
}

/**
 * Rate limit cửa sổ trượt, trong bộ nhớ. Đủ cho một tiến trình; nếu chạy nhiều
 * bản sao thì con số là "mỗi bản sao", không phải toàn hệ — chấp nhận được vì
 * đây là chống lạm dụng, không phải kế toán.
 */
export function taoRateLimit({ cuaSoMs, toiDa, toiDaKhoa = 5000 }) {
  const so = new Map();
  let lanDon = 0;
  return function kiem(khoa) {
    const now = Date.now();
    if (++lanDon % 500 === 0) {
      for (const [k, v] of so) if (now - v.batDau > cuaSoMs) so.delete(k);
      if (so.size > toiDaKhoa) so.clear();
    }
    let rec = so.get(khoa);
    if (!rec || now - rec.batDau > cuaSoMs) {
      rec = { batDau: now, dem: 0 };
      so.set(khoa, rec);
    }
    rec.dem++;
    return rec.dem <= toiDa;
  };
}

/** Kiểm Origin/Referer cùng host cho request làm thay đổi trạng thái. */
export function nguonHopLe(req) {
  const host = String(req.headers.host ?? '').toLowerCase();
  if (!host) return false;
  const nguon = req.headers.origin || req.headers.referer || '';
  if (!nguon) return true; // curl/tool hợp lệ; CSRF cần trình duyệt, mà trình duyệt luôn gửi Origin khi POST
  try {
    return new URL(nguon).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};
