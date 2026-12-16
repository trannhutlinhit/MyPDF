/* MyPDF – khung quảng cáo riêng (không dùng mạng quảng cáo bên ngoài).
 *
 * Nội dung lấy từ https://tranlinh.io.vn/mypdf/ads.json (quản trị ở tranlinh.io.vn →
 * Quản trị → Quảng cáo MyPDF; mặc định là các phần mềm miễn phí của tranlinh.io.vn);
 * nếu không đọc được thì lấy bản dự phòng ads/ads.json trong kho mã GitHub. Sửa nội dung trên trang quản trị là mọi bản MyPDF tự đổi theo,
 * không cần phát hành phiên bản mới. Không gửi thông tin người dùng, không theo dõi;
 * mất mạng thì dùng nội dung đã lưu lần trước hoặc ẩn khung.
 */
(function () {
  'use strict';
  const M = window.MyPDF;
  const { el } = M;

  // Thứ tự nguồn: trang của bạn trước, GitHub dự phòng (bản máy tính dùng danh sách tương tự trong desktop/main.js)
  const ADS_SOURCES = [
    'https://tranlinh.io.vn/mypdf/ads.json',
    'https://raw.githubusercontent.com/trannhutlinhit/MyPDF/HEAD/ads/ads.json',
  ];
  const CACHE_KEY = 'mypdf-ads-cache';
  const HIDE_KEY = 'mypdf-ads-hidden';
  const REFRESH_MS = 6 * 3600 * 1000;

  const isHttp = (u) => /^https?:\/\//i.test(u || '');
  const today = () => new Date().toISOString().slice(0, 10);

  /** Ảnh: đường dẫn tương đối tính theo địa chỉ ads.json; chỉ nhận https. */
  function httpsUrl(v, baseUrl) {
    if (!v) return null;
    try { const u = new URL(String(v), baseUrl).href; return /^https:\/\//i.test(u) ? u : null; } catch (_) { return null; }
  }

  /** Kiểm tra & làm sạch dữ liệu quảng cáo (chỉ nhận chữ thường và liên kết http/https). */
  function clean(data, baseUrl) {
    if (!data || data.enabled === false || !Array.isArray(data.ads)) return null;
    const d = today();
    const ads = [];
    for (const a of data.ads) {
      if (!a || a.enabled === false) continue;
      if (a.start && String(a.start) > d) continue;
      if (a.end && String(a.end) < d) continue;
      const image = httpsUrl(a.image, baseUrl);
      const icon = httpsUrl(a.icon, baseUrl);
      const url = isHttp(a.url) ? String(a.url) : null;
      const title = a.title ? String(a.title).slice(0, 80) : '';
      const text = a.text ? String(a.text).slice(0, 200) : '';
      const button = a.button ? String(a.button).slice(0, 30) : '';
      if (!image && !title && !text) continue;
      ads.push({ image, icon, url, title, text, button, weight: Math.max(1, +a.weight || 1) });
    }
    if (!ads.length) return null;
    return { ads, rotate: Math.max(5, +data.rotateSeconds || 20), label: data.label ? String(data.label).slice(0, 30) : 'Quảng cáo' };
  }

  function load() {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch (_) { return null; }
  }
  function store(raw, url) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), raw, url })); } catch (_) { /* ignore */ }
  }

  async function fetchOne(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10000);
    try {
      const res = await fetch(url + '?t=' + Math.floor(Date.now() / 600000), { cache: 'no-store', signal: ctl.signal });
      if (!res.ok) return null;
      const text = await res.text();
      if (text.length > 100000) return null;
      JSON.parse(text); // trang lỗi / không phải JSON → thử nguồn sau
      return { url, text };
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Lấy ads.json mới nhất → { raw, url } hoặc null. */
  async function fetchAds() {
    let got = null;
    if (window.desktop && window.desktop.fetchAds) {
      try { got = await window.desktop.fetchAds(); } catch (_) { got = null; }
    } else {
      for (const u of ADS_SOURCES) { got = await fetchOne(u); if (got) break; }
    }
    if (!got) return null;
    try {
      const raw = JSON.parse(got.text);
      store(raw, got.url);
      return { raw, url: got.url };
    } catch (_) { return null; }
  }

  // ---------- Hiển thị ----------
  const box = el('div', { class: 'ad-box', hidden: true, 'aria-label': 'Quảng cáo' });
  let state = null, idx = -1, timer = null;

  function pick() {
    const ads = state.ads;
    if (ads.length === 1) return 0;
    // xoay vòng có trọng số, không lặp lại quảng cáo vừa hiện
    const total = ads.reduce((s, a, i) => s + (i === idx ? 0 : a.weight), 0);
    let r = Math.random() * total;
    for (let i = 0; i < ads.length; i++) {
      if (i === idx) continue;
      r -= ads[i].weight;
      if (r <= 0) return i;
    }
    return (idx + 1) % ads.length;
  }

  function render() {
    if (!state) { box.hidden = true; return; }
    idx = pick();
    const a = state.ads[idx];
    const inner = el(a.url ? 'a' : 'div', a.url ? { class: 'ad-card', href: a.url, target: '_blank', rel: 'noopener sponsored' } : { class: 'ad-card' },
      a.image ? el('img', { class: 'ad-img', src: a.image, alt: a.title || 'Quảng cáo', loading: 'lazy' }) : null,
      a.title ? el('div', { class: 'ad-title' }, a.icon ? el('img', { class: 'ad-icon', src: a.icon, alt: '' }) : null, a.title) : null,
      a.text ? el('div', { class: 'ad-text' }, a.text) : null,
      a.button && a.url ? el('span', { class: 'ad-btn' }, a.button) : null);
    const icon = inner.querySelector('.ad-icon');
    if (icon) icon.addEventListener('error', () => icon.remove());
    const img = inner.querySelector('.ad-img');
    if (img) {
      img.addEventListener('error', () => {
        img.remove();
        if (!a.title && !a.text) box.hidden = true; // ảnh không tải được (mất mạng) và không có chữ → ẩn
      });
    }
    box.replaceChildren(
      el('div', { class: 'ad-head' },
        el('span', {}, state.label),
        el('button', { class: 'ad-close', type: 'button', title: 'Ẩn quảng cáo đến lần mở sau', 'aria-label': 'Ẩn quảng cáo', onclick: hide }, '×')),
      inner);
    box.hidden = false;
  }

  function hide() {
    try { sessionStorage.setItem(HIDE_KEY, '1'); } catch (_) { /* ignore */ }
    box.hidden = true;
    clearInterval(timer);
  }

  function apply(raw, url) {
    state = clean(raw, url || ADS_SOURCES[0]);
    clearInterval(timer);
    render();
    if (state && state.ads.length > 1) timer = setInterval(render, state.rotate * 1000);
  }

  function start(container, before) {
    try { if (sessionStorage.getItem(HIDE_KEY)) return; } catch (_) { /* ignore */ }
    container.insertBefore(box, before || null);
    const cached = load();
    if (cached && cached.raw) apply(cached.raw, cached.url);
    const refresh = async () => {
      const got = await fetchAds();
      let hidden = false;
      try { hidden = !!sessionStorage.getItem(HIDE_KEY); } catch (_) { /* ignore */ }
      if (got && !hidden) apply(got.raw, got.url);
    };
    if (!cached || Date.now() - cached.t > 60000) refresh();
    setInterval(refresh, REFRESH_MS);
  }

  M.ads = { start, clean, ADS_SOURCES };
})();
