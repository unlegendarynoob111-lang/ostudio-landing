// OWay — giao diện cửa hàng.
//
// Hàng hoá đọc từ /api/cau-hinh + catalog nhúng (server render ở /api/hang).
// Giỏ hàng nằm localStorage; giá chỉ để HIỂN THỊ — máy chủ tính lại toàn bộ khi
// tạo đơn, nên sửa localStorage không mua được hàng rẻ hơn.

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const vnd = (n) => Number(n).toLocaleString('vi-VN') + 'đ';

let HANG = { sanPham: [], goi: [], danhMuc: [], model: [], faq: [], ten: 'OWay', thanhToan: {}, lienHe: {} };

let still = false;
try { still = localStorage.getItem('oway-still') === '1'; } catch {}

let cart = {};
try { cart = JSON.parse(localStorage.getItem('oway-cart')) || {}; } catch { cart = {}; }

const ART = ['#6138d9,#ff5c8a', '#ffb45c,#6138d9', '#7ee7ff,#ff5c8a', '#ffb45c,#3b1f7a', '#ff5c8a,#2a1b55', '#ff5c8a,#ffb45c', '#2b6c86,#6138d9', '#7ee7ff,#6138d9'];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function toast(m) {
  const t = $('#toast');
  t.textContent = m;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2400);
}

// ---------- Dữ liệu ----------

async function taiHang() {
  const resp = await fetch('/api/hang', { headers: { Accept: 'application/json' } });
  if (!resp.ok) throw new Error('không tải được danh mục');
  HANG = await resp.json();
  renderTatCa();
  void capNhatTaiKhoan();
}

/**
 * Hiện nút tài khoản nếu máy chủ đã bật đăng nhập. Hỏi riêng vì `/api/hang` là
 * danh mục hàng, không phải trạng thái phiên — trộn hai thứ đó vào một endpoint
 * làm hỏng cache danh mục khi ai đó đăng nhập.
 */
async function capNhatTaiKhoan() {
  const nut = $('#tkBtn');
  if (!nut) return;
  try {
    const r = await fetch('/api/cau-hinh', { cache: 'no-store' });
    if (!r.ok) return;
    const j = await r.json();
    const dn = j?.dangNhap;
    if (!dn?.google) return;           // chưa bật: giữ nút ẩn
    nut.hidden = false;
    nut.textContent = dn.daDangNhap
      ? `Xin chào ${String(dn.ten || 'bạn').split(' ')[0]}`
      : 'Đăng nhập';
  } catch { /* mạng hỏng: ẩn nút, không chặn trang */ }
}

// ---------- Dải model + chợ ----------

function veModel() {
  $('#strip').innerHTML = HANG.model.map((m) => `
    <button class="model" data-f="${esc(m.loai)}">
      <canvas class="art" data-s="${Number(m.art) || 0}"></canvas>
      <div><b>${esc(m.loai)}</b><h3>${esc(m.ten)}</h3><p>${esc(m.moTa)}</p></div>
    </button>`).join('');
}

let filter = 'Tất cả';

function veCho() {
  const cats = ['Tất cả', ...HANG.danhMuc.filter((c) => HANG.sanPham.some((p) => p.danhMuc === c))];
  if (!cats.includes(filter)) filter = 'Tất cả';
  $('#filters').innerHTML = cats
    .map((c) => `<button data-f="${esc(c)}" aria-pressed="${c === filter}">${esc(c)}</button>`)
    .join('');
  $('#grid').innerHTML = HANG.sanPham
    .filter((p) => filter === 'Tất cả' || p.danhMuc === filter)
    .map((p) => `
      <article class="card">
        <div class="thumb"><canvas class="art" data-s="${p.art}" data-o="${p.id.length * 3.7}"></canvas><span class="tag">${esc(p.danhMuc)}</span></div>
        <div class="body">
          <h3>${esc(p.ten)}</h3><p>${esc(p.moTa)}</p>
          <div class="buy">
            <span class="price">${vnd(p.gia)} <small>/ ${esc(p.donVi)}</small></span>
            <button class="btn ghost" data-add="${esc(p.id)}">+ Thêm</button>
          </div>
        </div>
      </article>`).join('');
  watch();
}

