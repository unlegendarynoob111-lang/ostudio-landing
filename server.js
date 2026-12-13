'use strict';
/* ostudio.io.vn — máy chủ.
 *
 * Trước đây file này chỉ phục vụ một trang tĩnh (hub giới thiệu). Nay nó đứng
 * trước OWay: shop bán dịch vụ AI có thanh toán TPBank thật, admin panel, tra
 * cứu đơn. Hub cũ vẫn còn ở /cu để không mất nội dung đã viết.
 *
 * Vì sao OWay nằm trong thư mục con chứ không ở gốc repo: repo này có git riêng
 * và nhiều tệp tĩnh của hub (ảnh, font, css). Trộn lẫn hai cây làm `git status`
 * không còn đọc được cái gì thuộc về cái gì. Tách thư mục, entry này làm cầu.
 *
 * Định tuyến:
 *   /api/*        -> OWay (shop)
 *   /admin*       -> OWay (panel)
 *   /tra-cuu*     -> OWay
 *   /healthz      -> sống/chết
 *   /cu/*         -> hub tĩnh cũ
 *   còn lại       -> OWay
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 4173);

// ── Nạp OWay trong cùng tiến trình ──
// OWay là ESM; file này là CJS. Dùng import() động, chờ nó dựng xong router
// rồi mới nhận request, nếu không request đầu tiên sẽ 404 vì router chưa có.
let owWay = null;
let loiNap = '';
const sanSang = import('./oway/server.mjs')
  .then((m) => { owWay = m; })
  .catch((e) => {
    loiNap = e?.stack || String(e);
    console.error('[oway] không nạp được:', e?.message || e);
  });

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.json': 'application/json', '.xml': 'application/xml', '.txt': 'text/plain',
};

// CSP phải cho phép hai origin Google Fonts: OWay dùng chúng cho chữ tiêu đề.
// Thiếu hai dòng này thì trang vẫn chạy nhưng mất font, chữ rơi về font hệ thống.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function baoMat(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', CSP);
}

// ── Phục vụ tệp tĩnh của hub cũ, dưới /cu ──
function phucVuCu(req, res, duongDan) {
  const tuongDoi = duongDan.replace(/^\/cu\/?/, '');
  const ten = tuongDoi === '' ? 'index.html' : tuongDoi;
  const tep = path.resolve(ROOT, ten);

  // Chặn thoát thư mục: chỉ phục vụ trong ROOT và không đụng thư mục nội bộ.
  if (!tep.startsWith(ROOT + path.sep)) { res.writeHead(403); return res.end(); }
  const cam = /(?:^|[\\/])(?:oway|node_modules|\.git|backups|qa)(?:[\\/]|$)/;
  if (cam.test(path.relative(ROOT, tep))) { res.writeHead(404); return res.end('Not found'); }

  fs.stat(tep, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const type = MIME[path.extname(tep).toLowerCase()] || 'application/octet-stream';
    res.setHeader('Content-Type', type);
    res.setHeader('Content-Length', st.size);
    res.setHeader('Cache-Control', ten === 'index.html' ? 'no-cache' : 'public, max-age=3600');
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(tep).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  baoMat(res);

  let duong;
  try {
    duong = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400);
    return res.end();
  }

  if (duong === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, shop: Boolean(owWay), loi: loiNap ? true : undefined }));
  }

  // Hub cũ: giữ nguyên nội dung đã viết, chỉ đổi chỗ.
  if (duong === '/cu' || duong.startsWith('/cu/')) {
    return phucVuCu(req, res, duong);
  }

  // Mọi thứ còn lại là OWay. `xuLy` của nó đã bọc router và tự bắt lỗi bên
  // trong, nên ở đây chỉ cần chờ nó nạp xong rồi gọi.
  await sanSang;
  if (!owWay || typeof owWay.xuLy !== 'function') {
    // Không nạp được: báo rõ thay vì 404 khó hiểu. Đây là lỗi cấu hình của
    // người vận hành, không phải lỗi của khách.
    res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end('<!doctype html><meta charset="utf-8"><title>Tạm dừng</title>'
      + '<body style="font:16px system-ui;padding:40px;max-width:40em;margin:auto">'
      + '<h1>Shop đang bảo trì</h1><p>Máy chủ chưa nạp xong. Thử lại sau vài phút.</p></body>');
  }

  try {
    owWay.xuLy(req, res);
  } catch (e) {
    console.error('[route]', e?.stack || e);
    if (!res.headersSent) { res.writeHead(500); res.end('Lỗi máy chủ'); }
  }
});

// `PORT` do Render cấp. Thiếu thì dùng 4173 để chạy máy nhà không phải cấu hình.
server.listen(PORT, process.env.HOST || '0.0.0.0', () => {
  console.log(`ostudio.io.vn :${PORT} — OWay ở gốc, hub cũ ở /cu`);
});
