// Định tuyến sang NHIỀU nhà cung cấp, mỗi nhóm hàng một nơi.
//
// Vì sao không dùng một URL duy nhất: OVoice tạo giọng đọc, OVeo3 tạo video.
// Hai hệ thống khác nhau, hợp đồng khác nhau, hỏng độc lập. Gộp chúng vào một
// cầu nối nghĩa là một cái chết kéo theo cái kia, và không ai biết cái nào hỏng.
//
// Cách chọn nhà cung cấp cho một món: theo `danhMuc` của món trong catalog.json,
// hoặc theo một trường `nhaCungCap` ghi đè ngay trên món đó (linh hoạt hơn khi
// sau này có món trộn, ví dụ "ảnh thành video" cần cả hai).
//
// Cấu hình (env):
//   OWAY_PROVIDER=mock              → tất cả dùng mock (máy dev)
//   OWAY_PROVIDER=that              → dùng các nhà cung cấp thật bên dưới
//   OVOICE_URL / OVOICE_KEY         → OVoice (TTS)
//   OVEO3_URL / OVEO3_KEY           → OVeo3 (video)
//   OWAY_PROVIDER_TIMEOUT_MS        → timeout mỗi lời gọi (mặc định 15000)
//
// Nhóm nào chưa cấu hình thì TỰ ĐỘNG chuyển sang "chờ giao tay" thay vì làm hỏng
// đơn: khách đã trả tiền, việc của shop là giao, không phải trả lại vì API chưa
// nối. Đó là lý do `sanSang` được kiểm THEO TỪNG MÓN chứ không phải toàn cục.

import crypto from 'node:crypto';
import { cauHinhOvoice, taoOvoice } from './ovoice.mjs';

const TIMEOUT_MAC_DINH = 15_000;

// Mỗi nhà cung cấp một hình dạng lời gọi riêng. Bảng này là chỗ duy nhất biết
// sự khác nhau giữa chúng — thêm nhà cung cấp mới = thêm một mục ở đây.
const LOAI_VIEC = {
  tts: 'tts',
  video: 'video',
  image: 'image',
  edit: 'edit',
  tool: 'tool',
  service: 'service',
};

/**
 * Nhóm hàng → loại việc. Khớp theo `danhMuc` trong catalog.
 * Không khớp gì thì trả `service` để đơn rơi về giao tay, không đoán bừa.
 */
export function loaiViecCua(mon) {
  const ghiDe = String(mon?.nhaCungCap ?? '').trim().toLowerCase();
  if (ghiDe && LOAI_VIEC[ghiDe]) return LOAI_VIEC[ghiDe];

  const dm = String(mon?.danhMuc ?? '').toLowerCase();
  if (dm.includes('giọng') || dm.includes('giong') || dm.includes('tts')) return 'tts';
  if (dm.includes('video')) return 'video';
  if (dm.includes('ảnh') || dm.includes('anh') || dm.includes('hình')) return 'image';
  if (dm.includes('edit') || dm.includes('dựng') || dm.includes('dung')) return 'edit';
  if (dm.includes('tool')) return 'tool';
  return 'service';
}