function vePlans() {
  $('#plans').innerHTML = HANG.goi.map((g) => `
    <div class="plan ${g.noiBat ? 'best' : ''}">
      <h3>${esc(g.ten)}${g.noiBat ? ' · nên chọn' : ''}</h3>
      <div class="price">${vnd(g.gia)} <small>/ gói</small></div>
      <p>${esc(g.moTa)}</p>
      <ul>${g.quyenLoi.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      <button class="btn ${g.noiBat ? 'solid' : 'ghost'}" data-plan="${esc(g.id)}">Mua ${esc(g.ten.toLowerCase())}</button>
    </div>`).join('');
}

function veFaq() {
  $('#faqList').innerHTML = HANG.faq.map((f) => `<details><summary>${esc(f.hoi)}</summary><p>${esc(f.dap)}</p></details>`).join('');
}

function veFooter() {
  const lh = HANG.lienHe || {};
  const phan = [];
  if (lh.zalo) phan.push(`Zalo <a href="https://zalo.me/${esc(String(lh.zalo).replace(/\D/g, ''))}" rel="noopener">${esc(lh.zalo)}</a>`);
  if (lh.telegram) phan.push(`Telegram <a href="https://t.me/${esc(String(lh.telegram).replace(/^@/, ''))}" rel="noopener">${esc(lh.telegram)}</a>`);
  if (lh.email) phan.push(`Email <a href="mailto:${esc(lh.email)}">${esc(lh.email)}</a>`);
  $('#footer').innerHTML = `
    <p><strong style="color:var(--fg)">${esc(HANG.ten)}</strong> · Xưởng nội dung AI. Thanh toán chuyển khoản TPBank, nhận hàng tự động.</p>
    <p style="margin-top:8px">${phan.length ? phan.join(' · ') : 'Liên hệ shop qua trang Tra cứu đơn.'}</p>
    <p style="margin-top:8px"><a href="/tra-cuu.html">Tra cứu đơn</a> · <a href="/dieu-khoan.html">Điều khoản</a></p>`;
}

function renderTatCa() {
  const vungLoi = document.getElementById('loi-ha-tang');
  if (vungLoi) vungLoi.hidden = true;
  veModel(); veCho(); vePlans(); veFaq(); veFooter(); veGiong(); veRibbon();
  tabs(); render();
  watch();
}

/**
 * Dải chữ chạy dưới hero.
 *
 * Không có dòng này thì `.ribbon` là phần tử rỗng: CSS vẫn vẽ `border-block`
 * và `background` của nó, nên trang hiện một cặp đường kẻ ngang vô nghĩa giữa
 * màn hình — đúng thứ đã thấy trên production.
 */
function veRibbon() {
  const dich = document.getElementById('ribbon');
  if (!dich) return;
  const chu = ['Video từ chữ', 'Ảnh sản phẩm', 'Giọng đọc tiếng Việt',
    'Nhân vật AI', 'Tool tự động', 'Dựng video trọn gói', 'Landing page'];
  // Lặp hai lần: `animation:run` dịch -50% nên cần bản sao để vòng lặp liền mạch.
  dich.innerHTML = chu.map((x) => `<span>${esc(x)}</span>`).join('') + chu.map((x) => `<span>${esc(x)}</span>`).join('');
  // Rỗng thì ẩn cả khối, không để lại hai đường kẻ.
  const khung = dich.closest('.ribbon');
  if (khung) khung.hidden = chu.length === 0;
}

// ---------- Giỏ hàng ----------

function thongTinMon(k) {
  const [loai, id] = k.split(':');
  if (loai === 'p') {
    const p = HANG.sanPham.find((x) => x.id === id);
    return p && { ten: p.ten, gia: p.gia, donVi: p.donVi, art: p.art, kieu: 'p' };
  }
  const g = HANG.goi.find((x) => x.id === id);
  return g && { ten: g.ten, gia: g.gia, donVi: 'gói', art: 1, kieu: 'g' };
}

