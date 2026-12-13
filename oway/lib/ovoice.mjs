// Adapter OVoice — gate.ovoice.app.
//
// Khác nhà cung cấp chung ở `nha-cung-cap.mjs`: OVoice không có `/jobs` mà dùng
// đúng hình dạng OpenAI-ish, và TTS trả file nhị phân còn video trả job. Vì vậy
// nó có adapter riêng thay vì nhồi vào hợp đồng chung rồi phải if/else khắp nơi.
//
// Ba đường:
//   TTS    POST /v1/audio/speech  → MP3 nhị phân. Lưu vào thư mục kết quả, trả
//          đường dẫn tĩnh. Không trả nguyên bytes qua API nội bộ: một file 2 MB
//          nhân 100 lượt mở trang là chết băng thông.
//   VIDEO  POST /v1/videos → { id } rồi GET /v1/videos/<id> tới khi `done`, sau đó
//          GET /v1/videos/<id>/content để tải về.
//   ẢNH    /v1/images/generations — hiện trả 503 (dịch vụ chưa cấu hình bên họ).
//          Vẫn để đường gọi, không giả vờ thành công.
import fs from 'node:fs';
import path from 'node:path';

const TIMEOUT = 30_000;
const TIMEOUT_TAI = 180_000; // video 1–2 MB qua mạng chậm
const TOI_DA_CHO_VIDEO_MS = 8 * 60_000;

export function cauHinhOvoice(env = process.env) {
  const url = String(env.OVOICE_URL ?? '').trim().replace(/\/+$/, '');
  const key = String(env.OVOICE_KEY ?? '').trim();
  return {
    url,
    key,
    // https bắt buộc: prompt và nội dung khách đi qua đây.
    bat: Boolean(url && key) && (/^https:\/\//i.test(url) || /^http:\/\/(?:127\.0\.0\.1|localhost)/i.test(url)),
  };
}

async function goi(url, { method = 'GET', key, body, timeout = TIMEOUT, raw = false } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!r.ok) {
      let chi = '';
      try {
        const t = await r.text();
        try { chi = JSON.parse(t).detail ?? t.slice(0, 200); } catch { chi = t.slice(0, 200); }
      } catch { /* không có body */ }
      return { ok: false, http: r.status, loi: `HTTP ${r.status}${chi ? ': ' + chi : ''}` };
    }
    if (raw) return { ok: true, bytes: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') ?? '' };
    return { ok: true, json: await r.json() };
  } catch (e) {
    return { ok: false, loi: e?.name === 'AbortError' ? 'timeout' : e?.message || String(e) };
  } finally {
    clearTimeout(timer);
  }
}

/** Chọn model TTS từ cấu hình món, mặc định v3. */
function modelTts(mon) {
  const m = String(mon?.model ?? '').trim();
  return /^tts\//.test(m) ? m : 'tts/eleven_v3';
}

