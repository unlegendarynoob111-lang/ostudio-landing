'use strict';
/**
 * Hero "hệ hành tinh vành đai" cho ostudio.io.vn.
 *
 * Nguyên tắc:
 *   • App là <a> thật trong DOM — link, focus, SEO đều hoạt động dù JS lỗi.
 *   • Chỉ animate transform + opacity (GPU), không đụng layout mỗi khung hình.
 *   • Vị trí tính bằng requestAnimationFrame: x = rx·cosθ, y = ry·sinθ;
 *     depth = sin(θ) quyết định scale / opacity / z-index và app nằm trước
 *     hay sau hành tinh.
 *   • Hai vành quay ngược chiều, tốc độ khác nhau; hover thì giảm tốc rồi dừng.
 */
(() => {
  const stage = document.querySelector('.orbit-stage');
  if (!stage) return;

  const giam = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Cờ QA: ép quay kể cả khi hệ điều hành bật "giảm chuyển động". Dùng để kiểm
  // chứng chuyển động thật trong trình duyệt tự động (vốn luôn bật reduce).
  // Người dùng thật không có cờ này trong URL.
  const EP_QUAY = /(?:^|[?&])quay=1/.test(location.search);
  const nenDungQuay = () => giam.matches && !EP_QUAY;
  // Cờ QA cũng mở animation CSS cho hạt và nhịp thở (styles.css tắt chúng bằng
  // `animation: none !important` khi giảm chuyển động).
  if (EP_QUAY) document.documentElement.classList.add('orbit-ep-quay');
  const appsWrap = stage.querySelector('.orbit-apps');
  const card = stage.querySelector('.orbit-card');
  const planet = stage.querySelector('.orbit-planet');
  const plane = stage.querySelector('.orbit-plane');
  if (!appsWrap) return;

  const apps = [...appsWrap.querySelectorAll('.orbit-app')].map((el, i) => ({
    el,
    rx: Number(el.dataset.rx) || 0.5,
    ry: Number(el.dataset.ry) || 0.5,
    // Góc bắt đầu rải đều trong vành của nó (data-goc ghi bằng độ cho dễ đọc)
    goc0: (Number(el.dataset.goc) || 0) * Math.PI / 180,
    // Vòng trong quay nhanh hơn (40s), vòng ngoài chậm hơn (60s) và ngược chiều
    chuKy: Number(el.dataset.chuKy) || 60000,
    chieu: Number(el.dataset.chieu) || 1,
    // Lệch pha nhỏ riêng từng app: dừng lại thì các app trong cùng vành không
    // rơi vào thế đối xứng hoàn hảo trông như dàn dựng.
    lech: i * 0.045,
    // Trạng thái hiện tại, nội suy mỗi khung hình
    goc: 0,
    x: 0,
    y: 0,
    s: 1,
    o: 1,
    sau: 0,
    trail: null,
  }));

  // Tạo trail (vệt mờ) cho từng app — nằm dưới badge.
  for (const a of apps) {
    const t = document.createElement('span');
    t.className = 'orbit-trail';
    t.setAttribute('aria-hidden', 'true');
    a.el.appendChild(t);
    a.trail = t;
  }

  // ── Kích thước: đọc từ chính stage, không đoán pixel ────────────────────
  let W = 1, H = 1;
  let damping = 1;         // 1 = quay bình thường; giảm dần về 0 khi hover
  let dampingDich = 1;
  let dangHover = null;
  let hienTai = performance.now();
  let chay = true;
  let raKhoiManHinh = false;

  function doKichThuoc() {
    const r = stage.getBoundingClientRect();
    W = Math.max(1, r.width);
    H = Math.max(1, r.height);
    // Font/nhãn nhỏ lại ở mobile — CSS lo phần đó, ở đây chỉ cần bán kính.
  }

  const ro = new ResizeObserver(doKichThuoc);
  ro.observe(stage);

  // ── Tính vị trí ─────────────────────────────────────────────────────────
  // rx/ry là tỉ lệ so với nửa chiều rộng/cao của stage. Nghiêng hệ đã do CSS
  // (.orbit-plane rotate -13.5deg) xử lý, nên ở đây chỉ là ellipse phẳng
  // trong toạ độ của mặt phẳng nghiêng.
  //
  // Phần "app bay từ tâm ra" cũng làm ở đây: mỗi app có độ trễ riêng (60ms),
  // nhân bán kính theo tiến trình ease-out. Không dùng CSS animation vì nó sẽ
  // đè transform mà vòng lặp này ghi mỗi khung hình.
  const lucBatDau = performance.now();

  function capNhat(now) {
    const dt = Math.min(64, now - hienTai); // kẹp để tab vừa quay lại không nhảy
    hienTai = now;

    // Damping: hover -> về 0 trong ~250ms, rời -> về 1 trong ~600ms
    const toc = dampingDich > damping ? 0.0022 : 0.0009;
    damping += (dampingDich - damping) * Math.min(1, dt * toc);

    const nuaW = W / 2;
    const nuaH = H / 2;

    for (let k = 0; k < apps.length; k++) {
      const a = apps[k];

      // Quay: dθ = dt / chuKy · 2π · chiều · damping
      if (!nenDungQuay()) {
        a.goc += (dt / a.chuKy) * Math.PI * 2 * a.chieu * damping;
      }
      const g = a.goc0 + a.goc + a.lech;
      const cos = Math.cos(g);
      const sin = Math.sin(g);

      // Tiến trình bay vào: 60ms mỗi app, kéo dài 900ms, ease-out cubic.
      const tre = 60 * k + 80;
      const bay = nenDungQuay() ? 1 : Math.max(0, Math.min(1, (now - lucBatDau - tre) / 900));
      const ease = 1 - Math.pow(1 - bay, 3);

      const x = cos * nuaW * a.rx * ease;
      const y = sin * nuaH * a.ry * ease;

      // depth: sin(g) > 0 -> phía dưới (gần người xem, nửa trước);
      // sin(g) < 0 -> phía trên (xa, nửa sau). Với vành nghiêng -13.5deg thì
      // phía dưới màn hình là phần TRƯỚC của vành, nên app ở đó to hơn.
      const sau = y < 0 ? 1 : 0;
      const doSau = y / nuaH; // -1 (xa nhất) .. 1 (gần nhất)

      // scale 0.8..1.05, opacity: nửa sau mờ RÕ để tách lớp (0.34), nửa trước
      // gần như đặc (1.0). Dải 0.8..1.05 chỉ để nhấn thêm chiều sâu, không phải
      // nguồn tách lớp chính.
      const s = 0.8 + ((doSau + 1) / 2) * 0.25;
      const o = (sau ? 0.34 : 1) * (0.88 + ((doSau + 1) / 2) * 0.12) * ease;

      a.x = x;
      a.y = y;
      a.s = s;
      a.o = o;
      a.sau = sau;

      const el = a.el;
      el.style.setProperty('--x', x.toFixed(2) + 'px');
      el.style.setProperty('--y', y.toFixed(2) + 'px');
      el.style.setProperty('--s', s.toFixed(3));
      el.style.setProperty('--o', o.toFixed(3));
      // z-index: trước hành tinh (planet z=3) là 5, sau là 1
      el.style.setProperty('--z', sau ? 1 : 5);
      el.dataset.sau = String(sau);

      // Trail: dài theo phương tiếp tuyến, mờ dần phía sau
      if (a.trail) {
        // Vận tốc tiếp tuyến xấp xỉ: đạo hàm của (cos, sin) = (-sin, cos)
        const tx = -sin * a.rx * a.chieu;
        const ty = cos * a.ry * a.chieu;
        const gocTrail = Math.atan2(ty, tx) * (180 / Math.PI);
        a.trail.style.setProperty('--tl-r', gocTrail.toFixed(1) + 'deg');
        a.trail.style.setProperty('--tl-o', (0.15 + o * 0.3).toFixed(2));
        a.trail.style.setProperty('--tl-w', (26 + s * 22).toFixed(0) + 'px');
      }
    }
  }

  // ── Vòng lặp ────────────────────────────────────────────────────────────
  let raf = 0;
  function vongLap(now) {
    if (chay) capNhat(now);
    raf = requestAnimationFrame(vongLap);
  }

  function batDau() {
    if (raf) return;
    hienTai = performance.now();
    raf = requestAnimationFrame(vongLap);
  }
  function dungLai() {
    if (!raf) return;
    cancelAnimationFrame(raf);
    raf = 0;
  }

  // Tạm dừng khi tab ẩn
  document.addEventListener('visibilitychange', () => {
    chay = !document.hidden && !raKhoiManHinh;
    if (document.hidden) dungLai();
    else batDau();
  });

  // Tạm dừng khi hero ra khỏi màn hình
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((ds) => {
      raKhoiManHinh = !ds[0].isIntersecting;
      chay = !raKhoiManHinh && !document.hidden;
      if (chay) batDau(); else dungLai();
    }, { rootMargin: '120px' });
    io.observe(stage);
  }

  // ── Hover / focus: giảm tốc rồi dừng, hiện thẻ chi tiết ─────────────────
  function viTriThe(a) {
    if (!card) return;
    // Đặt thẻ lệch ra ngoài app một chút, theo hướng từ tâm ra, nhưng KẸP trong
    // stage để thẻ không tràn ra ngoài khung (nhất là app sát mép trái/phải).
    const goc = Math.atan2(a.y, a.x);
    const banKinh = 96;
    let cx = a.x + Math.cos(goc) * banKinh;
    let cy = a.y + Math.sin(goc) * banKinh;
    // Kích thước thẻ khớp CSS: 232px rộng, ~96px cao. Kẹp tâm để cả thẻ nằm trong.
    const nuaTheW = 232 / 2 + 10;
    const nuaTheH = 96 / 2 + 10;
    cx = Math.max(-W / 2 + nuaTheW, Math.min(W / 2 - nuaTheW, cx));
    cy = Math.max(-H / 2 + nuaTheH, Math.min(H / 2 - nuaTheH, cy));
    card.style.setProperty('--cx', cx.toFixed(1) + 'px');
    card.style.setProperty('--cy', cy.toFixed(1) + 'px');
  }

  function moThe(a) {
    if (!card) return;
    dangHover = a;
    dampingDich = 0;
    // Đánh dấu app đang chọn để CSS làm nó nổi hơn phần còn lại.
    for (const x of apps) x.el.classList.toggle('orbit-app--chon', x === a);
    const ten = a.el.dataset.ten || '';
    const tag = a.el.dataset.tag || '';
    const mo = a.el.dataset.mo || '';
    const logo = a.el.querySelector('img')?.getAttribute('src') || '';
    card.innerHTML =
      '<div class="orbit-card__top">'
      + '<img src="' + logo + '" alt="" width="26" height="26">'
      + '<b>' + ten + '</b>'
      + (tag ? '<span class="orbit-card__tag">' + tag + '</span>' : '')
      + '</div>'
      + '<p class="orbit-card__desc">' + mo + '</p>'
      + '<span class="orbit-card__go">Mở <span aria-hidden="true">→</span></span>';
    viTriThe(a);
    card.dataset.hien = '1';
  }

  function dongThe() {
    dangHover = null;
    dampingDich = 1;
    if (card) card.dataset.hien = '0';
    for (const x of apps) x.el.classList.remove('orbit-app--chon');
  }

  for (const a of apps) {
    const el = a.el;
    el.addEventListener('mouseenter', () => moThe(a));
    el.addEventListener('mouseleave', () => { if (dangHover === a) dongThe(); });
    el.addEventListener('focus', () => moThe(a));
    el.addEventListener('blur', () => { if (dangHover === a) dongThe(); });
    // Cảm ứng: chạm lần 1 xem thẻ, chạm lần 2 mở. Ngăn mở ngay ở lần đầu.
    el.addEventListener('click', (ev) => {
      if (el.dataset.cham === '1') { el.dataset.cham = '0'; return; }
      if (window.matchMedia('(hover: none)').matches) {
        ev.preventDefault();
        el.dataset.cham = '1';
        moThe(a);
        setTimeout(() => { el.dataset.cham = '0'; }, 4000);
      }
    });
  }

  // Chạm ra ngoài: đóng thẻ, cho quay lại
  document.addEventListener('pointerdown', (ev) => {
    if (!stage.contains(ev.target)) { if (dangHover) dongThe(); return; }
    if (!ev.target.closest('.orbit-app') && dangHover) dongThe();
  }, { passive: true });

  // ── Parallax nghiêng theo chuột (tắt trên cảm ứng) ──────────────────────
  const coChuot = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  // Cho phép tắt parallax để đo/kiểm (CSS/JS luôn thắng bàn tay đặt transform).
  const KHOA_PARALLAX = /(?:^|[?&])khong-nghieng=1/.test(location.search);
  if (coChuot && plane && !giam.matches && !KHOA_PARALLAX) {
    let dichX = 0, dichY = 0, curX = 0, curY = 0;
    window.addEventListener('mousemove', (ev) => {
      const r = stage.getBoundingClientRect();
      if (r.bottom < 0 || r.top > innerHeight) return;
      dichX = ((ev.clientX - (r.left + r.width / 2)) / r.width) * 2;
      dichY = ((ev.clientY - (r.top + r.height / 2)) / r.height) * 2;
    }, { passive: true });

    setInterval(() => {
      curX += (dichX - curX) * 0.08;
      curY += (dichY - curY) * 0.08;
      // Nghiêng rất nhẹ: tối đa ~2.4deg
      plane.style.transform = 'rotate(' + (-13.5 + curX * 2.4).toFixed(2) + 'deg) '
        + 'perspective(1200px) rotateY(' + (curX * 2.0).toFixed(2) + 'deg) '
        + 'rotateX(' + (-curY * 1.6).toFixed(2) + 'deg)';
      if (planet) {
        planet.style.setProperty('--px', (curX * 4).toFixed(2) + 'px');
        planet.style.setProperty('--py', (curY * 4).toFixed(2) + 'px');
      }
    }, 1000 / 30);
  }

  // ── Sinh sao nền ────────────────────────────────────────────────────────
  // Chấm sáng nhỏ trôi chậm + lấp lánh lệch nhịp. Số lượng theo diện tích khung
  // để mobile không phải vẽ 90 hạt vô ích.
  (function sinhSao() {
    const hop = stage.parentElement.querySelector('.orbit-sao');
    if (!hop) return;
    const r = stage.parentElement.getBoundingClientRect();
    const soLuong = Math.max(26, Math.min(90, Math.round((r.width * r.height) / 11000)));
    const manh = document.createDocumentFragment();
    for (let i = 0; i < soLuong; i++) {
      const b = document.createElement('b');
      const co = (Math.random() * 1.8 + 1).toFixed(1);
      b.style.setProperty('--s', co + 'px');
      b.style.setProperty('--o', (0.35 + Math.random() * 0.55).toFixed(2));
      b.style.setProperty('--tre', (Math.random() * 8).toFixed(2) + 's');
      b.style.setProperty('--troi', (18 + Math.random() * 26).toFixed(0) + 's');
      b.style.setProperty('--dx', ((Math.random() - 0.5) * 40).toFixed(0) + 'px');
      b.style.setProperty('--dy', (-28 - Math.random() * 46).toFixed(0) + 'px');
      b.style.left = (Math.random() * 100).toFixed(2) + '%';
      b.style.top = (Math.random() * 100).toFixed(2) + '%';
      manh.appendChild(b);
    }
    hop.appendChild(manh);
  })();

  // ── Sinh hạt vành đai ───────────────────────────────────────────────────
  // Hạt nằm trên ellipse của vành ngoài, cả vòng quay chậm. Rất mờ — chỉ để
  // vành có "chất" chứ không phải đường kẻ.
  (function sinhHat() {
    const hop = stage.parentElement.querySelector('.orbit-hut');
    if (!hop) return;
    const soLuong = window.matchMedia('(max-width: 760px)').matches ? 46 : 110;
    const manh = document.createDocumentFragment();
    for (let i = 0; i < soLuong; i++) {
      const gocHat = (i / soLuong) * Math.PI * 2 + Math.random() * 0.05;
      // Bán kính theo % của hộp .orbit-hut (khớp bán kính vành ngoài: 0.9 / 0.78)
      const rx = 45 * (0.97 + Math.random() * 0.06);
      const ry = 39 * (0.97 + Math.random() * 0.06);
      const i2 = document.createElement('i');
      i2.style.setProperty('--hx', (Math.cos(gocHat) * rx).toFixed(2) + 'px');
      i2.style.setProperty('--hy', (Math.sin(gocHat) * ry).toFixed(2) + 'px');
      i2.style.setProperty('--s', (1 + Math.random() * 1.6).toFixed(1) + 'px');
      i2.style.setProperty('--o', (0.15 + Math.random() * 0.45).toFixed(2));
      manh.appendChild(i2);
    }
    hop.appendChild(manh);
  })();

  // Đặt bán kính hạt theo px thật của khung, để ellipse hạt khớp vành vẽ.
  function canHat() {
    const hop = stage.parentElement.querySelector('.orbit-hut');
    if (!hop) return;
    const r = hop.getBoundingClientRect();
    const rx = r.width * 0.45;
    const ry = r.height * 0.39;
    const ds = hop.querySelectorAll('i');
    ds.forEach((el, i) => {
      const gocHat = (i / ds.length) * Math.PI * 2;
      el.style.setProperty('--hx', (Math.cos(gocHat) * rx * (0.97 + (i % 7) * 0.01)).toFixed(1) + 'px');
      el.style.setProperty('--hy', (Math.sin(gocHat) * ry * (0.97 + (i % 5) * 0.012)).toFixed(1) + 'px');
    });
  }
  canHat();
  ro.observe(stage.parentElement);

  // ── Bắt đầu ─────────────────────────────────────────────────────────────
  doKichThuoc();
  // Vị trí đầu tiên ngay, để app không nhảy từ tâm ra ở khung hình đầu
  for (const a of apps) { a.goc = 0; }
  capNhat(performance.now());
  batDau();

  // Khi đổi cài đặt giảm chuyển động: vẽ lại một lần rồi dừng
  giam.addEventListener('change', () => {
    if (giam.matches) {
      capNhat(performance.now());
      damping = 1; dampingDich = 1;
    }
  });

  // Cho phép các app hiện dần (stagger) bằng class trên stage
  requestAnimationFrame(() => {
    stage.classList.add('orbit-ready');
  });
})();