function render() {
  let n = 0;
  let sum = 0;
  let html = '';
  for (const k in cart) {
    const x = thongTinMon(k);
    if (!x) { delete cart[k]; continue; }
    const q = cart[k];
    n += q;
    sum += q * x.gia;
    html += `
      <div class="item">
        <i style="background:linear-gradient(140deg,${ART[x.art] || ART[0]})"></i>
        <b>${esc(x.ten)}<small>${vnd(x.gia)} / ${esc(x.donVi)}</small></b>
        <button class="rm" data-rm="${esc(k)}" aria-label="Bỏ ${esc(x.ten)}">✕</button>
        <div class="qty">
          <button data-q="${esc(k)}" data-d="-1" aria-label="Bớt">−</button>
          <span>${q}</span>
          <button data-q="${esc(k)}" data-d="1" aria-label="Thêm">+</button>
        </div>
        <em>${vnd(q * x.gia)}</em>
      </div>`;
  }
  $('#count').textContent = n;
  $('#cartBtn').classList.toggle('has', n > 0);
  $('#total').textContent = vnd(sum);
  $('#csum').textContent = n ? `${n} món đã chọn` : 'Chưa có món nào';
  $('#cf').hidden = !n;
  $('#items').innerHTML = html || `
    <div class="empty"><i></i><h3>Giỏ còn trống</h3><p>Chọn một món để bắt đầu.</p>
    <button class="btn solid" id="shopnow">Vào chợ dịch vụ</button></div>`;
  $('#thanhToan').disabled = !n || HANG.thanhToan?.bat === false;
  if (HANG.thanhToan?.bat === false) {
    $('#thanhToan').textContent = 'Shop tạm ngưng nhận chuyển khoản';
  } else {
    $('#thanhToan').textContent = 'Thanh toán chuyển khoản →';
  }
  try { localStorage.setItem('oway-cart', JSON.stringify(cart)); } catch {}
}

function fly(from) {
  const a = from.getBoundingClientRect();
  const b = $('#cartBtn').getBoundingClientRect();
  const d = document.createElement('i');
  d.style.cssText = `position:fixed;left:${a.left + a.width / 2 - 9}px;top:${a.top + a.height / 2 - 9}px;width:18px;height:18px;border-radius:50%;
    background:linear-gradient(120deg,#ffb45c,#ff5c8a);box-shadow:0 0 22px #ff5c8a;z-index:40;pointer-events:none`;
  document.body.append(d);
  const x = b.left + b.width / 2 - a.left - a.width / 2;
  const y = b.top + b.height / 2 - a.top - a.height / 2;
  d.animate(
    [{ transform: 'none' }, { transform: `translate(${x * 0.5}px,${y * 0.5 - 90}px) scale(1.3)` }, { transform: `translate(${x}px,${y}px) scale(.4)` }],
    { duration: 650, easing: 'ease-in-out' },
  ).onfinish = () => {
    d.remove();
    const c = $('#cartBtn');
    c.classList.remove('bump');
    void c.offsetWidth;
    c.classList.add('bump');
  };
}

document.addEventListener('click', (e) => {
  if (e.target.closest('#shopnow')) {
    $('#cart').close();
    $('#cho').scrollIntoView();
    return;
  }
  const b = e.target.closest('[data-add],[data-plan],[data-rm],[data-q],[data-f]');
  if (!b) return;
  const d = b.dataset;
  if (d.f !== undefined) {
    filter = d.f;
    veCho();
    $('#cho').scrollIntoView();
    return;
  }
  if (d.rm) delete cart[d.rm];
  else if (d.q) {
    cart[d.q] += Number(d.d);
    if (cart[d.q] < 1) delete cart[d.q];
  } else {
    const k = d.add != null ? `p:${d.add}` : `g:${d.plan}`;
    cart[k] = (cart[k] || 0) + 1;
    fly(b);
    toast('Đã thêm vào giỏ');
  }
  render();
});

$('#cartBtn').onclick = () => { render(); $('#cart').showModal(); };
$('#close').onclick = () => $('#cart').close();
$('#cart').onclick = (e) => { if (e.target === $('#cart')) $('#cart').close(); };
$('#prev').onclick = () => $('#strip').scrollBy({ left: -320, behavior: 'smooth' });
$('#next').onclick = () => $('#strip').scrollBy({ left: 320, behavior: 'smooth' });

// ---------- Đặt hàng ----------

