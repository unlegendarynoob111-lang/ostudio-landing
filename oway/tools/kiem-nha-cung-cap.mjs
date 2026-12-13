// Kiểm định tuyến nhà cung cấp: mock, chỉ OVoice, chỉ OVeo3, và cả hai.
// Chạy trên module thật, không mock chính cái đang kiểm.
import { loaiViecCua, cauHinhNhaCungCap, taoNhaCungCap } from 'file:///D:/subai/ostudio-landing-deploy/oway/lib/nha-cung-cap.mjs';

let dat = 0;
let hong = 0;
const kiem = (t, ok, ct = '') => {
  if (ok) { dat++; console.log(`  OK   ${t}`); } else { hong++; console.log(`  HONG ${t}${ct ? ' — ' + ct : ''}`); }
};

const MON = {
  video: { id: 'video-tu-chu', ten: 'Video từ chữ', danhMuc: 'Video' },
  tts: { id: 'tts-co-ban', ten: 'Giọng đọc TTS', danhMuc: 'Giọng nói' },
  anh: { id: 'anh-theo-mo-ta', ten: 'Tạo ảnh', danhMuc: 'Ảnh' },
  tool: { id: 'tool-1', ten: 'Tool', danhMuc: 'Tool' },
  dv: { id: 'dv-1', ten: 'Dịch vụ', danhMuc: 'Dịch vụ' },
};

console.log('1) Nhóm hàng → loại việc');
{
  kiem('Video → video', loaiViecCua(MON.video) === 'video', loaiViecCua(MON.video));
  kiem('Giọng nói → tts', loaiViecCua(MON.tts) === 'tts', loaiViecCua(MON.tts));
  kiem('Ảnh → image', loaiViecCua(MON.anh) === 'image', loaiViecCua(MON.anh));
  kiem('Tool → tool', loaiViecCua(MON.tool) === 'tool', loaiViecCua(MON.tool));
  kiem('Dịch vụ → service', loaiViecCua(MON.dv) === 'service', loaiViecCua(MON.dv));
  // Ghi đè trên món phải thắng danhMuc
  kiem('ghi đè nhaCungCap="tts" thắng danhMuc Video',
    loaiViecCua({ ...MON.video, nhaCungCap: 'tts' }) === 'tts');
}

console.log('\n2) Cấu hình: chỉ nối OVoice');
{
  const c = cauHinhNhaCungCap({
    OWAY_PROVIDER: 'that',
    OVOICE_URL: 'https://voice.example.vn/api',
    OVOICE_KEY: 'k1',
  });
  kiem('OVoice bật', c.nhaCungCap.tts.bat === true);
  kiem('OVeo3 tắt', c.nhaCungCap.video.bat === false);
  const n = taoNhaCungCap(c, { log: { log() {} } });
  kiem('tts sẵn sàng', n.sanSangCho(MON.tts) === true);
  kiem('video KHÔNG sẵn sàng', n.sanSangCho(MON.video) === false);
}

console.log('\n3) Cấu hình: chỉ nối OVeo3');
{
  const c = cauHinhNhaCungCap({
    OWAY_PROVIDER: 'that',
    OVEO3_URL: 'https://veo.example.vn',
    OVEO3_KEY: 'k2',
  });
  const n = taoNhaCungCap(c, { log: { log() {} } });
  kiem('video sẵn sàng', n.sanSangCho(MON.video) === true);
  kiem('tts KHÔNG sẵn sàng', n.sanSangCho(MON.tts) === false);
}

console.log('\n4) Cấu hình: nối cả hai');
{
  const c = cauHinhNhaCungCap({
    OWAY_PROVIDER: 'that',
    OVOICE_URL: 'https://voice.example.vn',
    OVOICE_KEY: 'k1',
    OVEO3_URL: 'https://veo.example.vn',
    OVEO3_KEY: 'k2',
  });
  const n = taoNhaCungCap(c, { log: { log() {} } });
  kiem('video sẵn sàng', n.sanSangCho(MON.video) === true);
  kiem('tts sẵn sàng', n.sanSangCho(MON.tts) === true);
  kiem('ảnh KHÔNG sẵn sàng (chưa nối)', n.sanSangCho(MON.anh) === false);
  kiem('dịch vụ KHÔNG sẵn sàng', n.sanSangCho(MON.dv) === false);
}

console.log('\n5) Chưa nối nhà cung cấp → báo rõ, KHÔNG ném lỗi');
{
  const c = cauHinhNhaCungCap({ OWAY_PROVIDER: 'that' });
  const n = taoNhaCungCap(c, { log: { log() {} } });
  let nem = false;
  let kq = null;
  try {
    kq = await n.taoViec({ ma: 'OVTEST1', mon: MON.video, soLuong: 1 });
  } catch { nem = true; }
  kiem('không ném lỗi', !nem);
  kiem('trả ok:false', kq?.ok === false);
  kiem('đánh dấu chuaNoi để tầng trên chuyển giao tay', kq?.chuaNoi === true, JSON.stringify(kq));
}

console.log('\n6) HTTP trần bị từ chối (dữ liệu khách không đi qua mạng không mã hoá)');
{
  const c = cauHinhNhaCungCap({ OWAY_PROVIDER: 'that', OVEO3_URL: 'http://veo.example.vn' });
  kiem('http:// công khai bị tắt', c.nhaCungCap.video.bat === false);
  const loop = cauHinhNhaCungCap({ OWAY_PROVIDER: 'that', OVEO3_URL: 'http://127.0.0.1:9000' });
  kiem('http:// loopback được nhận (proxy cùng máy)', loop.nhaCungCap.video.bat === true);
}

console.log('\n7) Mock vẫn là mặc định, chạy được ngay');
{
  const c = cauHinhNhaCungCap({});
  kiem('mặc định là mock', c.cheDo === 'mock', c.cheDo);
  const n = taoNhaCungCap(c, { log: { log() {} } });
  const kq = await n.taoViec({ ma: 'OVTEST2', mon: MON.video });
  kiem('mock tạo được việc', kq.ok === true && Boolean(kq.viecId));
}

console.log('\n8) Timeout được kẹp tối thiểu');
{
  kiem('quá nhỏ → 3000', cauHinhNhaCungCap({ OWAY_PROVIDER_TIMEOUT_MS: '100' }).timeout === 3000);
  kiem('hợp lệ → giữ nguyên', cauHinhNhaCungCap({ OWAY_PROVIDER_TIMEOUT_MS: '20000' }).timeout === 20000);
  kiem('rác → mặc định', cauHinhNhaCungCap({ OWAY_PROVIDER_TIMEOUT_MS: 'abc' }).timeout === 15000);
}

console.log(`\nKết quả: ${dat} đạt · ${hong} hỏng`);
process.exitCode = hong ? 1 : 0;
