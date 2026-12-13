// Cầu nối sang nhà cung cấp AI phía sau (API của bạn).
//
// Nguyên tắc: OWay KHÔNG biết nhà cung cấp là ai. Nó nói một hợp đồng nhỏ:
//   - taoViec(mon, hoSo)  → { ok, viecId, ketQua?, loi? }
//   - kiemViec(viecId)    → { ok, xong, thatBai?, ketQua?, loi? }
// Hai hình dạng nhà cung cấp được hỗ trợ, chọn bằng env OWAY_PROVIDER:
//
//   mock    — chạy được ngay, không cần gì. Trả kết quả giả sau vài giây để
//             luyện luồng đơn → trả tiền → giao. Mặc định ở máy dev.
//   http    — POST JSON tới OWAY_PROVIDER_URL, kèm Bearer OWAY_PROVIDER_KEY.
//             Đây là chỗ cắm API thật của bạn.
//
// Hợp đồng HTTP (chỉ cần đúng chừng này):
//   POST {OWAY_PROVIDER_URL}/jobs
//     { id: "oway-<ma>-<monId>", kind: "video|image|tts|edit|tool", productId, quantity,
//       prompt, orderCode, callbackUrl? }
//   → 200 { id } | { jobId } | { id, status: "done", result: [...] }
//   GET {OWAY_PROVIDER_URL}/jobs/<id>
//     → 200 { status: "queued|running|done|failed", result?, error? }
//
// Mọi lời gọi đều có timeout và KHÔNG ném lỗi ra ngoài: một nhà cung cấp chết
// không được làm sập trang bán hàng. Kết quả là giá trị, không phải exception.
import crypto from 'node:crypto';

const TIMEOUT_MS = 15_000;

function kindCua(mon) {
  const dm = String(mon?.danhMuc ?? '').toLowerCase();
  if (dm.includes('video')) return 'video';
  if (dm.includes('ảnh') || dm.includes('anh')) return 'image';
  if (dm.includes('giọng') || dm.includes('giong')) return 'tts';
  if (dm.includes('edit')) return 'edit';
  if (dm.includes('tool')) return 'tool';
  return 'service';
}

export function cauHinhNhaCungCap(env = process.env) {
  const loai = String(env.OWAY_PROVIDER ?? 'mock').trim().toLowerCase();
  const url = String(env.OWAY_PROVIDER_URL ?? '').trim().replace(/\/+$/, '');
  const key = String(env.OWAY_PROVIDER_KEY ?? '').trim();
  return {
    loai: loai === 'http' ? 'http' : 'mock',
    url,
    key,
    sanSang: loai !== 'http' || Boolean(url),
  };
}

async function goiJson(url, { method = 'GET', key, body, timeout = TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const resp = await fetch(url, {
      method,
      headers: {
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await resp.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    if (!resp.ok) {
      return { ok: false, loi: `HTTP ${resp.status}${json?.error ? `: ${json.error}` : ''}`, http: resp.status };
    }
    return { ok: true, json };
  } catch (e) {
    return { ok: false, loi: e?.name === 'AbortError' ? 'timeout' : e?.message || String(e) };
  } finally {
    clearTimeout(timer);
  }
}

export function taoNhaCungCap(cfg, { log = console } = {}) {
  if (cfg.loai === 'mock') {
    const viec = new Map();
    return {
      ten: 'mock',
      sanSang: true,
      async taoViec({ ma, mon }) {
        const id = `mock-${ma}-${mon.id}-${crypto.randomBytes(4).toString('hex')}`;
        viec.set(id, Date.now() + 4000);
        log.log(`[ncc:mock] tạo việc ${id} (${mon.ten})`);
        return { ok: true, viecId: id };
      },
      async kiemViec(viecId) {
        const xongLuc = viec.get(viecId);
        if (!xongLuc) return { ok: false, loi: 'không rõ việc' };
        if (Date.now() < xongLuc) return { ok: true, xong: false };
        return {
          ok: true,
          xong: true,
          ketQua: [`(mock) ${String(viecId).split('-').slice(0, 2).join('-')} đã tạo xong — dữ liệu giả để luyện luồng`],
        };
      },
    };
  }

  return {
    ten: 'http',
    sanSang: cfg.sanSang,
    async taoViec({ ma, mon, ghiChu, khach, soLuong }) {
      const kq = await goiJson(`${cfg.url}/jobs`, {
        method: 'POST',
        key: cfg.key,
        body: {
          id: `oway-${ma}-${mon.id}`,
          kind: kindCua(mon),
          productId: mon.id,
          productName: mon.ten,
          quantity: soLuong,
          orderCode: ma,
          prompt: String(ghiChu ?? '').slice(0, 4000),
          customer: khach?.email ? { email: khach.email } : undefined,
        },
      });
      if (!kq.ok) return { ok: false, loi: kq.loi };
      const id = kq.json?.id ?? kq.json?.jobId ?? kq.json?.data?.id;
      if (kq.json?.status === 'done') return { ok: true, viecId: id ?? null, xong: true, ketQua: kq.json.result };
      if (!id) return { ok: false, loi: 'nhà cung cấp không trả job id' };
      return { ok: true, viecId: String(id) };
    },
    async kiemViec(viecId) {
      const kq = await goiJson(`${cfg.url}/jobs/${encodeURIComponent(viecId)}`, { key: cfg.key });
      if (!kq.ok) return { ok: false, loi: kq.loi };
      const st = String(kq.json?.status ?? '').toLowerCase();
      if (['done', 'completed', 'success'].includes(st)) {
        return { ok: true, xong: true, ketQua: kq.json.result ?? kq.json.outputs ?? [] };
      }
      if (['failed', 'error', 'canceled'].includes(st)) {
        return { ok: true, xong: true, thatBai: true, loi: kq.json.error ?? st };
      }
      return { ok: true, xong: false };
    },
  };
}