$('#cf').addEventListener('submit', async (e) => {
  e.preventDefault();
  const loi = $('#loiDat');
  const nut = $('#thanhToan');
  loi.hidden = true;

  const ten = $('#fTen').value.trim();
  const lienHe = $('#fLienHe').value.trim();
  const email = $('#fEmail').value.trim();
  if (ten.length < 2) {
    loi.textContent = 'Cho shop biết tên bạn.';
    loi.hidden = false;
    $('#fTen').focus();
    return;
  }
  if (lienHe.length < 4 && !/^\S+@\S+\.\S+$/.test(email)) {
    loi.textContent = 'Cho shop cách liên hệ: Zalo, số điện thoại, hoặc email.';
    loi.hidden = false;
    $('#fLienHe').focus();
    return;
  }

  nut.disabled = true;
  nut.textContent = 'Đang tạo đơn…';
  try {
    const giongChon = $('#giongChon')?.value || '';
    const gioHang = Object.entries(cart).map(([k, soLuong]) => {
      const [loai, id] = k.split(':');
      const mon = HANG.sanPham.find((p) => p.id === id);
      // Chỉ gửi giọng cho món nhóm giọng nói. Gửi kèm cho món video là vô nghĩa
      // và có thể khiến nhà cung cấp từ chối vì trường lạ.
      const guiGiong = giongChon && mon?.danhMuc === 'Giọng nói';
      return {
        id: loai === 'g' ? `goi:${id}` : id,
        soLuong,
        ...(guiGiong ? { giong: giongChon } : {}),
      };
    });
    const resp = await fetch('/api/don', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gioHang,
        khach: { ten, lienHe, email },
        ghiChu: $('#fGhiChu').value.trim() || $('#idea')?.value.trim() || '',
      }),
    });
    const kq = await resp.json();
    if (!resp.ok || !kq.ok) {
      loi.textContent = kq.loi || 'Không tạo được đơn. Thử lại.';
      loi.hidden = false;
      return;
    }
    cart = {};
    render();
    localStorage.setItem('oway-ct-' + kq.ma, kq.ct);
    location.href = `/don/${kq.ma}?ct=${encodeURIComponent(kq.ct)}`;
  } catch {
    loi.textContent = 'Mất kết nối. Kiểm tra mạng rồi thử lại.';
    loi.hidden = false;
  } finally {
    nut.disabled = false;
    render();
  }
});

// ---------- Tabs + ribbon ----------

const IDEAS = {
  Video: 'Cô gái áo dài đi giữa phố Hội An lúc hoàng hôn, máy quay lượn chậm…',
  'Ảnh': 'Chai nước hoa trên đá ướt, ánh sáng xanh, chụp cận cảnh…',
  'Giọng nói': 'Giọng nữ miền Nam, ấm áp, đọc lời quảng cáo quán cà phê…',
  Edit: 'Video 45 giây, cắt theo nhạc, chèn phụ đề tiếng Việt…',
  Tool: 'Tôi cần tool tự làm 50 video ngắn mỗi ngày…',
  'Dịch vụ': 'Làm giúp video giới thiệu cửa hàng dài 30 giây…',
};
let tab = 'Video';

function tabs() {
  const keys = Object.keys(IDEAS).filter((k) => HANG.danhMuc.includes(k) || k === 'Dịch vụ');
  if (!keys.includes(tab)) tab = keys[0] ?? 'Video';
  $('#tabs').innerHTML = keys.map((k) => `<button data-t="${esc(k)}" aria-pressed="${k === tab}">${esc(k)}</button>`).join('');
  $('#idea').placeholder = IDEAS[tab] ?? '';
  $('#hint').textContent = 'Đang chọn: ' + tab;
}
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-t]');
  if (b) { tab = b.dataset.t; tabs(); }
});
$('#go').onclick = () => {
  filter = tab;
  veCho();
  $('#cho').scrollIntoView();
};

// ---------- Nghe thử: chọn giọng rồi nghe MẪU có sẵn ----------
//
// Không có ô nhập câu: mỗi lần sinh là một lần trả tiền cho nhà cung cấp, và
// khách chỉ cần biết giọng nghe thế nào. Máy chủ giữ mẫu trên đĩa nên lần thứ
// hai trở đi không tốn gì.

