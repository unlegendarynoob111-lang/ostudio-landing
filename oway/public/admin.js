// Panel quản trị OWay.
//
// Toàn bộ dữ liệu đi qua /api/admin/*; mỗi lời gọi đều kiểm phiên ở máy chủ.
// Ở đây chỉ lo hiển thị và gọi hành động — không có chỗ nào tự quyết định
// "đã trả tiền" hay "được phép", vì client không phải nơi tin được.

const $ = (s) => document.querySelector(s);
const vnd = (n) => Number(n ?? 0).toLocaleString('vi-VN') + 'đ';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const luc = (ms) => (ms ? new Date(ms).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' }) : '—');

function toast(m) {
  const t = $('#toast');
  t.textContent = m;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), 2200);
}

async function api(duong, options = {}) {
  const resp = await fetch(duong, {
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    ...options,
  });
  let body = null;
  try { body = await resp.json(); } catch {}
  if (resp.status === 401) { hienLogin(); throw new Error('chưa đăng nhập'); }
  if (!resp.ok) throw new Error(body?.loi || `HTTP ${resp.status}`);
  return body;
}

let tabHienTai = 'tong-quan';
let tab = 'tong-quan';
let dsDon = [];
let locCB = false;

// ---------- Đăng nhập ----------

function hienLogin() {
  $('#login').hidden = false;
  $('#panel').hidden = true;
}

async function kiemPhien() {
  const resp = await fetch('/api/admin/session', { headers: { Accept: 'application/json' } });
  const kq = await resp.json().catch(() => ({}));
  if (resp.ok && kq.ok) {
    $('#login').hidden = true;
    $('#panel').hidden = false;
    $('#aiEmail').textContent = kq.email || '';
    await taiTongQuan();
    return;
  }
  $('#login').hidden = false;
  $('#panel').hidden = true;
  $('#googleBtn').hidden = !kq.googleBat;
  $('#loginForm').querySelector('input').closest('label').hidden = !kq.matKhauBat;
  if (!kq.googleBat && !kq.matKhauBat) {
    $('#loginNote').textContent = 'Chưa cấu hình đăng nhập. Đặt OWAY_SESSION_SECRET và OWAY_ADMIN_PASSWORD (hoặc Google) trong biến môi trường.';
  }
}

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const loi = $('#loginLoi');
  loi.hidden = true;
  try {
    const resp = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ matKhau: $('#matKhau').value }),
    });
    const kq = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      loi.textContent = kq.loi || 'Đăng nhập thất bại.';
      loi.hidden = false;
      return;
    }
    $('#matKhau').value = '';
    await kiemPhien();
  } catch {
    loi.textContent = 'Mất kết nối.';
    loi.hidden = false;
  }
});

$('#googleBtn').onclick = async () => {
  try {
    const kq = await api('/api/admin/google/start');
    if (kq.url) location.href = kq.url;
  } catch (e) {
    toast(e.message);
  }
};

$('#logout').onclick = async () => {
  await fetch('/api/admin/logout', { method: 'POST' });
  hienLogin();
};

// ---------- Tabs ----------

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  tab = b.dataset.tab;
  for (const x of document.querySelectorAll('[data-tab]')) x.setAttribute('aria-pressed', String(x.dataset.tab === tab));
  for (const id of ['tong-quan', 'don', 'canh-bao']) $(`#tab-${id}`).hidden = id !== tab;
  if (tab === 'don') void taiDon();
  if (tab === 'canh-bao') void taiCanhBao();
});

// ---------- Tổng quan ----------

async function taiTongQuan() {
  try {
    const kq = await api('/api/admin/tong-quan');
    veTongQuan(kq);
  } catch (e) {
    if (e.message !== 'chưa đăng nhập') toast('Không tải được tổng quan: ' + e.message);
  }
}

