/* MyPDF – trình đọc PDF (pdf.js). */
(function () {
  'use strict';
  const M = window.MyPDF;
  const $ = (id) => document.getElementById(id);

  const ui = {
    panel: $('panel-viewer'), pages: $('vPages'), empty: $('vEmpty'), thumbs: $('vThumbList'),
    page: $('vPage'), total: $('vTotal'), zoom: $('vZoom'), search: $('vSearch'),
    searchInfo: $('vSearchInfo'), status: $('vStatus'), file: $('vFile'),
  };

  const S = {
    pdf: null, bytes: null, name: '', token: 0,
    scale: 1, zoomMode: 'page-fit', rotation: 0,
    views: [], // {num, wrap, canvasHost, textHost, w1, h1, rendered, task}
    thumbViews: [],
    current: 1,
    search: { query: '', pages: [], index: -1, texts: null },
  };

  let pageObserver = null;
  let thumbObserver = null;
  const renderQueue = M.limiter(2);
  const thumbQueue = M.limiter(2);

  // ---------- Mở tệp ----------
  async function openFile(file) {
    if (!file) return;
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) {
      M.toast(`“${file.name}” không phải tệp PDF`, 'error');
      return;
    }
    const bytes = await M.readFile(file);
    await openBytes(bytes, file.name);
  }

  async function openBytes(bytes, name) {
    const token = ++S.token;
    setStatus('Đang mở…');
    let pdf;
    try {
      pdf = await M.openPdfJsInteractive(bytes, name);
    } catch (e) {
      setStatus('');
      M.toast(e.message || 'Không mở được tệp PDF', 'error');
      return;
    }
    if (token !== S.token) { pdf.destroy(); return; }
    if (S.pdf) S.pdf.destroy();
    Object.assign(S, { pdf, bytes, name, rotation: 0, current: 1 });
    S.search = { query: '', pages: [], index: -1, texts: null };
    ui.search.value = '';
    ui.searchInfo.textContent = '';
    document.title = `${name} – MyPDF`;
    ui.panel.classList.add('has-doc');
    await buildPages(token);
    if (token !== S.token) return;
    let meta = '';
    try {
      const info = await pdf.getMetadata();
      if (info && info.info && info.info.Title) meta = ` · ${info.info.Title}`;
    } catch (_) { /* bỏ qua */ }
    setStatus(`${name} · ${pdf.numPages} trang · ${M.formatBytes(bytes.length)}${meta}`);
    M.bus.dispatchEvent(new CustomEvent('viewer:opened', { detail: { name, bytes } }));
  }

  // ---------- Dựng trang ----------
  async function buildPages(token) {
    const { pdf } = S;
    ui.pages.querySelectorAll('.page').forEach((n) => n.remove());
    ui.thumbs.innerHTML = '';
    if (pageObserver) pageObserver.disconnect();
    if (thumbObserver) thumbObserver.disconnect();
    S.views = [];
    S.thumbViews = [];

    // Kích thước gốc của từng trang (pt, đã tính /Rotate của trang).
    const sizes = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const p = await pdf.getPage(i);
      if (token !== S.token) return;
      const vp = p.getViewport({ scale: 1 });
      sizes.push({ w: vp.width, h: vp.height });
    }

    const frag = document.createDocumentFragment();
    const tfrag = document.createDocumentFragment();
    sizes.forEach((sz, idx) => {
      const num = idx + 1;
      const canvasHost = M.el('div', { class: 'canvas-host' });
      const textHost = M.el('div', { class: 'textLayer' });
      const wrap = M.el('div', { class: 'page', 'data-page': num }, canvasHost, textHost,
        M.el('div', { class: 'page-loading' }, `Trang ${num}`));
      frag.appendChild(wrap);
      S.views.push({ num, wrap, canvasHost, textHost, w1: sz.w, h1: sz.h, rendered: false, task: null });

      const tWrap = M.el('button', { class: 'thumb', 'data-page': num, title: `Trang ${num}` },
        M.el('div', { class: 'thumb-img' }), M.el('span', { class: 'thumb-num' }, num));
      tWrap.addEventListener('click', () => goTo(num));
      tfrag.appendChild(tWrap);
      S.thumbViews.push({ num, el: tWrap, rendered: false });
    });
    ui.pages.appendChild(frag);
    ui.thumbs.appendChild(tfrag);

    ui.total.textContent = `/ ${pdf.numPages}`;
    ui.page.max = pdf.numPages;

    pageObserver = new IntersectionObserver(onPagesVisible, { root: ui.pages, rootMargin: '150% 0px' });
    thumbObserver = new IntersectionObserver(onThumbsVisible, { root: ui.thumbs, rootMargin: '100% 0px' });
    S.thumbViews.forEach((t) => thumbObserver.observe(t.el));

    // Mỗi lần mở tệp: mặc định hiển thị vừa trang
    applyZoom('page-fit', false);
    ui.pages.scrollTop = 0;
    updateCurrent(1);
  }

  function pageSize(v) {
    const rot = S.rotation % 180 !== 0;
    const w = (rot ? v.h1 : v.w1) * S.scale;
    const h = (rot ? v.w1 : v.h1) * S.scale;
    return { w, h };
  }

  function layout() {
    for (const v of S.views) {
      const { w, h } = pageSize(v);
      v.wrap.style.width = Math.floor(w) + 'px';
      v.wrap.style.height = Math.floor(h) + 'px';
      v.wrap.style.setProperty('--scale-factor', S.scale);
      if (v.task) { v.task.cancel(); v.task = null; }
      v.rendered = false;
      v.wrap.classList.remove('done');
      pageObserver.unobserve(v.wrap);
      pageObserver.observe(v.wrap);
    }
  }

  function onPagesVisible(entries) {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const v = S.views[+e.target.dataset.page - 1];
      if (v && !v.rendered) renderPage(v);
    }
  }

  function onThumbsVisible(entries) {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const t = S.thumbViews[+e.target.dataset.page - 1];
      if (!t || t.rendered) continue;
      t.rendered = true;
      const pdf = S.pdf;
      thumbQueue(async () => {
        if (pdf !== S.pdf) return;
        try {
          const c = await M.renderThumb(pdf, t.num, 110);
          if (pdf === S.pdf) t.el.querySelector('.thumb-img').replaceChildren(c);
        } catch (_) { t.rendered = false; }
      });
    }
  }

  function renderPage(v) {
    v.rendered = true;
    const pdf = S.pdf;
    const scale = S.scale;
    const rotation = S.rotation;
    return renderQueue(async () => {
      if (pdf !== S.pdf || scale !== S.scale || rotation !== S.rotation) return;
      const page = await pdf.getPage(v.num);
      const viewport = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
      const dpr = window.devicePixelRatio || 1;
      // Giới hạn kích thước canvas để tránh tràn bộ nhớ khi phóng to mạnh.
      const maxPixels = 16e6;
      let outScale = dpr;
      if (viewport.width * viewport.height * dpr * dpr > maxPixels) {
        outScale = Math.sqrt(maxPixels / (viewport.width * viewport.height));
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * outScale);
      canvas.height = Math.floor(viewport.height * outScale);
      canvas.style.width = Math.floor(viewport.width) + 'px';
      canvas.style.height = Math.floor(viewport.height) + 'px';
      const ctx = canvas.getContext('2d');
      const task = page.render({
        canvasContext: ctx, viewport,
        transform: outScale !== 1 ? [outScale, 0, 0, outScale, 0, 0] : null,
      });
      v.task = task;
      try {
        await task.promise;
      } catch (e) {
        if (e && e.name === 'RenderingCancelledException') return;
        console.error(e);
        return;
      } finally {
        if (v.task === task) v.task = null;
      }
      if (pdf !== S.pdf || scale !== S.scale || rotation !== S.rotation) return;
      v.canvasHost.replaceChildren(canvas);
      v.wrap.classList.add('done');

      // Lớp chữ để bôi đen/sao chép & tìm kiếm.
      const textHost = M.el('div', { class: 'textLayer' });
      v.textHost.replaceWith(textHost);
      v.textHost = textHost;
      try {
        const textContent = await page.getTextContent();
        if (pdf !== S.pdf || scale !== S.scale || rotation !== S.rotation) return;
        await M.pdfjsLib.renderTextLayer({ textContentSource: textContent, container: textHost, viewport, textDivs: [] }).promise;
        highlightSearch(v);
      } catch (_) { /* không có lớp chữ cũng được */ }
    });
  }

  // ---------- Thu phóng / xoay ----------
  function computeScale(mode) {
    const first = S.views[Math.max(0, S.current - 1)] || S.views[0];
    if (!first) return 1;
    const rot = S.rotation % 180 !== 0;
    const pw = rot ? first.h1 : first.w1;
    const ph = rot ? first.w1 : first.h1;
    const availW = ui.pages.clientWidth - 40;
    const availH = ui.pages.clientHeight - 24;
    const fitW = availW / pw;
    const fitP = Math.min(fitW, availH / ph);
    if (mode === 'page-width') return fitW;
    if (mode === 'page-fit') return fitP;
    if (mode === 'auto') return pw > ph ? Math.min(fitW, fitP * 1.5) : Math.min(fitW, 1.25);
    return +mode || 1;
  }

  function applyZoom(mode, keepPosition = true) {
    if (!S.pdf) return;
    const cur = S.current;
    let frac = 0;
    if (keepPosition) {
      const v = S.views[cur - 1];
      if (v) frac = (ui.pages.scrollTop - v.wrap.offsetTop) / v.wrap.offsetHeight;
    }
    const numeric = !['auto', 'page-width', 'page-fit'].includes(mode);
    S.zoomMode = numeric ? 'custom' : mode;
    S.scale = Math.max(0.1, Math.min(6, computeScale(mode)));
    syncZoomSelect();
    layout();
    if (keepPosition) {
      const v = S.views[cur - 1];
      if (v) ui.pages.scrollTop = v.wrap.offsetTop + frac * v.wrap.offsetHeight;
    }
  }

  function syncZoomSelect() {
    const opt = [...ui.zoom.options].find((o) => o.value === S.zoomMode ||
      (S.zoomMode === 'custom' && Math.abs(+o.value - S.scale) < 0.001));
    if (opt) {
      ui.zoom.value = opt.value;
    } else {
      const custom = ui.zoom.querySelector('option[value="custom"]');
      custom.textContent = Math.round(S.scale * 100) + '%';
      ui.zoom.value = 'custom';
    }
  }

  const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
  function zoomStep(dir) {
    const s = S.scale;
    const next = dir > 0 ? STEPS.find((x) => x > s + 0.001) : [...STEPS].reverse().find((x) => x < s - 0.001);
    if (next) applyZoom(String(next));
  }

  function rotateView() {
    if (!S.pdf) return;
    S.rotation = (S.rotation + 90) % 360;
    applyZoom(S.zoomMode === 'custom' ? String(S.scale) : S.zoomMode);
  }

  // ---------- Điều hướng ----------
  function goTo(num) {
    if (!S.pdf) return;
    num = Math.max(1, Math.min(S.pdf.numPages, num | 0));
    const v = S.views[num - 1];
    ui.pages.scrollTop = v.wrap.offsetTop - 12;
    updateCurrent(num);
  }

  function updateCurrent(num) {
    S.current = num;
    ui.page.value = num;
    const prev = ui.thumbs.querySelector('.thumb.active');
    if (prev) prev.classList.remove('active');
    const t = S.thumbViews[num - 1];
    if (t) {
      t.el.classList.add('active');
      const r = t.el.getBoundingClientRect();
      const pr = ui.thumbs.getBoundingClientRect();
      if (r.top < pr.top || r.bottom > pr.bottom) t.el.scrollIntoView({ block: 'nearest' });
    }
  }

  let scrollRaf = 0;
  function onScroll() {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      if (!S.views.length) return;
      const mid = ui.pages.scrollTop + ui.pages.clientHeight * 0.35;
      // tìm nhị phân trang chứa điểm mid
      let lo = 0, hi = S.views.length - 1;
      while (lo < hi) {
        const m = (lo + hi + 1) >> 1;
        if (S.views[m].wrap.offsetTop <= mid) lo = m; else hi = m - 1;
      }
      updateCurrent(lo + 1);
    });
  }

  // ---------- Tìm kiếm ----------
  const norm = (s) => s.normalize('NFC').toLowerCase();

  async function runSearch(backward) {
    const q = norm(ui.search.value.trim());
    if (!S.pdf || !q) { ui.searchInfo.textContent = ''; clearHighlights(); return; }
    const sr = S.search;
    if (q !== sr.query) {
      sr.query = q;
      sr.pages = [];
      sr.index = -1;
      ui.searchInfo.textContent = 'Đang tìm…';
      if (!sr.texts) {
        sr.texts = [];
        for (let i = 1; i <= S.pdf.numPages; i++) {
          const page = await S.pdf.getPage(i);
          const tc = await page.getTextContent();
          sr.texts.push(norm(tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join('')));
        }
      }
      if (q !== sr.query) return;
      let total = 0;
      sr.texts.forEach((t, i) => {
        let c = 0, pos = t.indexOf(q);
        while (pos !== -1) { c++; pos = t.indexOf(q, pos + q.length); }
        if (c) { sr.pages.push(i + 1); total += c; }
      });
      sr.total = total;
      S.views.forEach(highlightSearch);
      if (!sr.pages.length) { ui.searchInfo.textContent = 'Không tìm thấy'; return; }
      // bắt đầu từ trang hiện tại
      const start = sr.pages.findIndex((p) => p >= S.current);
      sr.index = start === -1 ? 0 : start;
    } else if (sr.pages.length) {
      sr.index = (sr.index + (backward ? -1 : 1) + sr.pages.length) % sr.pages.length;
    }
    if (!sr.pages.length) return;
    goTo(sr.pages[sr.index]);
    ui.searchInfo.textContent = `${sr.total} kết quả · trang ${sr.index + 1}/${sr.pages.length}`;
  }

  function clearHighlights() {
    S.search.query = '';
    ui.pages.querySelectorAll('.textLayer .hit').forEach((n) => n.classList.remove('hit'));
  }

  function highlightSearch(v) {
    const q = S.search.query;
    v.textHost.querySelectorAll('.hit').forEach((n) => n.classList.remove('hit'));
    if (!q) return;
    v.textHost.querySelectorAll('span').forEach((span) => {
      const t = norm(span.textContent);
      if (t && (t.includes(q) || (q.length > 3 && q.includes(t.trim()) && t.trim().length > 2))) span.classList.add('hit');
    });
  }

  // ---------- In / tải / toàn màn hình ----------
  function printDoc() {
    if (!S.bytes) return;
    const url = URL.createObjectURL(new Blob([S.bytes], { type: 'application/pdf' }));
    const frame = M.el('iframe', { class: 'print-frame', src: url });
    frame.onload = () => {
      try {
        frame.contentWindow.focus();
        frame.contentWindow.print();
      } catch (_) {
        window.open(url, '_blank');
      }
      setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60000);
    };
    document.body.appendChild(frame);
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else ui.panel.requestFullscreen && ui.panel.requestFullscreen().catch(() => {});
  }

  function setStatus(t) { ui.status.textContent = t; }

  // ---------- Sự kiện ----------
  $('vOpen').addEventListener('click', () => ui.file.click());
  $('vOpen2').addEventListener('click', () => ui.file.click());
  ui.file.addEventListener('change', () => { openFile(ui.file.files[0]); ui.file.value = ''; });
  $('vThumbs').addEventListener('click', () => {
    ui.panel.classList.toggle('no-thumbs');
    if (S.pdf && S.zoomMode !== 'custom') setTimeout(() => applyZoom(S.zoomMode), 0);
  });
  $('vPrev').addEventListener('click', () => goTo(S.current - 1));
  $('vNext').addEventListener('click', () => goTo(S.current + 1));
  ui.page.addEventListener('change', () => goTo(+ui.page.value));
  ui.zoom.addEventListener('change', () => { if (ui.zoom.value !== 'custom') applyZoom(ui.zoom.value); });
  $('vZoomIn').addEventListener('click', () => zoomStep(1));
  $('vZoomOut').addEventListener('click', () => zoomStep(-1));
  $('vRotate').addEventListener('click', rotateView);
  $('vPrint').addEventListener('click', printDoc);
  $('vAnnot').addEventListener('click', () => {
    M.app.show('annotate');
    if (S.bytes) M.annotate.openBytes(S.bytes, S.name);
  });
  $('vDownload').addEventListener('click', () => S.bytes && M.downloadBytes(S.bytes, S.name));
  $('vFull').addEventListener('click', toggleFullscreen);
  ui.pages.addEventListener('scroll', onScroll, { passive: true });
  ui.search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runSearch(e.shiftKey); }
    if (e.key === 'Escape') { ui.search.value = ''; ui.searchInfo.textContent = ''; clearHighlights(); }
  });
  ui.search.addEventListener('input', () => { if (!ui.search.value) { ui.searchInfo.textContent = ''; clearHighlights(); } });

  ui.pages.addEventListener('wheel', (e) => {
    if (!e.ctrlKey || !S.pdf) return;
    e.preventDefault();
    zoomStep(e.deltaY < 0 ? 1 : -1);
  }, { passive: false });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (S.pdf && S.zoomMode !== 'custom') applyZoom(S.zoomMode); }, 150);
  });

  // Kéo & thả tệp vào trình đọc
  ['dragenter', 'dragover'].forEach((t) => ui.panel.addEventListener(t, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    ui.panel.classList.add('dragging');
  }));
  ['dragleave', 'drop'].forEach((t) => ui.panel.addEventListener(t, (e) => {
    if (t === 'dragleave' && ui.panel.contains(e.relatedTarget)) return;
    ui.panel.classList.remove('dragging');
  }));
  ui.panel.addEventListener('drop', (e) => {
    e.preventDefault();
    const f = [...e.dataTransfer.files].find((x) => /\.pdf$/i.test(x.name) || x.type === 'application/pdf');
    if (f) openFile(f); else M.toast('Hãy thả một tệp PDF', 'error');
  });

  // Phím tắt (chỉ khi đang ở trình đọc)
  document.addEventListener('keydown', (e) => {
    if (!ui.panel.classList.contains('active')) return;
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') { e.preventDefault(); ui.file.click(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); ui.search.focus(); ui.search.select(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p' && S.pdf) { e.preventDefault(); printDoc(); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey || !S.pdf) return;
    switch (e.key) {
      case 'PageDown': case 'ArrowRight': case 'n': case 'j':
        if (e.key === 'PageDown' || ui.pages.scrollWidth <= ui.pages.clientWidth || e.key.length === 1) { e.preventDefault(); goTo(S.current + 1); }
        break;
      case 'PageUp': case 'ArrowLeft': case 'p': case 'k':
        if (e.key === 'PageUp' || ui.pages.scrollWidth <= ui.pages.clientWidth || e.key.length === 1) { e.preventDefault(); goTo(S.current - 1); }
        break;
      case 'Home': e.preventDefault(); goTo(1); break;
      case 'End': e.preventDefault(); goTo(S.pdf.numPages); break;
      case '+': case '=': e.preventDefault(); zoomStep(1); break;
      case '-': e.preventDefault(); zoomStep(-1); break;
      case '0': e.preventDefault(); applyZoom('page-fit'); break;
      case 'r': case 'R': rotateView(); break;
      case 'f': case 'F': toggleFullscreen(); break;
      default: break;
    }
  });

  document.addEventListener('fullscreenchange', () => {
    setTimeout(() => { if (S.pdf && S.zoomMode !== 'custom') applyZoom(S.zoomMode); }, 100);
  });

  M.viewer = {
    openFile, openBytes,
    get current() { return S.bytes ? { bytes: S.bytes, name: S.name } : null; },
    refit() { if (S.pdf && S.zoomMode !== 'custom') applyZoom(S.zoomMode); },
  };
})();