let audioThu = null;
let talking = false;
function doneTalking() {
  talking = false;
  $('#play').textContent = '▶ Nghe mẫu';
}

/** Đổ 83 giọng Việt vào ô chọn. Nhóm theo giới tính, nhãn kèm vùng. */
function veGiong() {
  const sel = $('#giongChon');
  if (!sel) return;
  const ds = Array.isArray(HANG.giong) ? HANG.giong : [];
  if (!ds.length) {
    sel.innerHTML = '<option value="">(chưa có danh sách giọng)</option>';
    sel.disabled = true;
    return;
  }
  const nhan = (g) => {
    const gt = g.gioiTinh === 'female' ? 'Nữ' : g.gioiTinh === 'male' ? 'Nam' : '';
    const vung = { northern: 'Bắc', central: 'Trung', southern: 'Nam', standard: 'Chuẩn' }[g.vung] ?? '';
    return [g.ten, gt, vung].filter(Boolean).join(' · ');
  };
  const nhom = { Nữ: [], Nam: [], Khác: [] };
  for (const g of ds) {
    const k = g.gioiTinh === 'female' ? 'Nữ' : g.gioiTinh === 'male' ? 'Nam' : 'Khác';
    nhom[k].push(g);
  }
  sel.innerHTML = Object.entries(nhom)
    .filter(([, v]) => v.length)
    .map(([k, v]) => `<optgroup label="${k}">${v.map((g) => `<option value="${esc(g.id)}">${esc(nhan(g))}</option>`).join('')}</optgroup>`)
    .join('');
  // Mặc định: giọng của món giọng đọc trong catalog
  const macDinh = (HANG.sanPham || []).find((p) => p.danhMuc === 'Giọng nói')?.giong;
  if (macDinh && ds.some((g) => g.id === macDinh)) sel.value = macDinh;
}

$('#play').onclick = async () => {
  if (talking) {
    if (audioThu) { audioThu.pause(); audioThu = null; }
    doneTalking();
    return;
  }
  const giong = $('#giongChon')?.value || '';
  if (!giong) { $('#vnote').textContent = 'Chọn một giọng trước.'; return; }

  const nut = $('#play');
  nut.disabled = true;
  nut.textContent = 'Đang tải…';
  $('#vnote').textContent = 'Đang lấy mẫu…';
  try {
    const r = await fetch(`/api/nghe-thu?giong=${encodeURIComponent(giong)}`);
    const j = await r.json();
    if (!r.ok || !j.url) throw new Error(j.loi || `Lỗi ${r.status}`);
    audioThu = new Audio(j.url);
    audioThu.onended = () => { doneTalking(); audioThu = null; };
    await audioThu.play();
    talking = true;
    nut.textContent = '■ Dừng';
    // Nói rõ mẫu mới sinh hay lấy từ kho — để người vận hành biết chi phí.
    $('#vnote').textContent = j.moi
      ? 'Mẫu vừa tạo cho giọng này. Lần sau nghe lại sẽ không tốn thêm.'
      : 'Mẫu có sẵn của giọng này.';
    kick();
  } catch (e) {
    $('#vnote').textContent = e.message || 'Không lấy được mẫu.';
  } finally {
    nut.disabled = false;
    if (!talking) nut.textContent = '▶ Nghe mẫu';
  }
};

const wc = $('#wave');
const wg = wc.getContext('2d');
let ww = 0;
let grad;
function wave(t) {
  if (!ww) return;
  const h = 190;
  wg.clearRect(0, 0, ww, h);
  wg.fillStyle = grad;
  wg.beginPath();
  for (let x = 0, i = 0; x < ww; x += 9, i++) {
    const a = (talking ? 80 : 26) * Math.abs(Math.sin(i * 0.31 + t * (talking ? 7 : 1.2)) * Math.sin(i * 0.11 - t * 2)) * Math.sin((Math.PI * x) / ww) + 3;
    wg.rect(x, h / 2 - a, 5, a * 2);
  }
  wg.fill();
}
new ResizeObserver(() => {
  ww = wc.width = wc.clientWidth;
  wc.height = 190;
  grad = wg.createLinearGradient(0, 0, ww, 0);
  grad.addColorStop(0, '#ffb45c');
  grad.addColorStop(0.5, '#ff5c8a');
  grad.addColorStop(1, '#7ee7ff');
  wave(now);
}).observe(wc);

