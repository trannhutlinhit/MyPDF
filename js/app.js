/* MyPDF – khởi động ứng dụng: điều hướng, giao diện sáng/tối, PWA. */
(function () {
  'use strict';
  const M = window.MyPDF;
  const { el } = M;
  const content = document.getElementById('content');
  const sidebar = document.getElementById('sidebar');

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
    el('div', {}, 'MyPDF – mã nguồn mở, miễn phí.'),
    el('div', {}, 'Mọi xử lý diễn ra ngay trên máy bạn.')));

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

  M.app = { show };
  show(location.hash.slice(1) || 'viewer');
})();
