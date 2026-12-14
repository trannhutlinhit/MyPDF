/* MyPDF – chú thích, vẽ và chèn ảnh vào PDF.
 * Các đối tượng được lưu theo toạ độ "nhìn thấy" của trang (pt, gốc trên-trái),
 * khi lưu sẽ được vẽ thẳng vào nội dung trang bằng pdf-lib (làm phẳng). */
(function () {
  'use strict';
  const M = window.MyPDF;
  const { el } = M;
  const { rgb, degrees, BlendMode, LineCapStyle } = M.PDFLib;
  const SVGNS = 'http://www.w3.org/2000/svg';
  const FONT = 'Arial, "Helvetica Neue", Helvetica, sans-serif';
  const LH = 1.25; // khoảng cách dòng của chữ

  const TOOLS = [
    { id: 'select', icon: '↖', name: 'Chọn / di chuyển (V)', key: 'v' },
    { id: 'pen', icon: '✏️', name: 'Bút vẽ tự do (P)', key: 'p' },
    { id: 'hl', icon: '🖍️', name: 'Bút dạ quang (H)', key: 'h' },
    { id: 'mark', icon: '▬', name: 'Tô sáng vùng (M)', key: 'm' },
    { id: 'rect', icon: '▭', name: 'Hình chữ nhật (R)', key: 'r' },
    { id: 'ellipse', icon: '◯', name: 'Hình elip (O)', key: 'o' },
    { id: 'line', icon: '╱', name: 'Đường thẳng (L)', key: 'l' },
    { id: 'arrow', icon: '➜', name: 'Mũi tên (A)', key: 'a' },
    { id: 'text', icon: 'T', name: 'Chèn chữ (T)', key: 't' },
    { id: 'eraser', icon: '⌫', name: 'Tẩy – bấm vào đối tượng để xoá (E)', key: 'e' },
  ];
  const COLORS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1e88e5', '#8e24aa', '#000000', '#ffffff'];

  const A = {
    bytes: null, name: '', pdf: null, token: 0,
    pages: [], scale: 1, tool: 'pen', color: '#e53935', width: 3, fontSize: 16,
    images: new Map(), // id → {src, bytes, jpeg, w, h}
    undo: [], redo: [], sel: null, dirty: false,
  };
  let oid = 0;
  const renderQueue = M.limiter(2);

  // =====================================================================
  // Giao diện
  // =====================================================================
  const fileInput = el('input', { type: 'file', accept: 'application/pdf,.pdf', hidden: true });
  const imgInput = el('input', { type: 'file', accept: 'image/*', hidden: true });
  const toolBtns = TOOLS.map((t) => el('button', {
    class: 'icon-btn tool-btn', type: 'button', title: t.name, 'data-tool': t.id,
    onclick: () => setTool(t.id),
  }, t.icon));
  const colorInput = el('input', { type: 'color', value: A.color, title: 'Màu tuỳ chọn', class: 'color-input' });
  const swatches = COLORS.map((c) => el('button', {
    class: 'swatch', type: 'button', title: c, style: { background: c }, 'data-color': c, onclick: () => setColor(c),
  }));
  const widthSel = el('select', { title: 'Độ dày nét' },
    [1, 2, 3, 5, 8, 12, 20].map((w) => el('option', { value: w, selected: w === A.width }, `${w} pt`)));
  const fontSel = el('select', { title: 'Cỡ chữ' },
    [10, 12, 14, 16, 20, 24, 32, 40, 56, 72].map((s) => el('option', { value: s, selected: s === A.fontSize }, `Chữ ${s}`)));
  const undoBtn = el('button', { class: 'icon-btn', type: 'button', title: 'Hoàn tác (Ctrl+Z)', onclick: undo }, '↶');
  const redoBtn = el('button', { class: 'icon-btn', type: 'button', title: 'Làm lại (Ctrl+Y)', onclick: redo }, '↷');
  const delBtn = el('button', { class: 'icon-btn', type: 'button', title: 'Xoá đối tượng đang chọn (Delete)', onclick: deleteSelected }, '🗑');
  const saveBtn = el('button', { class: 'btn primary', type: 'button', onclick: save }, '💾 Lưu PDF');
  const pagesEl = el('div', { class: 'pages annot-pages', tabindex: 0 });
  const status = el('div', { class: 'viewer-status muted small' });
  const empty = el('div', { class: 'empty-state' },
    el('div', { class: 'drop-hint' },
      el('div', { class: 'big-icon' }, '✏️'),
      el('h2', {}, 'Chú thích, vẽ & chèn ảnh vào PDF'),
      el('p', {}, 'Kéo & thả tệp PDF vào đây hoặc ',
        el('button', { class: 'link-btn', type: 'button', onclick: () => fileInput.click() }, 'chọn tệp')),
      el('div', { class: 'suggest-host' }),
      el('p', { class: 'muted small' }, 'Bút vẽ, bút dạ quang, tô sáng, hình khối, mũi tên, chữ (có dấu tiếng Việt), chèn ảnh/chữ ký.')));
  pagesEl.appendChild(empty);

  const panel = el('section', { class: 'panel viewer-panel annot-panel', id: 'panel-annotate', 'data-panel': 'annotate' },
    el('div', { class: 'viewer-toolbar annot-toolbar' },
      el('button', { class: 'btn', type: 'button', title: 'Mở tệp PDF', onclick: () => fileInput.click() }, '📂 Mở'),
      el('span', { class: 'sep' }),
      toolBtns,
      el('button', { class: 'icon-btn', type: 'button', title: 'Chèn ảnh / chữ ký (hoặc dán Ctrl+V)', onclick: () => imgInput.click() }, '🖼️'),
      el('span', { class: 'sep' }),
      el('div', { class: 'swatches' }, swatches, colorInput),
      widthSel, fontSel,
      el('span', { class: 'sep' }),
      undoBtn, redoBtn, delBtn,
      el('span', { class: 'sep' }),
      el('button', { class: 'icon-btn', type: 'button', title: 'Thu nhỏ', onclick: () => zoom(1 / 1.2) }, '−'),
      el('button', { class: 'icon-btn', type: 'button', title: 'Phóng to', onclick: () => zoom(1.2) }, '+'),
      el('div', { class: 'spacer' }),
      saveBtn),
    el('div', { class: 'viewer-body' }, pagesEl),
    status, fileInput, imgInput);

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files[0];
    fileInput.value = '';
    if (f) openBytes(await M.readFile(f), f.name);
  });
  imgInput.addEventListener('change', async () => {
    const f = imgInput.files[0];
    imgInput.value = '';
    if (f) insertImageFile(f);
  });
  widthSel.addEventListener('change', () => {
    A.width = +widthSel.value;
    applyToSelection((o) => { if ('width' in o) o.width = A.width; });
  });
  fontSel.addEventListener('change', () => {
    A.fontSize = +fontSel.value;
    applyToSelection((o) => { if (o.type === 'text') { o.size = A.fontSize; measureText(o); } });
  });
  colorInput.addEventListener('input', () => setColor(colorInput.value));

  // Kéo & thả
  ['dragenter', 'dragover'].forEach((t) => panel.addEventListener(t, (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault();
    panel.classList.add('dragging');
  }));
  ['dragleave', 'drop'].forEach((t) => panel.addEventListener(t, (e) => {
    if (t === 'dragleave' && panel.contains(e.relatedTarget)) return;
    panel.classList.remove('dragging');
  }));
  panel.addEventListener('drop', async (e) => {
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    const pdf = files.find((x) => /\.pdf$/i.test(x.name) || x.type === 'application/pdf');
    const img = files.find((x) => /^image\//.test(x.type));
    if (pdf) openBytes(await M.readFile(pdf), pdf.name);
    else if (img && A.pdf) insertImageFile(img, e);
    else M.toast('Hãy thả một tệp PDF (hoặc ảnh khi đã mở PDF)', 'warn');
  });

  // =====================================================================
  // Mở tài liệu & dựng trang
  // =====================================================================
  async function openBytes(bytes, name) {
    if (A.dirty && !confirm('Các chú thích chưa lưu sẽ bị mất. Tiếp tục?')) return;
    const token = ++A.token;
    status.textContent = 'Đang mở…';
    let pdf;
    try { pdf = await M.openPdfJsInteractive(bytes, name); } catch (e) { M.toast(e.message, 'error'); status.textContent = ''; return; }
    if (token !== A.token) { pdf.destroy(); return; }
    if (A.pdf) A.pdf.destroy();
    Object.assign(A, { bytes, name, pdf, pages: [], undo: [], redo: [], sel: null, dirty: false });
    A.images.clear();
    pagesEl.querySelectorAll('.page').forEach((n) => n.remove());
    panel.classList.add('has-doc');
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      if (token !== A.token) return;
      const vp = page.getViewport({ scale: 1 });
      const canvasHost = el('div', { class: 'canvas-host' });
      const svg = document.createElementNS(SVGNS, 'svg');
      svg.setAttribute('class', 'annot-layer');
      svg.setAttribute('viewBox', `0 0 ${vp.width} ${vp.height}`);
      svg.setAttribute('preserveAspectRatio', 'none');
      const wrap = el('div', { class: 'page', 'data-page': i }, canvasHost, svg, el('div', { class: 'page-loading' }, `Trang ${i}`));
      const p = { num: i, W: vp.width, H: vp.height, wrap, canvasHost, svg, objs: [], rendered: false };
      bindPointer(p);
      A.pages.push(p);
      pagesEl.appendChild(wrap);
    }
    fitWidth();
    pagesEl.scrollTop = 0;
    updateButtons();
    status.textContent = `${name} · ${pdf.numPages} trang — chọn công cụ trên thanh phía trên để bắt đầu.`;
  }

  const observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const p = A.pages[+e.target.dataset.page - 1];
      if (p && !p.rendered) renderPage(p);
    }
  }, { root: pagesEl, rootMargin: '150% 0px' });

  function layout() {
    for (const p of A.pages) {
      p.wrap.style.width = Math.floor(p.W * A.scale) + 'px';
      p.wrap.style.height = Math.floor(p.H * A.scale) + 'px';
      p.rendered = false;
      observer.unobserve(p.wrap);
      observer.observe(p.wrap);
    }
  }

  function fitWidth() {
    if (!A.pages.length) return;
    const avail = (pagesEl.clientWidth || 900) - 48;
    const maxW = Math.max(...A.pages.map((p) => p.W));
    A.scale = Math.max(0.3, Math.min(1.6, avail / maxW));
    layout();
  }

  function zoom(f) {
    if (!A.pages.length) return;
    const ratio = pagesEl.scrollTop / Math.max(1, pagesEl.scrollHeight);
    A.scale = Math.max(0.25, Math.min(5, A.scale * f));
    layout();
    pagesEl.scrollTop = ratio * pagesEl.scrollHeight;
  }

  function renderPage(p) {
    p.rendered = true;
    const { pdf, scale } = A;
    renderQueue(async () => {
      if (pdf !== A.pdf || scale !== A.scale) return;
      const page = await pdf.getPage(p.num);
      const viewport = page.getViewport({ scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const c = document.createElement('canvas');
      c.width = Math.floor(viewport.width * dpr);
      c.height = Math.floor(viewport.height * dpr);
      c.style.width = Math.floor(viewport.width) + 'px';
      c.style.height = Math.floor(viewport.height) + 'px';
      try {
        await page.render({ canvasContext: c.getContext('2d'), viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null }).promise;
      } catch (_) { p.rendered = false; return; }
      if (pdf !== A.pdf || scale !== A.scale) return;
      p.canvasHost.replaceChildren(c);
      p.wrap.classList.add('done');
    });
  }

  // =====================================================================
  // Công cụ, màu sắc
  // =====================================================================
  function setTool(id) {
    A.tool = id;
    toolBtns.forEach((b) => b.classList.toggle('active', b.dataset.tool === id));
    panel.dataset.tool = id;
    if (id !== 'select') select(null);
  }

  function setColor(c) {
    A.color = c;
    colorInput.value = c;
    swatches.forEach((s) => s.classList.toggle('active', s.dataset.color === c));
    applyToSelection((o) => { if ('color' in o) o.color = c; });
  }

  function applyToSelection(fn) {
    if (!A.sel) return;
    const p = A.pages[A.sel.page];
    const o = p.objs.find((x) => x.id === A.sel.id);
    if (!o) return;
    snapshot();
    fn(o);
    drawPage(p);
  }

  // =====================================================================
  // Hoàn tác / làm lại
  // =====================================================================
  function state() { return JSON.stringify(A.pages.map((p) => p.objs)); }
  function restore(s) {
    const arr = JSON.parse(s);
    A.pages.forEach((p, i) => { p.objs = arr[i]; drawPage(p); });
  }
  function snapshot() {
    A.undo.push(state());
    if (A.undo.length > 100) A.undo.shift();
    A.redo = [];
    A.dirty = true;
    updateButtons();
  }
  function undo() {
    if (!A.undo.length) return;
    A.redo.push(state());
    A.sel = null;
    restore(A.undo.pop());
    updateButtons();
  }
  function redo() {
    if (!A.redo.length) return;
    A.undo.push(state());
    A.sel = null;
    restore(A.redo.pop());
    updateButtons();
  }
  function updateButtons() {
    undoBtn.disabled = !A.undo.length;
    redoBtn.disabled = !A.redo.length;
    delBtn.disabled = !A.sel;
    const n = A.pages.reduce((s, p) => s + p.objs.length, 0);
    saveBtn.disabled = !A.pdf;
    saveBtn.textContent = n ? `💾 Lưu PDF (${n})` : '💾 Lưu PDF';
  }

  // =====================================================================
  // Hình học
  // =====================================================================
  function bbox(o) {
    if (o.points) {
      const xs = o.points.map((q) => q[0]), ys = o.points.map((q) => q[1]);
      const pad = (o.width || 0) / 2;
      return { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + pad * 2, h: Math.max(...ys) - Math.min(...ys) + pad * 2 };
    }
    return { x: Math.min(o.x, o.x + o.w), y: Math.min(o.y, o.y + o.h), w: Math.abs(o.w), h: Math.abs(o.h) };
  }

  function normalizeBox(o) {
    if (o.w < 0) { o.x += o.w; o.w = -o.w; }
    if (o.h < 0) { o.y += o.h; o.h = -o.h; }
  }

  function moveObj(o, dx, dy) {
    if (o.points) o.points = o.points.map(([x, y]) => [x + dx, y + dy]);
    else { o.x += dx; o.y += dy; }
  }

  function distToSeg(px, py, [x1, y1], [x2, y2]) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }

  function hit(o, x, y, tol) {
    if (o.points) {
      const t = tol + (o.width || 1) / 2;
      if (o.points.length === 1) return Math.hypot(x - o.points[0][0], y - o.points[0][1]) <= t;
      for (let i = 1; i < o.points.length; i++) if (distToSeg(x, y, o.points[i - 1], o.points[i]) <= t) return true;
      return false;
    }
    const b = bbox(o);
    if (o.type === 'rect' || o.type === 'ellipse') {
      // khung rỗng: chỉ bắt khi bấm gần viền
      const inside = x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
      if (!inside) return false;
      if (o.type === 'rect') {
        const inner = x > b.x + tol && x < b.x + b.w - tol && y > b.y + tol && y < b.y + b.h - tol;
        return !inner;
      }
      const rx = b.w / 2, ry = b.h / 2, cx = b.x + rx, cy = b.y + ry;
      const d = Math.hypot((x - cx) / Math.max(rx, 1), (y - cy) / Math.max(ry, 1));
      return Math.abs(d - 1) * Math.min(rx, ry) <= tol + o.width;
    }
    return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
  }

  // =====================================================================
  // Vẽ lớp SVG
  // =====================================================================
  function svgEl(tag, attrs) {
    const e = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
    return e;
  }

  function arrowHead(o) {
    const [[x1, y1], [x2, y2]] = o.points;
    const ang = Math.atan2(y2 - y1, x2 - x1);
    const len = Math.max(8, o.width * 4);
    const a1 = ang + Math.PI * 0.85, a2 = ang - Math.PI * 0.85;
    return [[x2 + len * Math.cos(a1), y2 + len * Math.sin(a1)], [x2, y2], [x2 + len * Math.cos(a2), y2 + len * Math.sin(a2)]];
  }

  function pathD(pts) {
    if (pts.length === 1) return `M${pts[0][0]} ${pts[0][1]} l0.01 0`;
    return 'M' + pts.map((q) => `${q[0].toFixed(2)} ${q[1].toFixed(2)}`).join(' L');
  }

  function objNode(o) {
    switch (o.type) {
      case 'pen':
      case 'hl':
      case 'line':
        return svgEl('path', {
          d: pathD(o.points), fill: 'none', stroke: o.color, 'stroke-width': o.width,
          'stroke-linecap': o.type === 'hl' ? 'butt' : 'round', 'stroke-linejoin': 'round',
          opacity: o.type === 'hl' ? 0.4 : null, class: o.type === 'hl' ? 'multiply' : null,
        });
      case 'arrow': {
        const g = svgEl('g', { stroke: o.color, 'stroke-width': o.width, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
        g.append(svgEl('path', { d: pathD(o.points) }), svgEl('path', { d: pathD(arrowHead(o)) }));
        return g;
      }
      case 'mark':
        return svgEl('rect', { x: o.x, y: o.y, width: Math.abs(o.w), height: Math.abs(o.h), fill: o.color, opacity: 0.35, class: 'multiply' });
      case 'rect': {
        const b = bbox(o);
        return svgEl('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: 'none', stroke: o.color, 'stroke-width': o.width });
      }
      case 'ellipse': {
        const b = bbox(o);
        return svgEl('ellipse', { cx: b.x + b.w / 2, cy: b.y + b.h / 2, rx: b.w / 2, ry: b.h / 2, fill: 'none', stroke: o.color, 'stroke-width': o.width });
      }
      case 'text': {
        const t = svgEl('text', { x: o.x, y: o.y, fill: o.color, 'font-size': o.size, 'font-family': FONT, 'xml:space': 'preserve' });
        o.text.split('\n').forEach((line, i) => {
          const ts = svgEl('tspan', { x: o.x, y: o.y + o.size * 0.9 + i * o.size * LH });
          ts.textContent = line || ' ';
          t.appendChild(ts);
        });
        return t;
      }
      case 'image': {
        const img = A.images.get(o.img);
        return svgEl('image', { x: o.x, y: o.y, width: o.w, height: o.h, href: img ? img.src : '', preserveAspectRatio: 'none' });
      }
      default: return null;
    }
  }

  function drawPage(p) {
    const nodes = p.objs.map(objNode).filter(Boolean);
    if (p.draft) { const d = objNode(p.draft); if (d) nodes.push(d); }
    if (A.sel && A.pages[A.sel.page] === p) {
      const o = p.objs.find((x) => x.id === A.sel.id);
      if (o) {
        const b = bbox(o);
        const k = 1 / A.scale;
        nodes.push(svgEl('rect', { x: b.x - 3 * k, y: b.y - 3 * k, width: b.w + 6 * k, height: b.h + 6 * k, class: 'sel-box', 'stroke-width': k }));
        if (resizable(o)) nodes.push(svgEl('rect', { x: b.x + b.w - 2 * k, y: b.y + b.h - 2 * k, width: 10 * k, height: 10 * k, class: 'sel-handle', 'stroke-width': k }));
      }
    }
    p.svg.replaceChildren(...nodes);
    updateButtons();
  }

  const resizable = (o) => o.type !== 'pen' && o.type !== 'hl' && o.type !== 'line' && o.type !== 'arrow';

  function select(sel) {
    const prev = A.sel;
    A.sel = sel;
    if (prev && A.pages[prev.page]) drawPage(A.pages[prev.page]);
    if (sel) drawPage(A.pages[sel.page]);
    updateButtons();
  }

  // =====================================================================
  // Chuột / bút cảm ứng
  // =====================================================================
  function toPage(p, e) {
    const r = p.svg.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * p.W, (e.clientY - r.top) / r.height * p.H];
  }

  function bindPointer(p) {
    let drag = null;
    p.svg.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || editing) return;
      const [x, y] = toPage(p, e);
      const tol = 6 / A.scale;
      const pi = A.pages.indexOf(p);
      const tool = A.tool;
      if (tool === 'text') return; // xử lý ở sự kiện click để ô nhập nhận focus ngay
      if (tool === 'eraser') {
        const o = [...p.objs].reverse().find((q) => hit(q, x, y, tol));
        if (o) { snapshot(); p.objs.splice(p.objs.indexOf(o), 1); drawPage(p); }
        drag = { mode: 'erase' };
      } else if (tool === 'select') {
        const cur = A.sel && A.sel.page === pi ? p.objs.find((q) => q.id === A.sel.id) : null;
        if (cur && resizable(cur)) {
          const b = bbox(cur);
          if (Math.abs(x - (b.x + b.w + 3 / A.scale)) < 10 / A.scale && Math.abs(y - (b.y + b.h + 3 / A.scale)) < 10 / A.scale) {
            snapshot();
            drag = { mode: 'resize', o: cur, b, ratio: b.w / Math.max(b.h, 0.01), size0: cur.size };
          }
        }
        if (!drag) {
          const o = [...p.objs].reverse().find((q) => hit(q, x, y, tol));
          if (o) {
            select({ page: pi, id: o.id });
            drag = { mode: 'move', o, x, y, moved: false, snap: state() };
          } else {
            select(null);
          }
        }
      } else {
        const base = { id: ++oid, type: tool, color: A.color, width: A.width };
        if (tool === 'pen' || tool === 'hl') p.draft = { ...base, width: tool === 'hl' ? Math.max(A.width * 4, 12) : A.width, points: [[x, y]] };
        else if (tool === 'line' || tool === 'arrow') p.draft = { ...base, points: [[x, y], [x, y]] };
        else p.draft = { ...base, x, y, w: 0, h: 0 };
        if (tool === 'mark') delete p.draft.width;
        drag = { mode: 'draw', x0: x, y0: y };
        drawPage(p);
      }
      if (drag) { p.svg.setPointerCapture(e.pointerId); e.preventDefault(); }
    });

    p.svg.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const [x, y] = toPage(p, e);
      if (drag.mode === 'erase') {
        const o = [...p.objs].reverse().find((q) => hit(q, x, y, 6 / A.scale));
        if (o) { snapshot(); p.objs.splice(p.objs.indexOf(o), 1); drawPage(p); }
      } else if (drag.mode === 'move') {
        if (!drag.moved) { A.undo.push(drag.snap); A.redo = []; A.dirty = true; }
        moveObj(drag.o, x - drag.x, y - drag.y);
        drag.x = x; drag.y = y; drag.moved = true;
        drawPage(p);
      } else if (drag.mode === 'resize') {
        const o = drag.o, b = drag.b;
        let w = Math.max(4, x - b.x), h = Math.max(4, y - b.y);
        if (o.type === 'image' && !e.shiftKey) h = w / drag.ratio;
        if (o.type === 'text') {
          o.size = Math.max(4, drag.size0 * (w / b.w));
          measureText(o);
        } else { o.x = b.x; o.y = b.y; o.w = w; o.h = h; }
        drawPage(p);
      } else if (drag.mode === 'draw') {
        const d = p.draft;
        if (d.type === 'pen' || d.type === 'hl') {
          const last = d.points[d.points.length - 1];
          if (Math.hypot(x - last[0], y - last[1]) * A.scale >= 1.5) d.points.push([x, y]);
          if (d.type === 'hl' && e.shiftKey) d.points = [d.points[0], [x, d.points[0][1]]];
        } else if (d.type === 'line' || d.type === 'arrow') {
          let [ex, ey] = [x, y];
          if (e.shiftKey) { // khoá góc 45°
            const ang = Math.round(Math.atan2(y - drag.y0, x - drag.x0) / (Math.PI / 4)) * (Math.PI / 4);
            const len = Math.hypot(x - drag.x0, y - drag.y0);
            ex = drag.x0 + len * Math.cos(ang); ey = drag.y0 + len * Math.sin(ang);
          }
          d.points[1] = [ex, ey];
        } else {
          d.w = x - drag.x0; d.h = y - drag.y0;
          if (e.shiftKey) { const s = Math.max(Math.abs(d.w), Math.abs(d.h)); d.w = Math.sign(d.w || 1) * s; d.h = Math.sign(d.h || 1) * s; }
        }
        drawPage(p);
      }
    });

    const end = () => {
      if (!drag) return;
      if (drag.mode === 'draw') {
        const d = p.draft;
        p.draft = null;
        let ok = true;
        if (d.points && d.type !== 'pen' && d.type !== 'hl') ok = Math.hypot(d.points[1][0] - d.points[0][0], d.points[1][1] - d.points[0][1]) > 2;
        if (!d.points) { normalizeBox(d); ok = d.w > 2 && d.h > 2; }
        if (ok) { snapshot(); p.objs.push(d); }
        drawPage(p);
      } else if (drag.mode === 'resize') {
        normalizeBox(drag.o);
        drawPage(p);
      }
      drag = null;
    };
    p.svg.addEventListener('pointerup', end);
    p.svg.addEventListener('pointercancel', end);
    p.svg.addEventListener('click', (e) => {
      if (A.tool !== 'text' || editing) return;
      const [x, y] = toPage(p, e);
      startTextEdit(p, null, x, y);
    });
    p.svg.addEventListener('dblclick', (e) => {
      const [x, y] = toPage(p, e);
      const o = [...p.objs].reverse().find((q) => q.type === 'text' && hit(q, x, y, 4 / A.scale));
      if (o) startTextEdit(p, o, o.x, o.y);
    });
  }

  // =====================================================================
  // Chữ
  // =====================================================================
  const measureCtx = document.createElement('canvas').getContext('2d');
  function measureText(o) {
    measureCtx.font = `${o.size}px ${FONT}`;
    const lines = o.text.split('\n');
    o.w = Math.max(...lines.map((l) => measureCtx.measureText(l || ' ').width)) + o.size * 0.1;
    o.h = lines.length * o.size * LH;
  }

  let editing = null;
  function startTextEdit(p, obj, x, y) {
    if (editing) editing.commit();
    const size = obj ? obj.size : A.fontSize;
    const color = obj ? obj.color : A.color;
    const ta = el('textarea', {
      class: 'text-editor', rows: 1, placeholder: 'Nhập chữ…',
      style: {
        left: (x / p.W * 100) + '%', top: (y / p.H * 100) + '%',
        fontSize: size * A.scale + 'px', color, fontFamily: FONT,
      },
    });
    ta.value = obj ? obj.text : '';
    if (obj) { p.objs = p.objs.filter((q) => q !== obj); drawPage(p); }
    const autosize = () => {
      ta.style.height = 'auto';
      ta.style.height = ta.scrollHeight + 'px';
      ta.style.width = 'auto';
      measureCtx.font = `${size * A.scale}px ${FONT}`;
      const w = Math.max(...ta.value.split('\n').map((l) => measureCtx.measureText(l || ' ').width));
      ta.style.width = Math.max(80, w + 24) + 'px';
    };
    ta.addEventListener('input', autosize);
    let done = false;
    const commit = (cancel) => {
      if (done) return;
      done = true;
      editing = null;
      ta.remove();
      const text = ta.value.replace(/\s+$/, '');
      if (cancel && obj) { p.objs.push(obj); drawPage(p); return; }
      if (cancel || !text) {
        if (obj) { snapshotRaw(p, obj, null); }
        drawPage(p);
        return;
      }
      const o = obj ? { ...obj, text } : { id: ++oid, type: 'text', x, y, text, size, color };
      measureText(o);
      snapshotRaw(p, obj, o);
      drawPage(p);
      setTool('select');
      select({ page: A.pages.indexOf(p), id: o.id });
    };
    ta.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') commit(true);
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit(false);
    });
    ta.addEventListener('blur', () => commit(false));
    p.wrap.appendChild(ta);
    editing = { commit: () => commit(false) };
    autosize();
    ta.focus();
  }

  // Ghi lại hoàn tác cho thao tác sửa chữ (đối tượng cũ đã tạm gỡ khỏi trang)
  function snapshotRaw(p, oldObj, newObj) {
    if (oldObj) p.objs.push(oldObj);
    snapshot();
    if (oldObj) p.objs.splice(p.objs.indexOf(oldObj), 1);
    if (newObj) p.objs.push(newObj);
  }

  // =====================================================================
  // Ảnh
  // =====================================================================
  async function insertImageFile(file, dropEvent) {
    if (!A.pdf) { M.toast('Hãy mở một tệp PDF trước', 'warn'); return; }
    if (!/^image\//.test(file.type)) { M.toast('Tệp không phải ảnh', 'error'); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch (_) { URL.revokeObjectURL(url); M.toast('Không đọc được ảnh', 'error'); return; }
    // Chuẩn hoá: PNG giữ nguyên (giữ nền trong suốt), còn lại chuyển sang JPEG.
    let bytes, jpeg;
    if (file.type === 'image/png') {
      bytes = await M.readFile(file);
      jpeg = false;
    } else {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      const keepAlpha = /gif|webp|svg|avif/.test(file.type);
      if (!keepAlpha) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.drawImage(img, 0, 0);
      const blob = await new Promise((r) => c.toBlob(r, keepAlpha ? 'image/png' : 'image/jpeg', 0.92));
      bytes = new Uint8Array(await blob.arrayBuffer());
      jpeg = !keepAlpha;
    }
    const src = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(new Blob([bytes], { type: jpeg ? 'image/jpeg' : 'image/png' })); });
    URL.revokeObjectURL(url);
    const id = 'img' + (++oid);
    A.images.set(id, { src, bytes, jpeg, w: img.naturalWidth, h: img.naturalHeight });

    // Chọn trang & vị trí đặt ảnh
    let p, cx, cy;
    if (dropEvent) {
      p = A.pages.find((q) => { const r = q.wrap.getBoundingClientRect(); return dropEvent.clientY >= r.top && dropEvent.clientY <= r.bottom; });
      if (p) [cx, cy] = toPage(p, dropEvent);
    }
    if (!p) {
      p = visiblePage();
      const r = p.wrap.getBoundingClientRect();
      const pr = pagesEl.getBoundingClientRect();
      const midY = (Math.max(r.top, pr.top) + Math.min(r.bottom, pr.bottom)) / 2;
      cx = p.W / 2;
      cy = (midY - r.top) / r.height * p.H;
    }
    let w = Math.min(img.naturalWidth * 0.75, p.W * 0.4);
    let h = w * img.naturalHeight / img.naturalWidth;
    if (h > p.H * 0.5) { h = p.H * 0.5; w = h * img.naturalWidth / img.naturalHeight; }
    const o = { id: ++oid, type: 'image', img: id, x: Math.max(0, cx - w / 2), y: Math.max(0, cy - h / 2), w, h };
    snapshot();
    p.objs.push(o);
    setTool('select');
    select({ page: A.pages.indexOf(p), id: o.id });
    M.toast('Đã chèn ảnh – kéo để di chuyển, kéo góc dưới-phải để đổi kích thước', 'info', 3500);
  }

  function visiblePage() {
    const mid = pagesEl.scrollTop + pagesEl.clientHeight / 2;
    return A.pages.find((p) => p.wrap.offsetTop + p.wrap.offsetHeight >= mid) || A.pages[A.pages.length - 1];
  }

  function deleteSelected() {
    if (!A.sel) return;
    const p = A.pages[A.sel.page];
    snapshot();
    p.objs = p.objs.filter((o) => o.id !== A.sel.id);
    A.sel = null;
    drawPage(p);
  }

  // =====================================================================
  // Lưu vào PDF
  // =====================================================================
  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }

  async function textToPng(o) {
    const k = 4; // độ nét
    const c = document.createElement('canvas');
    c.width = Math.ceil(o.w * k);
    c.height = Math.ceil(o.h * k);
    const ctx = c.getContext('2d');
    ctx.scale(k, k);
    ctx.font = `${o.size}px ${FONT}`;
    ctx.fillStyle = o.color;
    ctx.textBaseline = 'alphabetic';
    o.text.split('\n').forEach((line, i) => ctx.fillText(line, 0, o.size * 0.9 + i * o.size * LH));
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    return new Uint8Array(await blob.arrayBuffer());
  }

  async function save() {
    if (!A.pdf) return;
    if (editing) editing.commit();
    const total = A.pages.reduce((s, p) => s + p.objs.length, 0);
    if (!total) { M.toast('Chưa có chú thích nào để lưu', 'warn'); return; }
    saveBtn.disabled = true;
    status.textContent = 'Đang lưu…';
    try {
      const doc = await M.openPdfLib(A.bytes, A.name);
      const embedded = new Map();
      const getImage = async (id) => {
        if (!embedded.has(id)) {
          const im = A.images.get(id);
          embedded.set(id, im.jpeg ? await doc.embedJpg(im.bytes) : await doc.embedPng(im.bytes));
        }
        return embedded.get(id);
      };
      for (let i = 0; i < A.pages.length; i++) {
        const P = A.pages[i];
        if (!P.objs.length) continue;
        const page = doc.getPage(i);
        const box = page.getCropBox();
        const rot = ((page.getRotation().angle % 360) + 360) % 360;
        const H = P.H;
        // toạ độ nhìn thấy (gốc trên-trái) → toạ độ trang PDF
        const map = (vx, vy) => {
          const X = vx, Y = H - vy;
          let x, y;
          if (rot === 90) { x = box.width - Y; y = X; } else if (rot === 180) { x = box.width - X; y = box.height - Y; } else if (rot === 270) { x = Y; y = box.height - X; } else { x = X; y = Y; }
          return [box.x + x, box.y + y];
        };
        const svgPath = (pts) => {
          const m = pts.map(([a, b]) => map(a, b));
          if (m.length === 1) m.push([m[0][0] + 0.01, m[0][1]]);
          return 'M' + m.map(([a, b]) => `${a.toFixed(3)} ${(-b).toFixed(3)}`).join(' L');
        };
        const boxRect = (o) => {
          const [x1, y1] = map(o.x, o.y);
          const [x2, y2] = map(o.x + o.w, o.y + o.h);
          return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
        };
        const placeImage = (img, o) => {
          const [x, y] = map(o.x, o.y + o.h); // góc dưới-trái khi nhìn
          page.drawImage(img, { x, y, width: o.w, height: o.h, rotate: degrees(rot) });
        };
        for (const o of P.objs) {
          const color = o.color ? hexToRgb(o.color) : undefined;
          if (o.type === 'pen' || o.type === 'line') {
            page.drawSvgPath(svgPath(o.points), { x: 0, y: 0, borderColor: color, borderWidth: o.width, borderLineCap: LineCapStyle.Round });
          } else if (o.type === 'hl') {
            page.drawSvgPath(svgPath(o.points), { x: 0, y: 0, borderColor: color, borderWidth: o.width, borderOpacity: 0.4, blendMode: BlendMode.Multiply });
          } else if (o.type === 'arrow') {
            page.drawSvgPath(svgPath(o.points), { x: 0, y: 0, borderColor: color, borderWidth: o.width, borderLineCap: LineCapStyle.Round });
            page.drawSvgPath(svgPath(arrowHead(o)), { x: 0, y: 0, borderColor: color, borderWidth: o.width, borderLineCap: LineCapStyle.Round });
          } else if (o.type === 'mark') {
            page.drawRectangle({ ...boxRect(o), color, opacity: 0.35, blendMode: BlendMode.Multiply });
          } else if (o.type === 'rect') {
            page.drawRectangle({ ...boxRect(o), borderColor: color, borderWidth: o.width });
          } else if (o.type === 'ellipse') {
            const r = boxRect(o);
            page.drawEllipse({ x: r.x + r.width / 2, y: r.y + r.height / 2, xScale: r.width / 2, yScale: r.height / 2, borderColor: color, borderWidth: o.width });
          } else if (o.type === 'text') {
            placeImage(await doc.embedPng(await textToPng(o)), o);
          } else if (o.type === 'image') {
            placeImage(await getImage(o.img), o);
          }
        }
        await M.nextFrame();
      }
      const bytes = await M.savePdf(doc);
      const name = `${M.baseName(A.name)}_chu-thich.pdf`;
      M.downloadBytes(bytes, name);
      A.dirty = false;
      status.textContent = `Đã lưu “${name}” (${M.formatBytes(bytes.length)}).`;
      M.toast(`Đã lưu ${name}`, 'info');
      M.bus.dispatchEvent(new CustomEvent('annotate:saved', { detail: { name, bytes } }));
    } catch (e) {
      console.error(e);
      M.toast(e.message || String(e), 'error', 6000);
      status.textContent = '';
    } finally {
      saveBtn.disabled = false;
      updateButtons();
    }
  }

  // =====================================================================
  // Phím tắt, dán ảnh
  // =====================================================================
  document.addEventListener('keydown', (e) => {
    if (!panel.classList.contains('active') || !A.pdf) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save(); return; }
    if (mod || e.altKey) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
    if (e.key === 'Escape') { select(null); return; }
    if (A.sel && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1);
      const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      applyToSelection((o) => moveObj(o, d[0], d[1]));
      return;
    }
    const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
    if (t) setTool(t.id);
  });

  document.addEventListener('paste', (e) => {
    if (!panel.classList.contains('active') || !A.pdf || editing) return;
    const item = [...(e.clipboardData?.items || [])].find((it) => it.type.startsWith('image/'));
    if (item) { e.preventDefault(); insertImageFile(item.getAsFile()); }
  });

  window.addEventListener('beforeunload', (e) => {
    if (A.dirty) { e.preventDefault(); e.returnValue = ''; }
  });

  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (panel.classList.contains('active') && A.pdf) fitWidth(); }, 200);
  });

  setTool('pen');
  setColor(A.color);
  updateButtons();

  function onShow() {
    const host = empty.querySelector('.suggest-host');
    const cur = M.viewer && M.viewer.current;
    host.replaceChildren(cur && !A.pdf
      ? el('button', { class: 'chip', type: 'button', onclick: () => openBytes(cur.bytes, cur.name) }, '＋ Dùng tệp đang mở: ', el('strong', {}, cur.name))
      : '');
    if (A.pdf) setTimeout(() => { if (!A.pages.some((p) => p.rendered)) fitWidth(); }, 0);
  }

  M.tools.TOOLS.splice(M.tools.TOOLS.findIndex((t) => t.group === 'Chỉnh sửa trang'), 0, {
    id: 'annotate', group: 'Chỉnh sửa trang', icon: '✏️', name: 'Chú thích & vẽ',
    build() { panel._onShow = onShow; return panel; },
  });
  M.annotate = { openBytes, get doc() { return A; } };
})();