// ---------- WebGL nền + vẽ thẻ ----------

const FS = `precision mediump float;uniform vec2 r;uniform float t,s,o;
float h(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*4375.5);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
float fb(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p=p*2.03+7.1;a*=.5;}return v;}
void main(){vec2 p=(gl_FragCoord.xy-.5*r)/min(r.x,r.y);float T=t*.25+o;vec3 c;
vec3 ink=vec3(.04,.035,.1),hot=vec3(1.,.36,.54),sun=vec3(1.,.71,.36),ice=vec3(.49,.9,1.),vio=vec3(.38,.22,.85);
if(s<.5){vec2 q=vec2(fb(p*1.6+T*.5),fb(p*1.6-T*.4+4.));float f=fb(p*2.+q*2.6);c=mix(ink,vio,smoothstep(.25,.65,f));c=mix(c,hot,smoothstep(.45,.8,q.x*f*1.6));c+=ice*pow(q.y,4.)*.7;}
else if(s<1.5){c=mix(sun,vio*.5,smoothstep(-.1,.55,p.y));float d=length(p-vec2(0,.08));c=mix(c,vec3(1.,.93,.75),smoothstep(.2,.19,d));c+=hot*.35*exp(-d*4.);
for(int i=0;i<4;i++){float k=float(i);float y=-.02-k*.13+.14*fb(vec2(p.x*(2.+k*.5)+T*(.3+k*.25),k*9.))-.07;c=mix(c,mix(hot*.6,ink,k/3.),smoothstep(.006,0.,p.y-y));}}
else if(s<2.5){float d=length(p),a=atan(p.y,p.x);c=ink;for(int i=0;i<6;i++){float k=float(i);float R=.08+k*.075+.025*sin(a*4.+T*5.+k);c+=mix(hot,ice,k/5.)*.0045/(abs(d-R)+.003);}}
else if(s<3.5){vec2 q=p+vec2(0,.02*sin(T*3.));float a=q.x*.8+q.y;c=ink;for(int i=0;i<5;i++){float k=float(i);float l=abs(a-(k-2.)*.24-.09*sin(q.x*3.+T*4.+k));c+=mix(sun,vio,k/4.)*.011/(l+.012);}}
else if(s<4.5){c=mix(vec3(.16,.09,.22),vec3(.95,.55,.45),smoothstep(.5,-.6,p.y));vec2 q=p-vec2(.02*sin(T*2.),.02);float d=length(q);
if(d<.3){vec3 N=normalize(vec3(q,sqrt(.09-d*d)));float l=max(dot(N,normalize(vec3(-.5+.4*sin(T),.6,.6))),0.);c=mix(vio*.35,sun,l)+pow(l,30.)*.8+ice*pow(1.-N.z,3.)*.6;}
c*=1.-.5*exp(-18.*length(vec2(q.x,(p.y+.34)*4.)))*step(p.y,-.26);}
else if(s<5.5){vec2 q=p;for(int i=1;i<5;i++){float k=float(i);q+=.28/k*vec2(sin(k*2.3*q.y+T*2.),cos(k*1.9*q.x+T*1.6));}float v=.5+.5*sin(q.x*4.+q.y*3.);c=mix(vio*.4,hot,v);c=mix(c,sun,pow(v,4.));c+=.25*pow(.5+.5*sin(q.y*9.),8.);}
else if(s<6.5){float hz=.08;if(p.y>hz){c=mix(ice*.55,ink,smoothstep(hz,.6,p.y));c+=step(.996,h(floor(p*130.)))*.8;c+=sun*.012/(length(p-vec2(.2,.3))+.001)*.9;}
else{float z=1./(hz-p.y+.03);float w=fb(vec2(p.x*z*1.3,z*2.+T*3.));c=mix(ink,vio*.8,w);c+=sun*pow(w,3.)*exp(-abs(p.x-.2)*6.)*2.4;}}
else{vec2 q=p*5.+vec2(T,-T*.6);vec2 g=floor(q),f=fract(q);float m=8.;float id=0.;for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 b=vec2(x,y);vec2 pt=b+.5+.4*sin(T*3.+6.28*vec2(h(g+b),h(g+b+3.)));float d=length(f-pt);if(d<m){m=d;id=h(g+b+9.);}}
c=mix(vio,ice,id)*(1.05-m);c=mix(c,hot,smoothstep(.55,.9,id)*(1.-m));}
if(s>.5)c+=(h(gl_FragCoord.xy)-.5)*.035;gl_FragColor=vec4(c,1);}`;