export function cauHinhNhaCungCap(env = process.env) {
  const cheDo = String(env.OWAY_PROVIDER ?? 'mock').trim().toLowerCase();
  const timeout = Math.max(3000, Number(env.OWAY_PROVIDER_TIMEOUT_MS) || TIMEOUT_MAC_DINH);

  const doc = (tienTo) => ({
    url: String(env[`${tienTo}_URL`] ?? '').trim().replace(/\/+$/, ''),
    key: String(env[`${tienTo}_KEY`] ?? '').trim(),
  });

  const ov = doc('OVOICE');
  const veo = doc('OVEO3');

  return {
    cheDo: cheDo === 'that' ? 'that' : 'mock',
    timeout,
    // Chỉ nhận https:// trừ loopback: API này mang prompt và dữ liệu khách.
    nhaCungCap: {
      tts: { ten: 'OVoice', ...ov, bat: /^https:\/\//i.test(ov.url) || /^http:\/\/(?:127\.0\.0\.1|localhost)/i.test(ov.url) },
      video: { ten: 'OVeo3', ...veo, bat: /^https:\/\//i.test(veo.url) || /^http:\/\/(?:127\.0\.0\.1|localhost)/i.test(veo.url) },
    },
  };
}

async function goiJson(url, { method = 'GET', key, body, timeout } = {}) {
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
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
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

/** Một nhà cung cấp HTTP, dùng chung hợp đồng hai bước (tạo việc / hỏi việc). */
function taoHttp(cauHinh, timeout, log) {
  return {
    bat: cauHinh.bat,
    async taoViec({ ma, mon, loai, ghiChu, khach, soLuong }) {
      const kq = await goiJson(`${cauHinh.url}/jobs`, {
        method: 'POST',
        key: cauHinh.key,
        timeout,
        body: {
          id: `oway-${ma}-${mon.id}`,
          kind: loai,
          productId: mon.id,
          productName: mon.ten,
          quantity: soLuong,
          orderCode: ma,
          prompt: String(ghiChu ?? '').slice(0, 4000),
          ...(khach?.email ? { customer: { email: khach.email } } : {}),
        },
      });
      if (!kq.ok) return { ok: false, loi: kq.loi };

      const id = kq.json?.id ?? kq.json?.jobId ?? kq.json?.data?.id;
      if (kq.json?.status === 'done') {
        return { ok: true, viecId: id ?? null, xong: true, ketQua: kq.json.result ?? [] };
      }
      if (!id) return { ok: false, loi: 'nhà cung cấp không trả job id' };
      return { ok: true, viecId: String(id) };
    },

    async kiemViec(viecId) {
      const kq = await goiJson(`${cauHinh.url}/jobs/${encodeURIComponent(viecId)}`, {
        key: cauHinh.key, timeout,
      });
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

export function taoNhaCungCap(cfg, { log = console, thuMucKetQua } = {}) {
  // ── Mock: chạy được ngay, không cần gì. Dùng ở máy dev và để luyện luồng. ──
  if (cfg.cheDo === 'mock') {
    const viec = new Map();
    return {
      ten: 'mock',
      sanSang: true,
      // Mock luôn "sẵn sàng" cho mọi loại: không có gì để cấu hình.
      sanSangCho: () => true,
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
          ketQua: [`(mock) đã tạo xong — dữ liệu giả để luyện luồng`],
        };
      },
    };
  }

  // ── Thật: mỗi loại một nhà cung cấp riêng ──
  // Chỉ tạo khi thật sự có cấu hình. `taoHttp(undefined)` ném lỗi ngay lúc khởi
  // động và làm sập cả tiến trình — một nhóm chưa nối không được phép làm chết shop.
  const bao = {};
  for (const [loai, ch] of Object.entries(cfg.nhaCungCap)) {
    if (!ch) continue;
    bao[loai] = taoHttp(ch, cfg.timeout, log);
  }

  // OVoice có hình dạng API riêng (không phải /jobs) nên dùng adapter riêng cho
  // tts/video/ảnh khi đã cấu hình. Nó THẮNG nhánh HTTP chung cho ba loại đó.
  const ov = cauHinhOvoice(process.env);
  const ovvoice = ov.bat && thuMucKetQua ? taoOvoice(ov, { log, thuMucKetQua }) : null;
  if (ovvoice) log.log('[ncc] OVoice bật cho tts + video + ảnh');

  const loc = (mon) => {
    const loai = loaiViecCua(mon);
    // OVoice chỉ nhận BA loại này. Edit/Tool/Dịch vụ không có adapter — chúng
    // phải rơi về giao tay, không được coi là "đã nối" chỉ vì OVoice đang bật.
    const OVOICE_NHAN = ['tts', 'video', 'image'];
    if (ovvoice && OVOICE_NHAN.includes(loai)) {
      return { loai, ncc: ovvoice, rieng: true };
    }
    return { loai, ncc: bao[loai], rieng: false };
  };

  return {
    ten: 'that',
    sanSang: Object.values(bao).some((x) => x.bat) || Boolean(ovvoice),
    /**
     * Món này có nhà cung cấp tự động chưa? Trả về `false` nghĩa là đơn phải
     * rơi về "chờ giao tay" — KHÔNG phải lỗi, mà là chưa nối.
     */
    sanSangCho(mon) {
      const { ncc } = loc(mon);
      return Boolean(ncc?.bat);
    },
    async taoViec({ ma, mon, ghiChu, khach, soLuong }) {
      const { loai, ncc, rieng } = loc(mon);
      if (!ncc?.bat) {
        // Thiếu nhà cung cấp cho nhóm này: báo rõ để tầng trên chuyển sang giao
        // tay, thay vì gọi vào một URL rỗng rồi nuốt lỗi.
        return { ok: false, loi: `chưa nối nhà cung cấp cho nhóm "${loai}"`, chuaNoi: true };
      }

      // OVoice: TTS chạy xong ngay (trả file), video trả job id.
      if (rieng) {
        if (loai === 'tts') {
          const kq = await ncc.tts({ mon, noiDung: ghiChu, voice: mon.giong });
          // TTS không có job: trả `viecId:null` + `xong:true` để tầng trên ghi
          // kết quả luôn, đúng hình dạng mà `giao-hang` đã hiểu.
          if (!kq.ok) return kq;
          return { ok: true, viecId: null, xong: true, ketQua: kq.ketQua };
        }
        if (loai === 'image') {
          const kq = await ncc.anh({ prompt: ghiChu });
          if (!kq.ok) return kq;
          return { ok: true, viecId: null, xong: true, ketQua: kq.ketQua };
        }
        const kq = await ncc.video({ mon, prompt: ghiChu, coAnh: Boolean(mon.coAnh) });
        return kq;
      }

      return ncc.taoViec({ ma, mon, loai, ghiChu, khach, soLuong });
    },
    async kiemViec(viecId, mon) {
      // Việc thuộc nhà cung cấp nào thì hỏi nhà cung cấp đó. Nếu không biết
      // (đơn cũ), thử lần lượt các nhà cung cấp đang bật.
      const { loai, ncc, rieng } = mon ? loc(mon) : { loai: null, ncc: null, rieng: false };
      if (rieng && ncc?.bat && loai === 'video') return ncc.kiemVideo(viecId);
      if (loai && ncc?.bat) return ncc.kiemViec(viecId);
      for (const x of Object.values(bao)) {
        if (!x.bat) continue;
        const kq = await x.kiemViec(viecId);
        if (kq.ok) return kq;
      }
      return { ok: false, loi: 'không rõ việc thuộc nhà cung cấp nào' };
    },
  };
}