function veTongQuan(kq) {
  const t = kq.thongKe;
  $('#statCards').innerHTML = `
    <div class="card-s hot"><small>Doanh thu</small><b>${vnd(t.doanhThu)}</b></div>
    <div class="card-s"><small>Đơn đã trả</small><b>${t.donDaTra}</b></div>
    <div class="card-s"><small>Chờ thanh toán</small><b>${t.donCho}</b></div>
    <div class="card-s"><small>Chờ giao tay</small><b>${t.donChoGiao}</b></div>
    <div class="card-s"><small>Tổng đơn</small><b>${t.tongDon}</b></div>`;

  // thẻ "chờ giao" ở trên là ước lượng thô; thay bằng số thật nếu server trả về
  const pay = kq.thanhToan;
  const pill = $('#payPill');
  pill.className = 'pill ' + (pay.khoa ? 'bad' : pay.bat ? 'ok' : 'warn');
  pill.textContent = pay.khoa ? (pay.khoaTay ? 'Đang khoá tay' : 'Tự khoá — API lỗi') : pay.bat ? 'Đang nhận tiền' : 'Tắt / shop đóng';

  $('#payInfo').innerHTML = `
    <div><span>Tiền tố</span><b>${esc(pay.tienTo)}</b></div>
    <div><span>Health probe</span><b>${pay.lanKiemCuoi ? `lần cuối ${luc(pay.lanKiemCuoi)} · HTTP ${esc(pay.httpCuoi ?? '—')}` : 'chưa chạy'}</b></div>
    <div><span>Lỗi liên tiếp</span><b>${pay.loiLienTiep}${pay.loiCuoi ? ` · ${esc(pay.loiCuoi)}` : ''}</b></div>
    <div><span>Nhà cung cấp</span><b>${esc(kq.nhaCungCap.ten)}${kq.nhaCungCap.sanSang ? '' : ' — chưa cấu hình'}</b></div>
    <div><span>Khoá ký license</span><b>${kq.license.coKhoaKy ? 'có' : 'THIẾU'}</b></div>
    <div><span>Sổ</span><b>${kq.kho.soDon} đơn · ${kq.kho.soGiaoDich} giao dịch</b></div>`;

  const mini = kq.canhBao ?? [];
  $('#cbMini').innerHTML = mini.length
    ? mini.slice(0, 5).map(veCanhBao).join('')
    : '<p class="empty-s">Không có cảnh báo nào.</p>';
  const dem = mini.length;
  $('#cbCount').hidden = !dem;
  $('#cbCount').textContent = dem;

  veChart(t.theoNgay);
}

function veChart(ds) {
  const map = new Map(ds ?? []);
  const ngay = [];
  for (let i = 13; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    ngay.push(d.toISOString().slice(0, 10));
  }
  const max = Math.max(1, ...ngay.map((k) => map.get(k) ?? 0));
  $('#chart').innerHTML = ngay
    .map((k) => {
      const v = map.get(k) ?? 0;
      const cao = Math.round((v / max) * 100);
      return `<div class="bar" title="${k}: ${vnd(v)}"><i style="height:${v ? Math.max(4, cao) : 2}%"></i><span>${k.slice(8)}/${k.slice(5, 7)}</span></div>`;
    })
    .join('');
}

function veCanhBao(c) {
  return `<div class="cb sev-${esc(c.mucDo)}">
    <div class="t"><b>${esc(c.tieuDe)}</b><small>${esc(c.chiTiet)}${c.maDon ? ` · đơn <a href="#" data-mo="${esc(c.maDon)}" style="color:var(--ice)">${esc(c.maDon)}</a>` : ''}</small>
    <small style="color:#6f6b93">${luc(c.lanCuoi)}${c.soLan > 1 ? ` · ${c.soLan} lần` : ''}</small></div>
    ${c.trangThai === 'chua-xu-ly' ? `<button class="x" data-xu-ly="${esc(c.khoa)}">Đã xử lý</button>` : ''}
  </div>`;
}

// ---------- Đơn ----------

async function taiDon() {
  try {
    const q = encodeURIComponent($('#q').value.trim());
    const tt = encodeURIComponent($('#locTrangThai').value);
    const kq = await api(`/api/admin/don?tim=${q}&trangThai=${tt}&gioiHan=300`);
    dsDon = kq.don;
    veDon();
  } catch (e) {
    if (e.message !== 'chưa đăng nhập') toast('Không tải được đơn: ' + e.message);
  }
}

function veDon() {
  const tb = $('#tblDon tbody');
  if (!dsDon.length) {
    tb.innerHTML = '<tr><td colspan="7" class="empty-s">Không có đơn nào khớp.</td></tr>';
    return;
  }
  tb.innerHTML = dsDon.map((d) => {
    const mon = d.mon.map((m) => `${m.ten} ×${m.soLuong}`).join(', ');
    const hanhDong = [];
    if (['da-thanh-toan', 'cho-giao'].includes(d.trangThai)) hanhDong.push(`<button data-giao="${esc(d.ma)}">Giao tay</button>`);
    if (['da-thanh-toan', 'cho-giao', 'dang-giao'].includes(d.trangThai)) hanhDong.push(`<button data-giao-lai="${esc(d.ma)}">Giao lại</button>`);
    if (['cho-thanh-toan', 'da-thanh-toan'].includes(d.trangThai)) hanhDong.push(`<button data-huy="${esc(d.ma)}">Huỷ</button>`);
    return `<tr>
      <td class="ma">${esc(d.ma)}</td>
      <td>${esc(d.khach?.ten || '—')}<br><small style="color:#6f6b93">${esc(d.khach?.lienHe || d.khach?.email || '')}</small></td>
      <td class="mon-c" title="${esc(mon)}">${esc(mon)}</td>
      <td class="so">${vnd(d.soTien)}</td>
      <td><span class="s-badge s-${esc(d.trangThai)}">${esc(nhanTT(d.trangThai))}</span></td>
      <td style="white-space:nowrap;color:#6f6b93">${luc(d.luc)}</td>
      <td><div class="act"><button data-xem="${esc(d.ma)}">Xem</button>${hanhDong.join('')}</div></td>
    </tr>`;
  }).join('');
}

