/* MyPDF – tiện ích dùng chung.
 * Script thường (không phải module) để ứng dụng chạy được khi mở trực tiếp
 * index.html từ ổ đĩa (file://) cũng như khi chạy qua máy chủ web. */
(function () {
  'use strict';

  const pdfjsLib = window.pdfjsLib;
  const BASE = new URL('.', document.baseURI).href;
  const IS_FILE = location.protocol === 'file:';

  // ---------- pdf.js ----------
  pdfjsLib.GlobalWorkerOptions.workerSrc = BASE + 'vendor/pdfjs/pdf.worker.min.js';

  let workerReady = null;
  /** Khi mở từ file://, trình duyệt chặn Web Worker – nạp worker vào luồng chính. */
  function ensureWorker() {
    if (!IS_FILE) return Promise.resolve();
    if (window.pdfjsWorker) return Promise.resolve();
    if (!workerReady) {
      workerReady = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'vendor/pdfjs/pdf.worker.min.js';
        s.onload = () => resolve();
        s.onerror = () => reject(new Error('Không nạp được pdf.worker'));
        document.head.appendChild(s);
      });
    }
    return workerReady;
  }

  /** Mở tài liệu bằng pdf.js (để hiển thị). Luôn truyền bản sao vì pdf.js chiếm quyền buffer. */
  async function openPdfJs(bytes, password) {
    await ensureWorker();
    const task = pdfjsLib.getDocument({
      data: new Uint8Array(bytes).slice(),
      password,
      cMapUrl: BASE + 'vendor/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: BASE + 'vendor/pdfjs/standard_fonts/',
      isEvalSupported: false,
    });
    return task.promise;
  }

  /** Mở bằng pdf.js, hỏi mật khẩu nếu cần. */
  async function openPdfJsInteractive(bytes, name) {
    let password;
    for (;;) {
      try {
        return await openPdfJs(bytes, password);
      } catch (e) {
        if (e && e.name === 'PasswordException') {
          const msg = e.code === 2 ? 'Sai mật khẩu. Nhập lại mật khẩu cho' : 'Tệp được bảo vệ. Nhập mật khẩu cho';
          password = prompt(`${msg} “${name}”:`);
          if (password === null) throw new Error('Đã huỷ nhập mật khẩu');
          continue;
        }
        throw e;
      }
    }
  }

  // ---------- pdf-lib ----------
  const { PDFDocument, degrees } = window.PDFLib;

  /** Mở tài liệu bằng pdf-lib (để chỉnh sửa). */
  async function openPdfLib(bytes, name = 'tệp') {
    let doc;
    try {
      doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    } catch (e) {
      throw new Error(`Không đọc được “${name}”: tệp hỏng hoặc không phải PDF.`);
    }
    if (doc.isEncrypted) {
      throw new Error(`“${name}” được mã hoá/bảo vệ bằng mật khẩu – chưa hỗ trợ chỉnh sửa loại tệp này.`);
    }
    return doc;
  }

  async function newPdf() {
    const doc = await PDFDocument.create();
    return doc;
  }

  async function savePdf(doc) {
    doc.setProducer('MyPDF (pdf-lib)');
    doc.setModificationDate(new Date());
    return doc.save({ useObjectStreams: true });
  }

  /** Lấy số trang & cờ mã hoá mà không ném lỗi. */
  async function inspectPdf(bytes) {
    try {
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
      return { pages: doc.getPageCount(), encrypted: doc.isEncrypted };
    } catch (e) {
      return { pages: 0, error: 'Tệp hỏng hoặc không phải PDF' };
    }
  }

  // ---------- Khoảng trang ----------
  /**
   * Phân tích chuỗi khoảng trang (đánh số từ 1) thành mảng chỉ số (từ 0).
   * Hỗ trợ: "1-3, 5, 8-" ; "-4" ; "z" (trang cuối) ; "5-1" (thứ tự ngược) ;
   * "chẵn"/"even" ; "lẻ"/"odd" ; rỗng hoặc "all"/"tất cả" = toàn bộ.
   */
  function parseRanges(text, total, { allowEmpty = true, unique = false } = {}) {
    const src = String(text || '').trim().toLowerCase();
    if (!src || ['all', 'tất cả', 'tat ca', '*'].includes(src)) {
      if (!allowEmpty) throw new Error('Vui lòng nhập khoảng trang');
      return range(0, total - 1);
    }
    const page = (p, dflt) => {
      p = p.trim();
      if (p === '') return dflt;
      if (['z', 'last', 'cuối', 'cuoi'].includes(p)) return total;
      return /^\d+$/.test(p) ? +p : NaN;
    };
    const out = [];
    for (let part of src.split(/[,]+/)) {
      part = part.trim();
      if (!part) continue;
      if (['even', 'chẵn', 'chan'].includes(part)) { for (let i = 1; i < total; i += 2) out.push(i); continue; }
      if (['odd', 'lẻ', 'le'].includes(part)) { for (let i = 0; i < total; i += 2) out.push(i); continue; }
      const m = /^([^-]*)-([^-]*)$/.exec(part);
      const a = m ? page(m[1], 1) : page(part, NaN);
      const b = m ? page(m[2], total) : a;
      if (!Number.isFinite(a) || !Number.isFinite(b)) throw new Error(`Khoảng trang không hợp lệ: “${part}”`);
      if (a < 1 || b < 1 || a > total || b > total) throw new Error(`Trang ngoài phạm vi (1–${total}): “${part}”`);
      if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1);
      else for (let i = a; i >= b; i--) out.push(i - 1);
    }
    if (!out.length) throw new Error('Không có trang nào được chọn');
    return unique ? [...new Set(out)] : out;
  }

  /** Tách chuỗi thành nhiều nhóm khoảng trang, mỗi nhóm cách nhau bởi dấu ';' hoặc xuống dòng. */
  function parseRangeGroups(text, total) {
    const groups = String(text || '').split(/[;\n]+/).map((s) => s.trim()).filter(Boolean);
    if (!groups.length) throw new Error('Vui lòng nhập ít nhất một khoảng trang');
    return groups.map((g) => ({ label: g.replace(/\s+/g, ''), pages: parseRanges(g, total, { allowEmpty: false }) }));
  }

  function range(a, b) { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; }

  // ---------- Tệp ----------
  function readFile(file) {
    if (file.arrayBuffer) return file.arrayBuffer().then((b) => new Uint8Array(b));
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(new Uint8Array(r.result));
      r.onerror = () => reject(r.error);
      r.readAsArrayBuffer(file);
    });
  }

  function baseName(name) { return String(name).replace(/\.[^.]+$/, ''); }

  function safeName(name) { return String(name).replace(/[\\/:*?"<>|]+/g, '_').trim() || 'tai-lieu'; }

  function formatBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1024 / 1024).toFixed(2) + ' MB';
  }

  function downloadBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function downloadBytes(bytes, name, type = 'application/pdf') {
    downloadBlob(new Blob([bytes], { type }), name);
  }

  async function downloadZip(outputs, zipName) {
    const zip = new window.JSZip();
    const used = new Set();
    for (const o of outputs) {
      let n = o.name, i = 2;
      while (used.has(n)) n = baseName(o.name) + ` (${i++})` + (o.name.match(/\.[^.]+$/) || [''])[0];
      used.add(n);
      zip.file(n, o.bytes);
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    downloadBlob(blob, zipName);
  }

  // ---------- Giao diện ----------
  function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'html') e.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return e;
  }

  function toast(msg, type = 'info', ms = 4000) {
    const box = document.getElementById('toasts');
    const t = el('div', { class: `toast ${type}`, role: type === 'error' ? 'alert' : 'status' }, msg);
    box.appendChild(t);
    setTimeout(() => { t.classList.add('hide'); setTimeout(() => t.remove(), 300); }, ms);
  }

  /** Vẽ một trang (pdf.js) vào canvas với chiều rộng mong muốn (px CSS). */
  async function renderThumb(pdf, pageNo, cssWidth, rotation = 0) {
    const page = await pdf.getPage(pageNo);
    const vp1 = page.getViewport({ scale: 1, rotation: (page.rotate + rotation) % 360 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = (cssWidth / vp1.width) * dpr;
    const vp = page.getViewport({ scale, rotation: (page.rotate + rotation) % 360 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    canvas.style.width = cssWidth + 'px';
    canvas.style.height = Math.round(vp.height / dpr) + 'px';
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    page.cleanup();
    return canvas;
  }

  /** Hàng đợi đơn giản giới hạn số tác vụ chạy đồng thời. */
  function limiter(concurrency = 2) {
    let active = 0;
    const queue = [];
    const next = () => {
      if (active >= concurrency || !queue.length) return;
      active++;
      const { fn, resolve, reject } = queue.shift();
      Promise.resolve().then(fn).then(resolve, reject).finally(() => { active--; next(); });
    };
    return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
  }

  const nextFrame = () => new Promise((r) => setTimeout(r, 0));

  window.MyPDF = {
    pdfjsLib, PDFLib: window.PDFLib, PDFDocument, degrees,
    openPdfJs, openPdfJsInteractive, openPdfLib, newPdf, savePdf, inspectPdf,
    parseRanges, parseRangeGroups, range,
    readFile, baseName, safeName, formatBytes, downloadBlob, downloadBytes, downloadZip,
    el, toast, renderThumb, limiter, nextFrame,
    bus: new EventTarget(),
  };
})();
