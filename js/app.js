/* MyPDF – khởi động ứng dụng: điều hướng, giao diện sáng/tối, PWA. */
(function () {
  'use strict';
  const M = window.MyPDF;
  const { el } = M;
  const content = document.getElementById('content');
  const sidebar = document.getElementById('sidebar');
  const HOMEPAGE = 'https://tranlinh.io.vn';

  // ---------- Thanh bên & bảng điều khiển ----------
  const entries = [{ id: 'viewer', group: 'Đọc', icon: '📖', name: 'Đọc PDF' }, ...M.tools.TOOLS];
  const groups = [];
  for (const t of entries) {
    let g = groups.find((x) => x.name === t.group);
    if (!g) groups.push((g = { name: t.group, items: [] }));
    g.items.push(t);
  }
  for (const g of groups) {
    sidebar.appendChild(el('div', { class: 'nav-group' }, g.name));
    for (const t of g.items) {
      sidebar.appendChild(el('a', { class: 'nav-item', href: '#' + t.id, 'data-id': t.id },
        el('span', { class: 'nav-icon' }, t.icon), el('span', {}, t.name)));
    }
  }
  sidebar.appendChild(el('div', { class: 'nav-foot muted small' },
    el('div', {}, '🌐 Trang chủ: ', el('a', { href: HOMEPAGE, target: '_blank', rel: 'noopener' }, 'tranlinh.io.vn')),
    el('div', {}, 'MyPDF – mã nguồn mở, miễn phí.'),
    el('div', {}, 'Mọi xử lý diễn ra ngay trên máy bạn.')));
  if (M.ads) M.ads.start(sidebar, sidebar.querySelector('.nav-foot'));

  for (const t of M.tools.TOOLS) content.appendChild(t.build ? t.build() : M.tools.buildPanel(t));

  function show(id) {
    if (!document.getElementById('panel-' + id)) id = 'viewer';
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === id));
    document.querySelectorAll('.nav-item').forEach((a) => a.classList.toggle('active', a.dataset.id === id));
    const panel = document.getElementById('panel-' + id);
    if (panel._onShow) panel._onShow();
    if (id === 'viewer') M.viewer.refit();
    if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
    document.body.classList.remove('nav-open');
    if (id !== 'viewer') content.scrollTop = 0;
  }
  sidebar.addEventListener('click', (e) => {
    const a = e.target.closest('.nav-item');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    if (location.hash !== '#' + a.dataset.id) history.pushState(null, '', '#' + a.dataset.id);
    show(a.dataset.id);
  });
  window.addEventListener('popstate', () => show(location.hash.slice(1)));
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
  document.getElementById('navToggle').addEventListener('click', () => document.body.classList.toggle('nav-open'));
  content.addEventListener('click', () => document.body.classList.remove('nav-open'));

  // ---------- Giao diện sáng / tối ----------
  const THEME_KEY = 'mypdf-theme';
  const themeBtn = document.getElementById('themeToggle');
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    themeBtn.textContent = t === 'dark' ? '☀️' : '🌙';
    themeBtn.title = t === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối';
  }
  let theme = null;
  try { theme = localStorage.getItem(THEME_KEY); } catch (_) { /* không có localStorage */ }
  if (!theme) theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  applyTheme(theme);
  themeBtn.addEventListener('click', () => {
    theme = theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    try { localStorage.setItem(THEME_KEY, theme); } catch (_) { /* bỏ qua */ }
  });

  // Ngăn trình duyệt tự mở tệp khi thả ra ngoài vùng nhận
  ['dragover', 'drop'].forEach((t) => window.addEventListener(t, (e) => e.preventDefault()));

  // ---------- PWA: cài đặt như ứng dụng & mở PDF từ hệ điều hành ----------
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* không bắt buộc */ });
  }
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      if (!params.files || !params.files.length) return;
      const file = await params.files[0].getFile();
      show('viewer');
      M.viewer.openFile(file);
    });
  }

  // ---------- Bản cài đặt trên máy tính (Electron) ----------
  if (window.desktop) {
    const D = window.desktop;
    document.body.classList.add('is-desktop');
    D.onOpenFile((f) => {
      show('viewer');
      M.viewer.openBytes(new Uint8Array(f.data), f.name);
    });
    const verLine = el('div', {}, `Phiên bản ${D.version} · `,
      el('button', { class: 'link-btn', type: 'button', onclick: async () => {
        M.toast('Đang kiểm tra cập nhật…');
        const r = await D.checkForUpdates();
        if (r.state === 'error') M.toast('Không kiểm tra được cập nhật: ' + r.message, 'error');
      } }, 'Kiểm tra cập nhật'));
    sidebar.querySelector('.nav-foot').appendChild(verLine);
    let lastState = '';
    D.onUpdate((s) => {
      if (s.state === 'available') M.toast(`Có phiên bản mới ${s.version} – đang tải về…`, 'info', 6000);
      else if (s.state === 'latest' && lastState === 'checking-manual') M.toast('Bạn đang dùng phiên bản mới nhất');
      else if (s.state === 'ready') {
        verLine.replaceChildren(`Phiên bản ${D.version} · `,
          el('button', { class: 'link-btn', type: 'button', onclick: () => D.installUpdate() }, `Cài bản ${s.version}`));
      }
      lastState = s.state;
    });
  }

  M.app = { show };
  show(location.hash.slice(1) || 'viewer');
})();