function nhanTT(t) {
  return {
    'cho-thanh-toan': 'Chờ trả',
    'da-thanh-toan': 'Đã trả',
    'dang-giao': 'Đang giao',
    'cho-giao': 'Chờ giao',
    'da-giao': 'Đã giao',
    'da-huy': 'Đã huỷ',
  }[t] ?? t;
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-xem],[data-giao],[data-giao-lai],[data-huy],[data-xu-ly],[data-mo]');
  if (!b) return;
  const d = b.dataset;

  if (d.mo) {
    e.preventDefault();
    tab = 'don';
    for (const x of document.querySelectorAll('[data-tab]')) x.setAttribute('aria-pressed', String(x.dataset.tab === 'don'));
    for (const id of ['tong-quan', 'don', 'canh-bao']) $(`#tab-${id}`).hidden = id !== 'don';
    $('#q').value = d.mo;
    await taiDon();
    return;
  }

  if (d.xuLy) {
    try {
      await api('/api/admin/canh-bao', { method: 'POST', body: JSON.stringify({ khoa: d.xuLy }) });
      toast('Đã đánh dấu xử lý');
      await taiTongQuan();
      if (tab === 'canh-bao') await taiCanhBao();
    } catch (err) { toast(err.message); }
    return;
  }

  if (d.xem) {
    const don = dsDon.find((x) => x.ma === d.xem);
    if (don) moChiTiet(don);
    return;
  }

  if (d.giao || d.giaoLai || d.huy) {
    const ma = d.giao || d.giaoLai || d.huy;
    const viec = d.giao ? 'giao' : d.giaoLai ? 'giao-lai' : 'huy';
    const hoi = viec === 'huy' ? `Huỷ đơn ${ma}?` : viec === 'giao' ? `Đánh dấu đơn ${ma} là đã giao?` : `Chạy lại giao hàng cho đơn ${ma}?`;
    if (!confirm(hoi)) return;
    try {
      await api(`/api/admin/don/${ma}/${viec}`, { method: 'POST' });
      toast('Xong');
      await taiDon();
    } catch (err) { toast(err.message); }
  }
});