/** Model video theo loại món: có ảnh vào thì image-to-video. */
function modelVideo(mon, { coAnh = false } = {}) {
  const m = String(mon?.model ?? '').trim();
  if (/^video\//.test(m)) return m;
  return coAnh ? 'video/image-to-video' : 'video/text-to-video';
}

export function taoOvoice(cfg, { log = console, thuMucKetQua }) {
  fs.mkdirSync(thuMucKetQua, { recursive: true });

  const luuFile = (bytes, duoi) => {
    const ten = `ov-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}${duoi}`;
    const tep = path.join(thuMucKetQua, ten);
    fs.writeFileSync(tep, bytes);
    return `/ket-qua/${ten}`;
  };

  return {
    ten: 'ovoice',
    bat: cfg.bat,

    /** TTS: trả { ok, ketQua: [url], loi } — chạy xong ngay, không có job. */
    async tts({ mon, noiDung, voice }) {
      if (!cfg.bat) return { ok: false, loi: 'OVoice chưa cấu hình' };
      const input = String(noiDung ?? '').trim();
      if (!input) return { ok: false, loi: 'thiếu nội dung để đọc' };
      // Giới hạn thật của cổng: 5.000 ký tự mỗi request. Cắt im lặng là khách
      // nhận audio cụt mà không biết — từ chối rõ ràng thì hơn.
      if (input.length > 5000) {
        return { ok: false, loi: `nội dung ${input.length} ký tự, giới hạn 5.000 — chia nhỏ đơn` };
      }

      const body = { model: modelTts(mon), input };
      if (voice) body.voice = voice;
      const kq = await goi(`${cfg.url}/v1/audio/speech`, {
        method: 'POST', key: cfg.key, body, raw: true, timeout: 120_000,
      });
      if (!kq.ok) return { ok: false, loi: kq.loi };
      if (!kq.bytes?.length) return { ok: false, loi: 'OVoice trả file rỗng' };
      const url = luuFile(kq.bytes, '.mp3');
      log.log(`[ovoice] tts xong ${kq.bytes.length} byte → ${url}`);
      return { ok: true, ketQua: [url] };
    },

    /** Video: tạo job, trả viecId để tầng trên hỏi tiếp. */
    async video({ mon, prompt, duration, coAnh = false }) {
      if (!cfg.bat) return { ok: false, loi: 'OVoice chưa cấu hình' };
      const p = String(prompt ?? '').trim();
      if (!p) return { ok: false, loi: 'thiếu mô tả video' };
      if (p.length > 4000) return { ok: false, loi: `mô tả ${p.length} ký tự, giới hạn 4.000` };

      const body = { model: modelVideo(mon, { coAnh }), prompt: p };
      // Cổng nhận duration 4–60; ngoài khoảng thì tự kẹp về biên thay vì để
      // nhà cung cấp nhận giá trị vô nghĩa.
      const d = Number(duration);
      if (Number.isFinite(d)) body.duration = Math.min(60, Math.max(4, Math.round(d)));

      const kq = await goi(`${cfg.url}/v1/videos`, { method: 'POST', key: cfg.key, body });
      if (!kq.ok) return { ok: false, loi: kq.loi };
      const id = kq.json?.id;
      if (!id) return { ok: false, loi: 'OVoice không trả job id' };
      log.log(`[ovoice] video job ${id} (${body.model}, ${body.duration ?? '?'}s)`);
      return { ok: true, viecId: String(id) };
    },

    /** Hỏi job video. `xong:true` thì tải file về luôn và trả đường dẫn nội bộ. */
    async kiemVideo(viecId) {
      if (!cfg.bat) return { ok: false, loi: 'OVoice chưa cấu hình' };
      const kq = await goi(`${cfg.url}/v1/videos/${encodeURIComponent(viecId)}`, { key: cfg.key });
      if (!kq.ok) return { ok: false, loi: kq.loi };
      const st = String(kq.json?.status ?? '').toLowerCase();
      if (['failed', 'error', 'canceled', 'cancelled'].includes(st)) {
        return { ok: true, xong: true, thatBai: true, loi: kq.json?.error || st };
      }
      if (st !== 'done') return { ok: true, xong: false, buoc: kq.json?.stage ?? st };

      // Video xong ở phía họ vẫn phải TẢI VỀ: để URL ngoài trong đơn là khách
      // mở link tới gate.ovoice.app và cần key — mà key thì không được đưa ra.
      const tai = await goi(`${cfg.url}/v1/videos/${encodeURIComponent(viecId)}/content`, {
        key: cfg.key, raw: true, timeout: TIMEOUT_TAI,
      });
      if (!tai.ok) return { ok: false, loi: `tải video: ${tai.loi}` };
      if (!tai.bytes?.length) return { ok: false, loi: 'video tải về rỗng' };
      const url = luuFile(tai.bytes, '.mp4');
      log.log(`[ovoice] tải video ${tai.bytes.length} byte → ${url}`);
      return { ok: true, xong: true, ketQua: [url] };
    },

    async anh({ prompt }) {
      if (!cfg.bat) return { ok: false, loi: 'OVoice chưa cấu hình' };
      const kq = await goi(`${cfg.url}/v1/images/generations`, {
        method: 'POST', key: cfg.key, body: { model: 'image/flux', prompt: String(prompt ?? '') },
      });
      if (!kq.ok) return { ok: false, loi: kq.loi };
      const ds = kq.json?.data ?? [];
      const urls = ds.map((d) => d.url).filter(Boolean);
      return urls.length ? { ok: true, ketQua: urls } : { ok: false, loi: 'không trả ảnh' };
    },
  };
}