function makeGL(cv) {
  const gl = cv.getContext('webgl', { antialias: false, depth: false, alpha: false, powerPreference: 'low-power' });
  if (!gl) return null;
  const P = gl.createProgram();
  for (const [ty, src] of [[gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0,1);}'], [gl.FRAGMENT_SHADER, FS]]) {
    const x = gl.createShader(ty);
    gl.shaderSource(x, src);
    gl.compileShader(x);
    gl.attachShader(P, x);
  }
  gl.linkProgram(P);
  if (!gl.getProgramParameter(P, gl.LINK_STATUS)) return null;
  gl.useProgram(P);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const U = Object.fromEntries(['r', 't', 's', 'o'].map((k) => [k, gl.getUniformLocation(P, k)]));
  return (w, hh, t, sc, o) => {
    gl.viewport(0, 0, w, hh);
    gl.uniform2f(U.r, w, hh);
    gl.uniform1f(U.t, t);
    gl.uniform1f(U.s, sc);
    gl.uniform1f(U.o, o);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

const bg = $('#bg');
const bgDraw = makeGL(bg);
const pool = document.createElement('canvas');
const poolDraw = makeGL(pool);
let now = 6;
let last = 0;
let running = false;
let heroOn = true;
let waveOn = false;
let hover = null;
let quality = navigator.hardwareConcurrency <= 4 ? 0.28 : 0.4;
let slow = 0;

function sizeBg() {
  const k = Math.min(quality, 640 / (bg.clientWidth || 1));
  bg.width = Math.max(1, (bg.clientWidth * k) | 0);
  bg.height = Math.max(1, (bg.clientHeight * k) | 0);
  bgDraw && bgDraw(bg.width, bg.height, now * 3, 0, 0);
}
new ResizeObserver(sizeBg).observe(bg);

const sizes = new Map();
function draw(c, t) {
  const z = sizes.get(c);
  if (!poolDraw || !z) return;
  const [w, hh] = z;
  if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; c.g = null; }
  if (pool.width < w || pool.height < hh) {
    pool.width = Math.max(pool.width, w);
    pool.height = Math.max(pool.height, hh);
  }
  poolDraw(w, hh, t, Number(c.dataset.s) || 0, Number(c.dataset.o) || 0);
  (c.g || (c.g = c.getContext('2d'))).drawImage(pool, 0, pool.height - hh, w, hh, 0, 0, w, hh);
}

const queue = [];
let pumping = false;
function pump() {
  queue.splice(0, 3).forEach((c) => draw(c, now));
  if ((pumping = queue.length > 0)) requestAnimationFrame(pump);
}

const io = new IntersectionObserver(
  (es) => es.forEach((e) => {
    const c = e.target;
    if (!e.isIntersecting) return;
    const k = Math.min(1, 320 / (c.offsetWidth || 320));
    sizes.set(c, [(c.offsetWidth * k) | 0, (c.offsetHeight * k) | 0]);
    io.unobserve(c);
    queue.push(c);
    if (!pumping) { pumping = true; requestAnimationFrame(pump); }
  }),
  { rootMargin: '200px' },
);
function watch() {
  io.disconnect();
  sizes.forEach((v, c) => { if (!c.isConnected) sizes.delete(c); });
  $$('canvas.art').forEach((c) => io.observe(c));
}

function need() {
  return !still && !document.hidden && (heroOn || waveOn || hover);
}
function kick() {
  if (!running && need()) { running = true; last = 0; requestAnimationFrame(loop); }
}
function loop(ms) {
  if (!need()) { running = false; return; }
  requestAnimationFrame(loop);
  const d = ms - last;
  if (d < 33) return;
  if (last && d > 55 && ++slow > 30 && quality > 0.2) { quality -= 0.08; slow = 0; sizeBg(); }
  last = ms;
  now = 6 + ms / 1000;
  if (heroOn && bgDraw) bgDraw(bg.width, bg.height, now * 3, 0, 0);
  if (hover) draw(hover, now * 1.7);
  if (waveOn) wave(now);
}
new IntersectionObserver(([e]) => { heroOn = e.isIntersecting; kick(); }).observe($('.hero'));
new IntersectionObserver(([e]) => { document.body.classList.toggle('offhero', !e.isIntersecting); }).observe($('.ribbon'));
new IntersectionObserver(([e]) => { waveOn = e.isIntersecting; kick(); }).observe(wc);
document.addEventListener('visibilitychange', kick);
if (matchMedia('(hover: hover)').matches) {
  document.addEventListener('pointerover', (e) => {
    const b = e.target.closest('.model,.card');
    hover = b ? b.querySelector('canvas') : null;
    kick();
  });
}

// ---------- Chữ đổi + placeholder gõ ----------

const WORDS = ['thước phim', 'bộ ảnh đẹp', 'giọng đọc hay', 'con tool xịn'];
let wi = 0;
setInterval(() => {
  if (still || document.hidden || !heroOn) return;
  const el = $('#swap');
  if (!el) return;
  el.textContent = `Ra cả ${WORDS[++wi % WORDS.length]}.`;
  el.classList.remove('swap');
  void el.offsetWidth;
  el.classList.add('swap');
}, 2800);

let ci = 0;
let ti = '';
setInterval(() => {
  if (document.hidden || !heroOn) return;
  const el = $('#idea');
  if (!el) return;
  const full = IDEAS[tab] ?? '';
  if (still) { el.placeholder = full; return; }
  if (ti !== tab) { ti = tab; ci = 0; }
  ci++;
  if (ci > full.length + 40) ci = 0;
  el.placeholder = full.slice(0, ci) + (ci < full.length ? '▍' : '');
}, 80);

function motionUI() {
  document.body.classList.toggle('paused', still);
  const b = $('#motion');
  if (b) b.textContent = still ? '▶ Bật chuyển động' : '❚❚ Tạm dừng';
}
$('#motion').onclick = () => {
  still = !still;
  try { localStorage.setItem('oway-still', still ? '1' : '0'); } catch {}
  motionUI();
  kick();
};
motionUI();

// ---------- Nav spy ----------

const navLinks = $$('.links a');
const marks = new Set();
const spy = new IntersectionObserver(
  (es) => {
    es.forEach((e) => (e.isIntersecting ? marks.add(e.target.id) : marks.delete(e.target.id)));
    const cur = ['gia', 'giong', 'cho', 'model'].find((id) => marks.has(id));
    navLinks.forEach((a) => a.setAttribute('aria-current', a.hash === '#' + cur));
  },
  { rootMargin: '-30% 0px -55% 0px' },
);
for (const id of ['model', 'cho', 'giong', 'gia']) {
  const el = document.getElementById(id);
  if (el) spy.observe(el);
}

// ---------- Khởi động ----------

taiHang()
  .then(() => {
    sizeBg();
    kick();
  })
  .catch((e) => {
    console.error(e);
    // Không im lặng: nói ra vì sao trang không có gì.
    const vung = document.getElementById('loi-ha-tang');
    if (vung) {
      vung.hidden = false;
      vung.style.cssText = 'max-width:640px;margin:80px auto;padding:24px;border:1px solid #3a2b52;border-radius:18px;background:#15132b;font:15px/1.65 system-ui,sans-serif;color:#f3f1ff';
      vung.innerHTML =
        '<h1 style="font-size:22px;margin:0 0 10px">Không tải được danh mục</h1>' +
        '<p style="margin:0 0 12px;color:#a5a1c9">Máy chủ không trả về <code>/api/hang</code>. ' +
        'Kiểm cửa sổ chạy server, rồi tải lại trang.</p>' +
        '<pre style="background:#0b0a1a;border:1px solid #2c2950;border-radius:10px;padding:12px;font-size:13px;overflow-x:auto;color:#7ee7ff">cd "D:\\! OGen"\n.\\start.bat</pre>';
    }
    toast('Không tải được danh mục — xem hướng dẫn trên trang.');
  });