function moChiTiet(d) {
  $('#ctTitle').textContent = `Đơn ${d.ma}`;
  const mon = d.mon.map((m) => `<div><span>${esc(m.ten)} ×${m.soLuong}</span><b>${vnd(m.gia * m.soLuong)}</b></div>`).join('');
  const keys = d.giaoHang?.keys?.length
    ? `<h4 style="margin:16px 0 8px;font-size:13px;color:var(--mute)">Key đã phát</h4>${d.giaoHang.keys.map((k) => `<div class="k">${esc(k.key)}</div>`).join('')}`
    : '';
  const conTay = Array.isArray(d.choThuCong) && d.choThuCong.length
    ? `<h4 style="margin:16px 0 8px;font-size:13px;color:var(--mute)">Chờ làm tay</h4>${d.choThuCong.map((m) => `<div class="det"><div><span>${esc(m.ten)}</span></div><b>×${m.soLuong}</b></div>`).join('')}`
    : '';
  const nhatKy = (d.nhatKy ?? []).map((n) => `<div><span>${luc(n.luc)} · ${esc(n.viec)}</span><b>${esc(n.trangThai ?? n.maGiaoDich ?? '')}</b></div>`).join('');
  $('#ctBody').innerHTML = `
    <div class="det">
      <div><span>Trạng thái</span><b>${esc(nhanTT(d.trangThai))}</b></div>
      <div><span>Khách</span><b>${esc(d.khach?.ten || '—')}</b></div>
      <div><span>Liên hệ</span><b>${esc(d.khach?.lienHe || '—')}</b></div>
      <div><span>Email</span><b>${esc(d.khach?.email || '—')}</b></div>
      <div><span>Tạo lúc</span><b>${luc(d.luc)}</b></div>
      ${d.daTraLuc ? `<div><span>Trả lúc</span><b>${luc(d.daTraLuc)}</b></div>` : ''}
      ${d.maGiaoDich ? `<div><span>Mã giao dịch</span><b>${esc(d.maGiaoDich)}</b></div>` : ''}
      ${Number(d.soTien) === 0
        ? `<div><span>Thanh toán</span><b style="color:var(--ok)">Miễn phí — không có chuyển khoản</b></div>`
        : (Number.isFinite(d.soTienNhan) ? `<div><span>Tiền nhận</span><b>${vnd(d.soTienNhan)}</b></div>` : '')}
      ${d.loiGiao ? `<div><span>Lỗi giao</span><b style="color:var(--hot)">${esc(d.loiGiao)}</b></div>` : ''}
    </div>
    <h4 style="margin:0 0 8px;font-size:13px;color:var(--mute)">Món</h4>
    <div class="det">${mon}<div><span style="color:var(--fg)">Tổng</span><b style="color:var(--sun)">${vnd(d.soTien)}</b></div></div>
    ${d.ghiChu ? `<h4 style="margin:0 0 6px;font-size:13px;color:var(--mute)">Ghi chú của khách</h4><p style="font-size:13.5px;margin-bottom:16px">${esc(d.ghiChu)}</p>` : ''}
    ${conTay}
    ${keys}
    ${nhatKy ? `<h4 style="margin:16px 0 8px;font-size:13px;color:var(--mute)">Nhật ký</h4><div class="det">${nhatKy}</div>` : ''}`;
  $('#chiTiet').showModal();
}

$('#ctClose').onclick = () => $('#chiTiet').close();
$('#chiTiet').onclick = (e) => { if (e.target === $('#chiTiet')) $('#chiTiet').close(); };

// ---------- Cảnh báo ----------

async function taiCanhBao() {
  try {
    const kq = await api(`/api/admin/canh-bao?tatCa=${locCB ? 1 : 0}`);
    $('#cbList').innerHTML = kq.canhBao.length ? kq.canhBao.map(veCanhBao).join('') : '<p class="empty-s">Không có cảnh báo.</p>';
    $('#cbCount').hidden = !kq.canhBao.length;
    $('#cbCount').textContent = kq.canhBao.length;
  } catch (e) {
    if (e.message !== 'chưa đăng nhập') toast(e.message);
  }
}

$('#cbTatCa').onclick = () => {
  locCB = !locCB;
  $('#cbTatCa').textContent = locCB ? 'Chỉ hiện chưa xử lý' : 'Hiện cả đã xử lý';
  void taiCanhBao();
};

// ---------- Hành động thanh toán ----------

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  b.disabled = true;
  try {
    if (act === 'kiem-ngan-hang') {
      const kq = await api('/api/admin/kiem-ngan-hang', { method: 'POST' });
      const tt = kq.thanhToan;
      toast(tt.khoa ? 'API lỗi — thanh toán đang khoá' : `API ổn (HTTP ${tt.httpCuoi ?? 200})`);
      await taiTongQuan();
    } else if (act === 'doi-soat') {
      const kq = await api('/api/admin/doi-soat', { method: 'POST' });
      const r = kq.ketQua;
      toast(r.skipped ? `Bỏ qua: ${r.skipped}` : `Xem ${r.checked ?? 0} giao dịch, chốt ${r.chot ?? r.settled ?? 0} đơn`);
      await taiTongQuan();
      if (tab === 'don') await taiDon();
    } else if (act === 'sao-luu') {
      const kq = await api('/api/admin/sao-luu', { method: 'POST' });
      toast('Đã sao lưu: ' + kq.ten);
    }
  } catch (err) {
    toast(err.message);
  } finally {
    b.disabled = false;
  }
});

// ---------- Lọc, làm mới ----------

let henQ;
$('#q').addEventListener('input', () => {
  clearTimeout(henQ);
  henQ = setTimeout(() => void taiDon(), 250);
});
$('#locTrangThai').addEventListener('change', () => void taiDon());

$('#refresh').onclick = async () => {
  await taiTongQuan();
  if (tab === 'don') await taiDon();
  if (tab === 'canh-bao') await taiCanhBao();
  toast('Đã làm mới');
};

setInterval(() => {
  if ($('#panel').hidden) return;
  if (tab === 'tong-quan') void taiTongQuan();
}, 20_000);

void kiemPhien();
