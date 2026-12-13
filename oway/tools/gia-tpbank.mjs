// Máy chủ giả TPBank cho việc thử tay trên trình duyệt.
// Chạy: node tools/gia-tpbank.mjs [cong]
// Điều khiển feed bằng cách POST /__dat { transactions: [...] }.
import http from 'node:http';

const cong = Number(process.argv[2] ?? 19999);
let giaoDich = [];
let cheDo = 'ok';

const server = http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url === '/__dat') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (Array.isArray(body.transactions)) giaoDich = body.transactions;
    if (body.cheDo) cheDo = body.cheDo;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, soGiaoDich: giaoDich.length, cheDo }));
  }
  if (cheDo === '503') {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ status: 'error', msg: 'Dữ liệu giao dịch đang đồng bộ chậm...' }));
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'success', msg: 'ok', transactions: giaoDich }));
});

server.listen(cong, '127.0.0.1', () => console.log(`TPBank giả: http://127.0.0.1:${cong}/openapi`));
