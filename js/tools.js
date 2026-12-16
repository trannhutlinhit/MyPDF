/* MyPDF – các công cụ xử lý PDF (pdf-lib). */
(function () {
  'use strict';
  const M = window.MyPDF;
  const { el } = M;
  const { PDFDocument, PDFName, PDFHexString, PDFNumber, StandardFonts, rgb, degrees } = M.PDFLib;

  const isPdf = (f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
  const isImage = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(f.name);
  let uid = 0;
  const thumbQueue = M.limiter(2);

  // =====================================================================
  // Danh sách tệp đầu vào
  // =====================================================================
  function createFileList({ kind = 'pdf', multiple = false, rangeField = false, label, onChange }) {
    const entries = [];
    const input = el('input', {
      type: 'file', hidden: true, multiple,
      accept: kind === 'pdf' ? 'application/pdf,.pdf' : 'image/*',
    });
    const drop = el('div', { class: 'dropzone', tabindex: 0, role: 'button' },
      el('div', { class: 'dz-icon' }, kind === 'pdf' ? '📄' : '🖼️'),
      el('div', {}, el('strong', {}, multiple ? 'Kéo & thả các tệp vào đây' : 'Kéo & thả tệp vào đây'),
        ' hoặc ', el('span', { class: 'link' }, 'chọn từ máy')),
      el('div', { class: 'muted small' }, kind === 'pdf' ? 'Tệp PDF' : 'Ảnh JPG, PNG, WEBP, GIF, BMP…'));
    const list = el('ul', { class: 'files' });
    const suggest = el('div', { class: 'suggest', hidden: true });
    const bar = el('div', { class: 'files-bar', hidden: true });
    const root = el('div', { class: 'filelist' }, label ? el('div', { class: 'fl-label' }, label) : null,
      drop, suggest, bar, list, input);

    drop.addEventListener('click', () => input.click());
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', () => { add([...input.files]); input.value = ''; });
    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
    drop.addEventListener('drop', (e) => { e.preventDefault(); add([...e.dataTransfer.files]); });

    if (multiple) {
      bar.append(
        el('span', { class: 'muted small count' }),
        el('div', { class: 'spacer' }),
        el('button', { class: 'btn small ghost', type: 'button', onclick: () => {
          entries.sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));
          render(); changed();
        } }, 'Sắp xếp A→Z'),
        el('button', { class: 'btn small ghost', type: 'button', onclick: () => {
          entries.reverse(); render(); changed();
        } }, 'Đảo thứ tự'),
        el('button', { class: 'btn small ghost danger', type: 'button', onclick: () => { entries.length = 0; render(); changed(); } }, 'Xoá hết'));
    }

    function changed() { if (onChange) onChange(entries); }

    async function loadEntry(entry, bytesPromise) {
      try {
        entry.bytes = await bytesPromise;
        if (kind === 'pdf') {
          const info = await M.inspectPdf(entry.bytes);
          Object.assign(entry, info);
          render();
          thumbQueue(async () => {
            let pdf;
            try {
              pdf = await M.openPdfJs(entry.bytes);
              entry.thumb = await M.renderThumb(pdf, 1, 44);
              render();
            } catch (_) { /* không có ảnh thu nhỏ */ } finally { if (pdf) pdf.destroy(); }
          });
        } else {
          const url = URL.createObjectURL(new Blob([entry.bytes], { type: entry.type || 'image/*' }));
          const img = new Image();
          img.src = url;
          try { await img.decode(); entry.width = img.naturalWidth; entry.height = img.naturalHeight; } catch (_) { entry.error = 'Không đọc được ảnh'; }
          img.className = 'img-thumb';
          entry.thumb = img;
          entry.url = url;
        }
      } catch (e) {
        entry.error = e.message || 'Lỗi đọc tệp';
      }
      entry.loaded = true;
      render();
      changed();
    }

    function add(files) {
      const ok = files.filter(kind === 'pdf' ? isPdf : isImage);
      if (ok.length < files.length) M.toast(kind === 'pdf' ? 'Đã bỏ qua tệp không phải PDF' : 'Đã bỏ qua tệp không phải ảnh', 'warn');
      if (!ok.length) return;
      if (!multiple) entries.length = 0;
      for (const f of (multiple ? ok : ok.slice(0, 1))) {
        const entry = { id: ++uid, name: f.name, size: f.size, type: f.type, range: '', loaded: false };
        entries.push(entry);
        entry.ready = loadEntry(entry, M.readFile(f));
      }
      render();
      changed();
    }

    function addBytes(bytes, name) {
      if (!multiple) entries.length = 0;
      const entry = { id: ++uid, name, size: bytes.length, type: 'application/pdf', range: '', loaded: false };
      entries.push(entry);
      entry.ready = loadEntry(entry, Promise.resolve(bytes));
      render();
      changed();
    }

    function move(entry, delta) {
      const i = entries.indexOf(entry);
      const j = i + delta;
      if (j < 0 || j >= entries.length) return;
      entries.splice(i, 1);
      entries.splice(j, 0, entry);
      render();
      changed();
    }

    let dragId = null;
    function render() {
      list.replaceChildren(...entries.map((e, idx) => {
        const meta = [];
        if (kind === 'pdf') {
          if (e.error) meta.push(el('span', { class: 'err' }, e.error));
          else if (!e.loaded) meta.push('Đang đọc…');
          else meta.push(`${e.pages} trang`);
          if (e.encrypted) meta.push(el('span', { class: 'warn' }, ' · có mã hoá'));
        } else if (e.width) meta.push(`${e.width}×${e.height}px`);
        else if (e.error) meta.push(el('span', { class: 'err' }, e.error));
        meta.push(` · ${M.formatBytes(e.size)}`);

        const li = el('li', { class: 'file', draggable: multiple ? 'true' : null, 'data-id': e.id },
          multiple ? el('span', { class: 'handle', title: 'Kéo để sắp xếp' }, '⋮⋮') : null,
          multiple ? el('span', { class: 'idx' }, idx + 1) : null,
          el('div', { class: 'f-thumb' }, e.thumb ? e.thumb : (kind === 'pdf' ? '📄' : '🖼️')),
          el('div', { class: 'f-info' }, el('div', { class: 'f-name', title: e.name }, e.name), el('div', { class: 'f-meta muted small' }, meta)),
          rangeField && kind === 'pdf'
            ? el('input', {
              class: 'f-range', type: 'text', value: e.range, placeholder: 'Tất cả trang',
              title: 'Khoảng trang, vd: 1-3, 5, 8-', oninput: (ev) => { e.range = ev.target.value; },
            })
            : null,
          multiple ? el('div', { class: 'f-move' },
            el('button', { class: 'icon-btn small', type: 'button', title: 'Lên', onclick: () => move(e, -1), disabled: idx === 0 }, '↑'),
            el('button', { class: 'icon-btn small', type: 'button', title: 'Xuống', onclick: () => move(e, 1), disabled: idx === entries.length - 1 }, '↓')) : null,
          el('button', { class: 'icon-btn small', type: 'button', title: 'Bỏ tệp', onclick: () => {
            entries.splice(entries.indexOf(e), 1); render(); changed();
          } }, '✕'));
        if (multiple) {
          li.addEventListener('dragstart', (ev) => { dragId = e.id; li.classList.add('dragging'); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(e.id)); });
          li.addEventListener('dragend', () => { dragId = null; li.classList.remove('dragging'); });
          li.addEventListener('dragover', (ev) => { if (dragId == null) return; ev.preventDefault(); li.classList.add('drop-target'); });
          li.addEventListener('dragleave', () => li.classList.remove('drop-target'));
          li.addEventListener('drop', (ev) => {
            li.classList.remove('drop-target');
            if (dragId == null) return;
            ev.preventDefault();
            ev.stopPropagation();
            const from = entries.findIndex((x) => x.id === dragId);
            const to = entries.indexOf(e);
            if (from < 0 || from === to) return;
            const [it] = entries.splice(from, 1);
            entries.splice(to, 0, it);
            render();
            changed();
          });
        }
        return li;
      }));
      if (multiple) {
        bar.hidden = entries.length < 1;
        const pages = entries.reduce((s, e) => s + (e.pages || 0), 0);
        bar.querySelector('.count').textContent = kind === 'pdf'
          ? `${entries.length} tệp · ${pages} trang` : `${entries.length} ảnh`;
      }
      drop.classList.toggle('compact', entries.length > 0);
      refreshSuggest();
    }

    function refreshSuggest() {
      const cur = M.viewer && M.viewer.current;
      const show = kind === 'pdf' && cur && !entries.some((e) => e.name === cur.name && e.size === cur.bytes.length) && (multiple || !entries.length);
      suggest.hidden = !show;
      if (show) {
        suggest.replaceChildren(el('button', { class: 'chip', type: 'button', onclick: () => addBytes(cur.bytes, cur.name) },
          '＋ Dùng tệp đang mở: ', el('strong', {}, cur.name)));
      }
    }

    return {
      root, add, addBytes, refreshSuggest,
      get entries() { return entries; },
      async ready() { await Promise.all(entries.map((e) => e.ready)); },
      clear() { entries.length = 0; render(); },
    };
  }

  // =====================================================================
  // Biểu mẫu tuỳ chọn
  // =====================================================================
  function buildForm(container, fields) {
    const rows = [];
    for (const f of fields) {
      const id = 'f' + (++uid);
      let control;
      if (f.type === 'radio') {
        control = el('div', { class: 'radio-group' + (f.inline ? ' inline' : '') }, f.options.map((o) =>
          el('label', { class: 'radio' },
            el('input', { type: 'radio', name: id, value: o.value, checked: o.value === f.default }),
            el('span', {}, el('strong', {}, o.label), o.hint ? el('small', { class: 'muted' }, o.hint) : null))));
      } else if (f.type === 'select') {
        control = el('select', { id }, f.options.map((o) => el('option', { value: o.value, selected: o.value === f.default }, o.label)));
      } else if (f.type === 'checkbox') {
        control = el('label', { class: 'check' }, el('input', { type: 'checkbox', id, checked: !!f.default }), el('span', {}, f.label));
      } else if (f.type === 'textarea') {
        control = el('textarea', { id, rows: f.rows || 3, placeholder: f.placeholder || '' }, f.default || '');
      } else {
        control = el('input', {
          id, type: f.type || 'text', value: f.default ?? '', placeholder: f.placeholder || '',
          min: f.min, max: f.max, step: f.step,
        });
      }
      const statusEl = f.onChange ? el('div', { class: 'field-status small', hidden: true }) : null;
      const row = el('div', { class: 'field' },
        f.type !== 'checkbox' && f.label ? el('label', { class: 'f-label', for: id }, f.label) : null,
        control,
        statusEl,
        f.hint ? el('div', { class: 'hint muted small', html: f.hint }) : null);
      container.appendChild(row);
      rows.push({ f, row, control });
      if (f.onChange) {
        const status = (text) => { statusEl.textContent = text || ''; statusEl.hidden = !text; };
        const fire = () => f.onChange(values(), { set, status });
        control.addEventListener('input', fire);
        control.addEventListener('change', fire);
      }
    }
    for (const f of fields) if (f.onMount) f.onMount({ set, values });
    function get({ f, control }) {
      if (f.type === 'radio') return (control.querySelector('input:checked') || {}).value;
      if (f.type === 'checkbox') return control.querySelector('input').checked;
      if (f.type === 'number') return control.value === '' ? NaN : +control.value;
      return control.value;
    }
    function values() {
      const v = {};
      rows.forEach((r) => { v[r.f.key] = get(r); });
      return v;
    }
    function set(key, val) {
      const r = rows.find((x) => x.f.key === key);
      if (!r) return;
      if (r.f.type === 'radio') r.control.querySelectorAll('input').forEach((i) => { i.checked = i.value === val; });
      else if (r.f.type === 'checkbox') r.control.querySelector('input').checked = !!val;
      else r.control.value = val ?? '';
      refresh();
    }
    function refresh() {
      const v = values();
      rows.forEach(({ f, row }) => { row.hidden = f.showIf ? !f.showIf(v) : false; });
    }
    container.addEventListener('input', refresh);
    container.addEventListener('change', refresh);
    refresh();
    return { values, set, refresh };
  }

  // =====================================================================
  // Hàm trợ giúp PDF
  // =====================================================================
  async function copyInto(out, src, indices) {
    const pages = await out.copyPages(src, indices);
    pages.forEach((p) => out.addPage(p));
    return pages;
  }

  /** Tạo PDF mới chỉ chứa các trang được chọn (theo thứ tự). */
  async function subset(src, indices) {
    const out = await PDFDocument.create();
    await copyInto(out, src, indices);
    copyInfo(src, out);
    return out;
  }

  function copyInfo(src, out) {
    try {
      const t = src.getTitle(); if (t) out.setTitle(t);
      const a = src.getAuthor(); if (a) out.setAuthor(a);
    } catch (_) { /* bỏ qua */ }
  }

  /** Thêm dấu trang (bookmark/outline) cấp 1. items: [{title, page}] */
  function addOutline(doc, items) {
    if (!items.length) return;
    const ctx = doc.context;
    const rootRef = ctx.nextRef();
    const refs = items.map(() => ctx.nextRef());
    items.forEach((it, i) => {
      const page = doc.getPage(it.page);
      const dict = ctx.obj({});
      dict.set(PDFName.of('Title'), PDFHexString.fromText(it.title));
      dict.set(PDFName.of('Parent'), rootRef);
      dict.set(PDFName.of('Dest'), ctx.obj([page.ref, PDFName.of('Fit')]));
      if (i > 0) dict.set(PDFName.of('Prev'), refs[i - 1]);
      if (i < items.length - 1) dict.set(PDFName.of('Next'), refs[i + 1]);
      ctx.assign(refs[i], dict);
    });
    const root = ctx.obj({});
    root.set(PDFName.of('Type'), PDFName.of('Outlines'));
    root.set(PDFName.of('First'), refs[0]);
    root.set(PDFName.of('Last'), refs[refs.length - 1]);
    root.set(PDFName.of('Count'), PDFNumber.of(items.length));
    ctx.assign(rootRef, root);
    doc.catalog.set(PDFName.of('Outlines'), rootRef);
    doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  }

  /** Đọc dấu trang cấp 1 bằng pdf.js → [{title, page(0-based)}] */
  async function readOutline(bytes) {
    const pdf = await M.openPdfJs(bytes);
    try {
      const outline = (await pdf.getOutline()) || [];
      const res = [];
      for (const item of outline) {
        let dest = item.dest;
        try {
          if (typeof dest === 'string') dest = await pdf.getDestination(dest);
          if (!Array.isArray(dest) || !dest.length) continue;
          const ref = dest[0];
          const idx = typeof ref === 'number' ? ref : await pdf.getPageIndex(ref);
          res.push({ title: item.title || `Phần ${res.length + 1}`, page: idx });
        } catch (_) { /* bỏ qua đích không hợp lệ */ }
      }
      return res;
    } finally {
      pdf.destroy();
    }
  }

  const pad = (n, w) => String(n).padStart(w, '0');

  async function pdfOut(doc, name) {
    return { name, bytes: await M.savePdf(doc), type: 'application/pdf' };
  }

  // Ảnh: đọc hướng EXIF của JPEG (1 = bình thường)
  function jpegOrientation(bytes) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return 1;
    let off = 2;
    while (off + 4 < v.byteLength) {
      const marker = v.getUint16(off);
      const len = v.getUint16(off + 2);
      if (marker === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) {
        const t = off + 10;
        const le = v.getUint16(t) === 0x4949;
        const ifd = t + v.getUint32(t + 4, le);
        const n = v.getUint16(ifd, le);
        for (let i = 0; i < n; i++) {
          const e = ifd + 2 + i * 12;
          if (e + 10 > v.byteLength) break;
          if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le);
        }
        return 1;
      }
      if ((marker & 0xFF00) !== 0xFF00) break;
      off += 2 + len;
    }
    return 1;
  }

  async function imageToPngOrJpeg(entry, quality) {
    // Trình duyệt tự áp dụng hướng EXIF khi vẽ ảnh.
    const img = entry.thumb;
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    const asJpeg = /jpe?g|webp|avif|bmp/i.test(entry.type || entry.name);
    if (asJpeg) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, asJpeg ? 'image/jpeg' : 'image/png', quality));
    return { bytes: new Uint8Array(await blob.arrayBuffer()), jpeg: asJpeg };
  }

  const PAGE_SIZES = { a4: [595.28, 841.89], a3: [841.89, 1190.55], a5: [419.53, 595.28], letter: [612, 792], legal: [612, 1008] };

  // =====================================================================
  // Định nghĩa công cụ
  // =====================================================================
  const RANGE_HINT = 'Ví dụ: <code>1-3, 5, 8-</code> · <code>z</code> = trang cuối · <code>chẵn</code>/<code>lẻ</code> · <code>5-1</code> = đảo ngược';

  const TOOLS = [
    // ---------------------------------------------------------------- GỘP
    {
      id: 'merge', group: 'Sắp xếp & ghép', icon: '🧩', name: 'Gộp PDF',
      desc: 'Ghép nhiều tệp PDF thành một. Kéo để sắp xếp thứ tự, có thể chọn khoảng trang cho từng tệp.',
      inputs: [{ key: 'files', kind: 'pdf', multiple: true, rangeField: true, min: 2 }],
      fields: [
        { key: 'bookmarks', type: 'checkbox', label: 'Tạo dấu trang (bookmark) theo tên từng tệp', default: true },
        { key: 'blank', type: 'checkbox', label: 'Thêm trang trắng sau tệp có số trang lẻ (tiện in 2 mặt)', default: false },
        { key: 'name', type: 'text', label: 'Tên tệp kết quả', default: 'da-gop.pdf' },
      ],
      async run({ files, opt, progress }) {
        const list = files.files;
        const out = await PDFDocument.create();
        const marks = [];
        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          progress(`Đang gộp ${e.name}…`, i / list.length);
          const src = await M.openPdfLib(e.bytes, e.name);
          let idx;
          try { idx = M.parseRanges(e.range, src.getPageCount()); } catch (err) { throw new Error(`${e.name}: ${err.message}`); }
          const start = out.getPageCount();
          const pages = await copyInto(out, src, idx);
          marks.push({ title: M.baseName(e.name), page: start });
          if (opt.blank && pages.length % 2 === 1 && i < list.length - 1) {
            const { width, height } = pages[pages.length - 1].getSize();
            out.addPage([width, height]);
          }
          await M.nextFrame();
        }
        if (opt.bookmarks) addOutline(out, marks);
        return [await pdfOut(out, ensurePdf(opt.name || 'da-gop.pdf'))];
      },
    },

    // ---------------------------------------------------------------- TÁCH
    {
      id: 'split', group: 'Sắp xếp & ghép', icon: '✂️', name: 'Tách PDF',
      desc: 'Chia một tệp PDF thành nhiều tệp nhỏ: từng trang, mỗi N trang, sau các trang chỉ định, theo khoảng hoặc theo dấu trang.',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: [
        {
          key: 'mode', type: 'radio', label: 'Cách tách', default: 'each', options: [
            { value: 'each', label: 'Mỗi trang một tệp' },
            { value: 'every', label: 'Mỗi N trang một tệp' },
            { value: 'after', label: 'Tách sau các trang chỉ định' },
            { value: 'ranges', label: 'Theo các khoảng trang tự chọn', hint: 'Mỗi khoảng thành một tệp' },
            { value: 'oddeven', label: 'Trang lẻ / trang chẵn', hint: 'Thành 2 tệp' },
            { value: 'bookmarks', label: 'Theo dấu trang (bookmark) cấp 1' },
          ],
        },
        { key: 'n', type: 'number', label: 'Số trang mỗi tệp', default: 2, min: 1, showIf: (v) => v.mode === 'every' },
        { key: 'after', type: 'text', label: 'Tách sau trang số', placeholder: 'vd: 3, 7, 12', showIf: (v) => v.mode === 'after', hint: 'Tệp mới bắt đầu ngay sau mỗi trang được liệt kê.' },
        { key: 'ranges', type: 'textarea', label: 'Các khoảng trang', placeholder: '1-3\n4-10\n11-', showIf: (v) => v.mode === 'ranges', hint: 'Mỗi dòng (hoặc cách nhau bởi dấu <code>;</code>) là một tệp. ' + RANGE_HINT },
      ],
      async run({ files, opt, progress }) {
        const e = files.file[0];
        const src = await M.openPdfLib(e.bytes, e.name);
        const total = src.getPageCount();
        const base = M.baseName(e.name);
        const w = String(total).length;
        let groups = [];
        if (opt.mode === 'each') {
          groups = M.range(0, total - 1).map((i) => ({ label: pad(i + 1, w), pages: [i] }));
        } else if (opt.mode === 'every') {
          const n = Math.floor(opt.n);
          if (!(n >= 1)) throw new Error('Số trang mỗi tệp phải ≥ 1');
          for (let i = 0; i < total; i += n) {
            const pages = M.range(i, Math.min(total, i + n) - 1);
            groups.push({ label: `${pad(i + 1, w)}-${pad(pages[pages.length - 1] + 1, w)}`, pages });
          }
        } else if (opt.mode === 'after') {
          const cuts = [...new Set(String(opt.after).split(/[,;\s]+/).filter(Boolean).map((x) => {
            const n = +x;
            if (!Number.isInteger(n) || n < 1 || n > total) throw new Error(`Số trang không hợp lệ: “${x}” (1–${total})`);
            return n;
          }))].sort((a, b) => a - b).filter((n) => n < total);
          if (!cuts.length) throw new Error('Hãy nhập ít nhất một số trang (nhỏ hơn tổng số trang)');
          let start = 0;
          for (const c of [...cuts, total]) {
            groups.push({ label: `${pad(start + 1, w)}-${pad(c, w)}`, pages: M.range(start, c - 1) });
            start = c;
          }
        } else if (opt.mode === 'ranges') {
          groups = M.parseRangeGroups(opt.ranges, total);
        } else if (opt.mode === 'oddeven') {
          groups = [{ label: 'trang-le', pages: M.parseRanges('lẻ', total) }];
          if (total > 1) groups.push({ label: 'trang-chan', pages: M.parseRanges('chẵn', total) });
        } else if (opt.mode === 'bookmarks') {
          progress('Đang đọc dấu trang…', 0);
          const marks = (await readOutline(e.bytes)).sort((a, b) => a.page - b.page);
          const starts = [];
          marks.forEach((m) => { if (!starts.length || starts[starts.length - 1].page !== m.page) starts.push(m); });
          if (!starts.length) throw new Error('Tệp không có dấu trang (bookmark) để tách');
          if (starts[0].page > 0) starts.unshift({ title: 'Mo-dau', page: 0 });
          const wn = String(starts.length).length;
          starts.forEach((m, i) => {
            const end = i + 1 < starts.length ? starts[i + 1].page - 1 : total - 1;
            groups.push({ label: `${pad(i + 1, wn)}_${M.safeName(m.title).slice(0, 60)}`, pages: M.range(m.page, end) });
          });
        }
        const outs = [];
        for (let i = 0; i < groups.length; i++) {
          progress(`Đang tạo tệp ${i + 1}/${groups.length}…`, i / groups.length);
          const g = groups[i];
          outs.push(await pdfOut(await subset(src, g.pages), `${base}_${g.label}.pdf`));
          if (i % 5 === 4) await M.nextFrame();
        }
        return outs;
      },
    },

    // ---------------------------------------------------------------- SẮP XẾP TRỰC QUAN
    {
      id: 'organize', group: 'Sắp xếp & ghép', icon: '🗂️', name: 'Sắp xếp trang',
      desc: 'Xem toàn bộ trang dạng lưới: kéo thả để đổi thứ tự, xoay, xoá, nhân bản hoặc chèn trang trắng.',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: [],
      custom: setupOrganizer,
    },

    // ---------------------------------------------------------------- TRỘN XEN KẼ
    {
      id: 'mix', group: 'Sắp xếp & ghép', icon: '🔀', name: 'Trộn xen kẽ',
      desc: 'Trộn trang của 2 tệp xen kẽ nhau (A1, B1, A2, B2…). Rất tiện khi scan mặt trước và mặt sau riêng.',
      inputs: [
        { key: 'a', kind: 'pdf', label: 'Tệp A (vd: các mặt trước)' },
        { key: 'b', kind: 'pdf', label: 'Tệp B (vd: các mặt sau)' },
      ],
      fields: [
        { key: 'reverseB', type: 'checkbox', label: 'Đảo ngược thứ tự trang của tệp B (khi scan mặt sau từ cuối lên)', default: false },
        { key: 'reverseA', type: 'checkbox', label: 'Đảo ngược thứ tự trang của tệp A', default: false },
        { key: 'stepA', type: 'number', label: 'Số trang lấy từ A mỗi lượt', default: 1, min: 1 },
        { key: 'stepB', type: 'number', label: 'Số trang lấy từ B mỗi lượt', default: 1, min: 1 },
        { key: 'name', type: 'text', label: 'Tên tệp kết quả', default: 'da-tron.pdf' },
      ],
      async run({ files, opt }) {
        const ea = files.a[0], eb = files.b[0];
        const A = await M.openPdfLib(ea.bytes, ea.name);
        const B = await M.openPdfLib(eb.bytes, eb.name);
        const sa = Math.max(1, Math.floor(opt.stepA) || 1);
        const sb = Math.max(1, Math.floor(opt.stepB) || 1);
        const out = await PDFDocument.create();
        let ia = M.range(0, A.getPageCount() - 1);
        let ib = M.range(0, B.getPageCount() - 1);
        if (opt.reverseA) ia.reverse();
        if (opt.reverseB) ib.reverse();
        const pa = await out.copyPages(A, ia);
        const pb = await out.copyPages(B, ib);
        let i = 0, j = 0;
        while (i < pa.length || j < pb.length) {
          for (let k = 0; k < sa && i < pa.length; k++) out.addPage(pa[i++]);
          for (let k = 0; k < sb && j < pb.length; k++) out.addPage(pb[j++]);
        }
        return [await pdfOut(out, ensurePdf(opt.name || 'da-tron.pdf'))];
      },
    },

    // ---------------------------------------------------------------- XOAY
    {
      id: 'rotate', group: 'Chỉnh sửa trang', icon: '🔄', name: 'Xoay trang',
      desc: 'Xoay vĩnh viễn toàn bộ hoặc một số trang theo góc 90°, 180°, 270°.',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: [
        {
          key: 'angle', type: 'radio', label: 'Góc xoay', default: '90', inline: true, options: [
            { value: '90', label: '↻ 90° phải' }, { value: '180', label: '180°' }, { value: '270', label: '↺ 90° trái' },
          ],
        },
        {
          key: 'which', type: 'select', label: 'Trang cần xoay', default: 'all', options: [
            { value: 'all', label: 'Tất cả trang' }, { value: 'odd', label: 'Trang lẻ' },
            { value: 'even', label: 'Trang chẵn' }, { value: 'custom', label: 'Tự chọn…' },
            { value: 'landscape', label: 'Các trang nằm ngang' }, { value: 'portrait', label: 'Các trang đứng' },
          ],
        },
        { key: 'pages', type: 'text', label: 'Khoảng trang', placeholder: 'vd: 1-3, 7', showIf: (v) => v.which === 'custom', hint: RANGE_HINT },
      ],
      async run({ files, opt }) {
        const e = files.file[0];
        const doc = await M.openPdfLib(e.bytes, e.name);
        const total = doc.getPageCount();
        const pages = doc.getPages();
        let idx;
        if (opt.which === 'all') idx = M.range(0, total - 1);
        else if (opt.which === 'odd') idx = M.parseRanges('lẻ', total);
        else if (opt.which === 'even') idx = total > 1 ? M.parseRanges('chẵn', total) : [];
        else if (opt.which === 'custom') idx = M.parseRanges(opt.pages, total, { allowEmpty: false, unique: true });
        else {
          idx = M.range(0, total - 1).filter((i) => {
            const { width, height } = pages[i].getSize();
            const rot = pages[i].getRotation().angle % 180 !== 0;
            const land = rot ? height > width : width > height;
            return opt.which === 'landscape' ? land : !land;
          });
        }
        if (!idx.length) throw new Error('Không có trang nào phù hợp để xoay');
        const add = +opt.angle;
        for (const i of idx) {
          const p = pages[i];
          p.setRotation(degrees((((p.getRotation().angle + add) % 360) + 360) % 360));
        }
        return [await pdfOut(doc, `${M.baseName(e.name)}_xoay.pdf`)];
      },
    },

    // ---------------------------------------------------------------- TRÍCH XUẤT
    {
      id: 'extract', group: 'Chỉnh sửa trang', icon: '📑', name: 'Trích xuất trang',
      desc: 'Lấy ra các trang bạn chọn thành một tệp PDF mới (giữ nguyên thứ tự bạn nhập).',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: [
        { key: 'pages', type: 'text', label: 'Trang cần trích xuất', placeholder: 'vd: 1-3, 5, 10-', hint: RANGE_HINT },
        { key: 'separate', type: 'checkbox', label: 'Mỗi trang thành một tệp riêng', default: false },
      ],
      async run({ files, opt }) {
        const e = files.file[0];
        const src = await M.openPdfLib(e.bytes, e.name);
        const total = src.getPageCount();
        const idx = M.parseRanges(opt.pages, total, { allowEmpty: false });
        const base = M.baseName(e.name);
        if (opt.separate) {
          const w = String(total).length;
          const outs = [];
          for (const i of [...new Set(idx)]) outs.push(await pdfOut(await subset(src, [i]), `${base}_trang-${pad(i + 1, w)}.pdf`));
          return outs;
        }
        return [await pdfOut(await subset(src, idx), `${base}_trich.pdf`)];
      },
    },

    // ---------------------------------------------------------------- XOÁ
    {
      id: 'delete', group: 'Chỉnh sửa trang', icon: '🗑️', name: 'Xoá trang',
      desc: 'Loại bỏ các trang không cần thiết khỏi tệp PDF.',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: [
        { key: 'pages', type: 'text', label: 'Trang cần xoá', placeholder: 'vd: 2, 4-6, z', hint: RANGE_HINT },
      ],
      async run({ files, opt }) {
        const e = files.file[0];
        const src = await M.openPdfLib(e.bytes, e.name);
        const total = src.getPageCount();
        const del = new Set(M.parseRanges(opt.pages, total, { allowEmpty: false }));
        const keep = M.range(0, total - 1).filter((i) => !del.has(i));
        if (!keep.length) throw new Error('Không thể xoá tất cả các trang');
        return [await pdfOut(await subset(src, keep), `${M.baseName(e.name)}_da-xoa.pdf`)];
      },
    },

    // ---------------------------------------------------------------- ĐÁNH SỐ TRANG
    {
      id: 'numbers', group: 'Chỉnh sửa trang', icon: '🔢', name: 'Đánh số trang',
      desc: 'Thêm số trang vào đầu hoặc cuối mỗi trang.',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: [
        {
          key: 'pos', type: 'select', label: 'Vị trí', default: 'bc', options: [
            { value: 'bc', label: 'Dưới – giữa' }, { value: 'br', label: 'Dưới – phải' }, { value: 'bl', label: 'Dưới – trái' },
            { value: 'tc', label: 'Trên – giữa' }, { value: 'tr', label: 'Trên – phải' }, { value: 'tl', label: 'Trên – trái' },
          ],
        },
        {
          key: 'fmt', type: 'select', label: 'Kiểu hiển thị', default: '{n}', options: [
            { value: '{n}', label: '1, 2, 3…' }, { value: '{n} / {total}', label: '1 / 10' },
            { value: 'Trang {n}', label: 'Trang 1' }, { value: 'Trang {n} / {total}', label: 'Trang 1 / 10' },
            { value: '- {n} -', label: '- 1 -' }, { value: 'custom', label: 'Tự nhập…' },
          ],
        },
        { key: 'custom', type: 'text', label: 'Mẫu tuỳ chỉnh', default: 'Page {n} of {total}', showIf: (v) => v.fmt === 'custom', hint: 'Dùng <code>{n}</code> cho số trang, <code>{total}</code> cho tổng số. Chỉ hỗ trợ chữ không dấu.' },
        { key: 'pages', type: 'text', label: 'Đánh số cho các trang', placeholder: 'Tất cả (vd: 2- để bỏ trang bìa)', hint: RANGE_HINT },
        { key: 'start', type: 'number', label: 'Bắt đầu từ số', default: 1, min: 0 },
        { key: 'size', type: 'number', label: 'Cỡ chữ (pt)', default: 11, min: 4, max: 72 },
        { key: 'margin', type: 'number', label: 'Khoảng cách tới mép (pt)', default: 24, min: 0, max: 200 },
      ],
      async run({ files, opt }) {
        const e = files.file[0];
        const doc = await M.openPdfLib(e.bytes, e.name);
        const total = doc.getPageCount();
        const idx = M.parseRanges(opt.pages, total, { unique: true });
        const font = await doc.embedFont(StandardFonts.Helvetica);
        const size = opt.size > 0 ? opt.size : 11;
        const margin = opt.margin >= 0 ? opt.margin : 24;
        const start = Number.isFinite(opt.start) ? Math.floor(opt.start) : 1;
        const tpl = opt.fmt === 'custom' ? opt.custom : opt.fmt;
        const pages = doc.getPages();
        idx.forEach((pi, k) => {
          const text = tpl.replace(/\{n\}/g, start + k).replace(/\{total\}/g, start + idx.length - 1);
          let tw;
          try { tw = font.widthOfTextAtSize(text, size); } catch (err) {
            throw new Error('Mẫu chứa ký tự không hỗ trợ (vui lòng dùng chữ không dấu)');
          }
          const page = pages[pi];
          const box = page.getCropBox();
          const rot = ((page.getRotation().angle % 360) + 360) % 360;
          const W = rot % 180 ? box.height : box.width;
          const H = rot % 180 ? box.width : box.height;
          // toạ độ theo khung nhìn thấy (đã xoay)
          let X = (W - tw) / 2;
          if (opt.pos[1] === 'l') X = margin;
          if (opt.pos[1] === 'r') X = W - margin - tw;
          const Y = opt.pos[0] === 'b' ? margin : H - margin - size;
          // đổi sang toạ độ trang gốc
          let x, y;
          if (rot === 0) { x = X; y = Y; } else if (rot === 90) { x = box.width - Y; y = X; } else if (rot === 180) { x = box.width - X; y = box.height - Y; } else { x = Y; y = box.height - X; }
          page.drawText(text, { x: box.x + x, y: box.y + y, size, font, color: rgb(0.1, 0.1, 0.1), rotate: degrees(rot) });
        });
        return [await pdfOut(doc, `${M.baseName(e.name)}_danh-so.pdf`)];
      },
    },

    // ---------------------------------------------------------------- ẢNH → PDF
    {
      id: 'img2pdf', group: 'Chuyển đổi', icon: '🖼️', name: 'Ảnh → PDF',
      desc: 'Ghép nhiều ảnh (JPG, PNG, WEBP…) thành một tệp PDF, mỗi ảnh một trang.',
      inputs: [{ key: 'images', kind: 'image', multiple: true }],
      fields: [
        {
          key: 'size', type: 'select', label: 'Khổ giấy', default: 'a4', options: [
            { value: 'fit', label: 'Theo kích thước ảnh' }, { value: 'a4', label: 'A4' }, { value: 'a3', label: 'A3' },
            { value: 'a5', label: 'A5' }, { value: 'letter', label: 'Letter' }, { value: 'legal', label: 'Legal' },
          ],
        },
        {
          key: 'orient', type: 'select', label: 'Hướng giấy', default: 'auto', showIf: (v) => v.size !== 'fit', options: [
            { value: 'auto', label: 'Tự động theo ảnh' }, { value: 'portrait', label: 'Đứng' }, { value: 'landscape', label: 'Ngang' },
          ],
        },
        {
          key: 'margin', type: 'select', label: 'Lề', default: '20', options: [
            { value: '0', label: 'Không lề' }, { value: '20', label: 'Nhỏ' }, { value: '40', label: 'Vừa' }, { value: '72', label: 'Lớn' },
          ],
        },
        { key: 'name', type: 'text', label: 'Tên tệp kết quả', default: 'anh.pdf' },
      ],
      async run({ files, opt, progress }) {
        const imgs = files.images.filter((e) => !e.error);
        if (!imgs.length) throw new Error('Không có ảnh hợp lệ');
        const doc = await PDFDocument.create();
        const margin = +opt.margin || 0;
        for (let i = 0; i < imgs.length; i++) {
          const e = imgs[i];
          progress(`Đang thêm ảnh ${i + 1}/${imgs.length}…`, i / imgs.length);
          let embedded;
          const isJpg = /jpe?g/i.test(e.type) || /\.jpe?g$/i.test(e.name);
          const isPng = /png/i.test(e.type) || /\.png$/i.test(e.name);
          try {
            if (isJpg && jpegOrientation(e.bytes) === 1) embedded = await doc.embedJpg(e.bytes);
            else if (isPng) embedded = await doc.embedPng(e.bytes);
          } catch (_) { embedded = null; }
          if (!embedded) {
            const conv = await imageToPngOrJpeg(e, 0.92);
            embedded = conv.jpeg ? await doc.embedJpg(conv.bytes) : await doc.embedPng(conv.bytes);
          }
          const iw = embedded.width, ih = embedded.height;
          let pw, ph;
          if (opt.size === 'fit') {
            // 96 DPI → điểm (pt)
            pw = iw * 0.75 + margin * 2;
            ph = ih * 0.75 + margin * 2;
          } else {
            [pw, ph] = PAGE_SIZES[opt.size];
            const land = opt.orient === 'landscape' || (opt.orient === 'auto' && iw > ih);
            if (land) [pw, ph] = [ph, pw];
          }
          const page = doc.addPage([pw, ph]);
          const aw = pw - margin * 2, ah = ph - margin * 2;
          const s = Math.min(aw / iw, ah / ih, opt.size === 'fit' ? 0.75 : Infinity);
          const dw = iw * s, dh = ih * s;
          page.drawImage(embedded, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
          await M.nextFrame();
        }
        return [await pdfOut(doc, ensurePdf(opt.name || 'anh.pdf'))];
      },
    },

    // ---------------------------------------------------------------- PDF → ẢNH
    {
      id: 'pdf2img', group: 'Chuyển đổi', icon: '📷', name: 'PDF → Ảnh',
      desc: 'Xuất các trang PDF thành ảnh PNG hoặc JPG.',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: [
        { key: 'format', type: 'radio', label: 'Định dạng', default: 'png', inline: true, options: [{ value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPG' }] },
        {
          key: 'dpi', type: 'select', label: 'Độ phân giải', default: '150', options: [
            { value: '72', label: '72 DPI (xem trên màn hình)' }, { value: '150', label: '150 DPI (khuyên dùng)' },
            { value: '200', label: '200 DPI' }, { value: '300', label: '300 DPI (in ấn)' },
          ],
        },
        { key: 'pages', type: 'text', label: 'Trang cần xuất', placeholder: 'Tất cả trang', hint: RANGE_HINT },
      ],
      async run({ files, opt, progress }) {
        const e = files.file[0];
        const pdf = await M.openPdfJsInteractive(e.bytes, e.name);
        try {
          const idx = M.parseRanges(opt.pages, pdf.numPages, { unique: true });
          const scale = (+opt.dpi || 150) / 72;
          const w = String(pdf.numPages).length;
          const ext = opt.format === 'jpeg' ? 'jpg' : 'png';
          const outs = [];
          for (let k = 0; k < idx.length; k++) {
            progress(`Đang xuất trang ${idx[k] + 1} (${k + 1}/${idx.length})…`, k / idx.length);
            const page = await pdf.getPage(idx[k] + 1);
            const vp = page.getViewport({ scale });
            const c = document.createElement('canvas');
            c.width = Math.ceil(vp.width);
            c.height = Math.ceil(vp.height);
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, c.width, c.height);
            await page.render({ canvasContext: ctx, viewport: vp }).promise;
            const blob = await new Promise((r) => c.toBlob(r, 'image/' + opt.format, 0.92));
            outs.push({ name: `${M.baseName(e.name)}_trang-${pad(idx[k] + 1, w)}.${ext}`, bytes: new Uint8Array(await blob.arrayBuffer()), type: blob.type });
            page.cleanup();
            c.width = c.height = 0;
          }
          return outs;
        } finally {
          pdf.destroy();
        }
      },
    },

    // ---------------------------------------------------------------- THÔNG TIN
    {
      id: 'meta', group: 'Khác', icon: '🏷️', name: 'Thông tin tài liệu',
      desc: 'Xem và sửa tiêu đề, tác giả, chủ đề, từ khoá của tệp PDF.',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: [
        { key: 'title', type: 'text', label: 'Tiêu đề' },
        { key: 'author', type: 'text', label: 'Tác giả' },
        { key: 'subject', type: 'text', label: 'Chủ đề' },
        { key: 'keywords', type: 'text', label: 'Từ khoá', placeholder: 'cách nhau bởi dấu phẩy' },
        { key: 'creator', type: 'text', label: 'Ứng dụng tạo' },
      ],
      async onFiles(entries, form, extra) {
        const e = entries[0];
        extra.replaceChildren();
        if (!e) return;
        await e.ready;
        if (e.error) return;
        try {
          const d = await M.openPdfLib(e.bytes, e.name);
          form.set('title', d.getTitle() || '');
          form.set('author', d.getAuthor() || '');
          form.set('subject', d.getSubject() || '');
          form.set('keywords', d.getKeywords() || '');
          form.set('creator', d.getCreator() || '');
          const fmt = (x) => (x ? x.toLocaleString('vi-VN') : '—');
          const p0 = d.getPage(0).getSize();
          extra.append(el('dl', { class: 'meta-list' },
            el('dt', {}, 'Số trang'), el('dd', {}, d.getPageCount()),
            el('dt', {}, 'Khổ trang 1'), el('dd', {}, `${(p0.width / 72 * 25.4).toFixed(0)} × ${(p0.height / 72 * 25.4).toFixed(0)} mm`),
            el('dt', {}, 'Phần mềm tạo PDF'), el('dd', {}, d.getProducer() || '—'),
            el('dt', {}, 'Ngày tạo'), el('dd', {}, fmt(d.getCreationDate())),
            el('dt', {}, 'Ngày sửa'), el('dd', {}, fmt(d.getModificationDate())),
            el('dt', {}, 'Kích thước'), el('dd', {}, M.formatBytes(e.size))));
        } catch (err) {
          extra.append(el('p', { class: 'err' }, err.message));
        }
      },
      async run({ files, opt }) {
        const e = files.file[0];
        const doc = await M.openPdfLib(e.bytes, e.name);
        doc.setTitle(opt.title || '');
        doc.setAuthor(opt.author || '');
        doc.setSubject(opt.subject || '');
        doc.setKeywords(String(opt.keywords || '').split(',').map((s) => s.trim()).filter(Boolean));
        doc.setCreator(opt.creator || '');
        return [await pdfOut(doc, `${M.baseName(e.name)}.pdf`)];
      },
    },
  ];

  function ensurePdf(name) {
    name = M.safeName(name);
    return /\.pdf$/i.test(name) ? name : name + '.pdf';
  }

  // =====================================================================
  // Dựng bảng điều khiển cho từng công cụ
  // =====================================================================
  function buildPanel(tool) {
    const panel = el('section', { class: 'panel tool-panel', id: 'panel-' + tool.id, 'data-panel': tool.id });
    const head = el('header', { class: 'tool-head' },
      el('div', { class: 'tool-icon' }, tool.icon),
      el('div', {}, el('h1', {}, tool.name), el('p', { class: 'muted' }, tool.desc)));
    panel.appendChild(head);

    const grid = el('div', { class: 'tool-grid' + (tool.custom ? ' wide' : '') });
    panel.appendChild(grid);

    // 1. Tệp đầu vào
    const inCard = el('div', { class: 'card' }, el('h3', {}, el('span', { class: 'step' }, '1'), tool.inputs[0].kind === 'image' ? 'Chọn ảnh' : (tool.inputs.length > 1 || tool.inputs[0].multiple ? 'Chọn các tệp' : 'Chọn tệp')));
    const lists = {};
    const formHolder = {};
    const ctxExtra = {};
    const extra = el('div', { class: 'extra' });
    tool.inputs.forEach((inp) => {
      lists[inp.key] = createFileList({
        ...inp,
        onChange: (entries) => {
          if (tool.onFiles) tool.onFiles(entries, formHolder.form, extra);
          if (ctxExtra.onFilesChanged) ctxExtra.onFilesChanged(entries);
          clearResults();
        },
      });
      inCard.appendChild(lists[inp.key].root);
    });
    if (tool.inputs[0].rangeField) {
      inCard.appendChild(el('p', { class: 'hint muted small', html: 'Ô bên phải mỗi tệp: khoảng trang muốn lấy (để trống = tất cả). ' + RANGE_HINT }));
    }
    grid.appendChild(inCard);

    // 2. Tuỳ chọn
    let form = { values: () => ({}), set() {} };
    if (tool.fields.length) {
      const optBody = el('div', { class: 'form' });
      const optCard = el('div', { class: 'card' }, el('h3', {}, el('span', { class: 'step' }, '2'), 'Tuỳ chọn'), optBody, extra);
      grid.appendChild(optCard);
      form = buildForm(optBody, tool.fields);
    }
    formHolder.form = form;

    // 3. Thực hiện
    const runBtn = el('button', { class: 'btn primary big', type: 'button' }, '▶ ', tool.runLabel || 'Thực hiện');
    const progress = el('div', { class: 'progress', hidden: true }, el('div', { class: 'bar' }), el('span', { class: 'ptext small' }));
    const results = el('div', { class: 'results' });
    const runCard = el('div', { class: 'card run-card' },
      el('h3', {}, el('span', { class: 'step' }, tool.fields.length ? '3' : '2'), 'Thực hiện'),
      runBtn, progress, results);

    if (tool.custom) {
      tool.custom({ panel, grid, lists, runCard, runBtn, ctx: ctxExtra });
    }
    grid.appendChild(runCard);

    function setProgress(text, frac) {
      progress.hidden = false;
      progress.querySelector('.ptext').textContent = text || '';
      progress.querySelector('.bar').style.width = Math.round((frac || 0) * 100) + '%';
    }

    function clearResults() { results.replaceChildren(); }

    runBtn.addEventListener('click', async () => {
      clearResults();
      const files = {};
      try {
        for (const inp of tool.inputs) {
          const l = lists[inp.key];
          if (!l.entries.length) throw new Error(inp.label ? `Vui lòng chọn ${inp.label.split('(')[0].trim().toLowerCase()}` : (inp.kind === 'image' ? 'Vui lòng chọn ảnh' : 'Vui lòng chọn tệp PDF'));
          if (inp.min && l.entries.length < inp.min) throw new Error(`Cần ít nhất ${inp.min} tệp`);
          await l.ready();
          const bad = l.entries.find((e) => e.error && inp.kind === 'pdf');
          if (bad) throw new Error(`${bad.name}: ${bad.error}`);
          files[inp.key] = l.entries;
        }
      } catch (e) {
        M.toast(e.message, 'error');
        return;
      }
      runBtn.disabled = true;
      setProgress('Đang xử lý…', 0);
      const t0 = performance.now();
      try {
        const run = tool.custom ? ctxExtra.run : tool.run;
        const outs = await run({ files, opt: form.values(), progress: setProgress });
        setProgress(`Xong sau ${((performance.now() - t0) / 1000).toFixed(1)} giây`, 1);
        showResults(outs, tool);
      } catch (e) {
        console.error(e);
        progress.hidden = true;
        M.toast(e.message || String(e), 'error', 6000);
      } finally {
        runBtn.disabled = false;
      }
    });

    function showResults(outs, t) {
      if (!outs || !outs.length) return;
      const items = outs.map((o) => el('li', { class: 'result' },
        el('span', { class: 'r-icon' }, /pdf/.test(o.type) ? '📄' : /\.docx$/i.test(o.name) ? '📝' : /\.xlsx$/i.test(o.name) ? '📊' : '🖼️'),
        el('div', { class: 'r-info' }, el('div', { class: 'f-name', title: o.name }, o.name), el('div', { class: 'muted small' }, M.formatBytes(o.bytes.length))),
        /pdf/.test(o.type) ? el('button', { class: 'btn small ghost', type: 'button', title: 'Mở trong trình đọc', onclick: () => {
          M.app.show('viewer');
          M.viewer.openBytes(o.bytes, o.name);
        } }, '👁 Xem') : null,
        el('button', { class: 'btn small', type: 'button', onclick: () => M.downloadBytes(o.bytes, o.name, o.type) }, '⤓ Tải về')));
      const head = el('div', { class: 'results-head' }, el('strong', {}, outs.length > 1 ? `✅ Đã tạo ${outs.length} tệp` : '✅ Hoàn tất'));
      if (outs.length > 1) {
        const zipName = `${t.id}_${new Date().toISOString().slice(0, 10)}.zip`;
        head.append(el('button', { class: 'btn primary small', type: 'button', onclick: async (ev) => {
          ev.target.disabled = true;
          try { await M.downloadZip(outs, zipName); } finally { ev.target.disabled = false; }
        } }, '⤓ Tải tất cả (.zip)'));
      }
      results.replaceChildren(head, el('ul', { class: 'result-list' }, items));
      if (outs.length === 1) M.downloadBytes(outs[0].bytes, outs[0].name, outs[0].type);
    }

    panel._onShow = () => {
      Object.values(lists).forEach((l) => l.refreshSuggest());
      if (ctxExtra.onShow) ctxExtra.onShow();
    };
    return panel;
  }

  // =====================================================================
  // Sắp xếp trang trực quan
  // =====================================================================
  function setupOrganizer({ grid, lists, runCard, ctx }) {
    const list = lists.file;
    const state = { items: [], src: null, pdf: null, token: 0 };
    let selected = new Set();
    let dragKey = null;
    let key = 0;

    const toolbar = el('div', { class: 'org-toolbar' },
      btn('☑ Chọn tất cả', () => { selected = new Set(state.items.map((i) => i.key)); paint(); }),
      btn('☐ Bỏ chọn', () => { selected.clear(); paint(); }),
      el('span', { class: 'sep' }),
      btn('↺ Xoay trái', () => rotateSel(-90)),
      btn('↻ Xoay phải', () => rotateSel(90)),
      btn('⧉ Nhân bản', duplicateSel),
      btn('＋ Trang trắng', insertBlank),
      btn('🗑 Xoá', deleteSel, 'danger'),
      el('span', { class: 'sep' }),
      btn('⇅ Đảo ngược', () => { state.items.reverse(); paint(); }),
      btn('↺ Khôi phục', () => load(true)));
    const info = el('div', { class: 'muted small org-info' });
    const gridEl = el('div', { class: 'org-grid' });
    const card = el('div', { class: 'card org-card' },
      el('h3', {}, el('span', { class: 'step' }, '2'), 'Sắp xếp trang ',
        el('small', { class: 'muted' }, '(bấm để chọn, Ctrl/Shift để chọn nhiều, kéo thả để đổi chỗ)')),
      toolbar, info, gridEl);
    grid.appendChild(card);
    runCard.querySelector('.step').textContent = '3';
    runCard.querySelector('button').lastChild.textContent = 'Lưu PDF mới';

    function btn(label, fn, cls = '') { return el('button', { class: 'btn small ghost ' + cls, type: 'button', onclick: fn }, label); }

    async function load(reset) {
      const e = list.entries[0];
      const token = ++state.token;
      if (state.pdf) { state.pdf.destroy(); state.pdf = null; }
      state.items = [];
      selected.clear();
      if (!e) { paint(); return; }
      if (!reset) info.textContent = 'Đang tải trang…';
      await e.ready;
      if (token !== state.token || e.error) { paint(); return; }
      try {
        state.pdf = await M.openPdfJsInteractive(e.bytes, e.name);
      } catch (err) { M.toast(err.message, 'error'); paint(); return; }
      if (token !== state.token) return;
      state.items = M.range(0, state.pdf.numPages - 1).map((i) => ({ key: ++key, src: i, rot: 0, thumb: null }));
      paint();
    }

    const thumbObs = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const it = state.items.find((x) => x.key === +en.target.dataset.key);
        if (!it || it.thumb || it.blank || it.loading) continue;
        it.loading = true;
        const pdf = state.pdf;
        thumbQueue(async () => {
          if (pdf !== state.pdf) return;
          try {
            const c = await M.renderThumb(pdf, it.src + 1, 120);
            if (pdf !== state.pdf) return;
            // dùng chung ảnh cho các bản sao của cùng một trang
            state.items.filter((x) => x.src === it.src && !x.blank).forEach((x) => { x.thumb = c; });
            paint();
          } catch (_) { it.loading = false; }
        });
      }
    }, { rootMargin: '300px' });

    function paint() {
      thumbObs.disconnect();
      const n = state.items.length;
      info.textContent = n ? `${n} trang · đã chọn ${selected.size}` : 'Chọn một tệp PDF ở bước 1 để bắt đầu.';
      gridEl.replaceChildren(...state.items.map((it, idx) => {
        let img;
        if (it.blank) img = el('div', { class: 'blank-page' }, 'Trang trắng');
        else if (it.thumb) {
          img = document.createElement('img');
          img.src = it.thumbUrl || (it.thumbUrl = it.thumb.toDataURL('image/png'));
          state.items.filter((x) => x.thumb === it.thumb).forEach((x) => { x.thumbUrl = img.src; });
        } else img = el('div', { class: 'thumb-ph' }, '…');
        const cardEl = el('div', {
          class: 'org-page' + (selected.has(it.key) ? ' sel' : ''), draggable: 'true', 'data-key': it.key,
          title: it.blank ? 'Trang trắng' : `Trang gốc ${it.src + 1}`,
        },
        el('div', { class: 'org-img' }, el('div', { class: 'rot', style: { transform: `rotate(${it.rot}deg)` } }, img)),
        el('div', { class: 'org-label' }, el('span', {}, idx + 1), it.blank ? null : el('small', { class: 'muted' }, `(gốc ${it.src + 1})`)),
        el('div', { class: 'org-actions' },
          el('button', { class: 'icon-btn small', type: 'button', title: 'Xoay trái', onclick: (ev) => { ev.stopPropagation(); it.rot = (it.rot + 270) % 360; paint(); } }, '↺'),
          el('button', { class: 'icon-btn small', type: 'button', title: 'Xoay phải', onclick: (ev) => { ev.stopPropagation(); it.rot = (it.rot + 90) % 360; paint(); } }, '↻'),
          el('button', { class: 'icon-btn small', type: 'button', title: 'Xoá trang', onclick: (ev) => { ev.stopPropagation(); state.items.splice(state.items.indexOf(it), 1); selected.delete(it.key); paint(); } }, '✕')));
        cardEl.addEventListener('click', (ev) => select(it, ev));
        cardEl.addEventListener('dragstart', (ev) => {
          dragKey = it.key;
          if (!selected.has(it.key)) { selected = new Set([it.key]); cardEl.classList.add('sel'); }
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', String(it.key));
        });
        cardEl.addEventListener('dragend', () => { dragKey = null; gridEl.querySelectorAll('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after')); });
        cardEl.addEventListener('dragover', (ev) => {
          if (dragKey == null) return;
          ev.preventDefault();
          const r = cardEl.getBoundingClientRect();
          const after = ev.clientX > r.left + r.width / 2;
          cardEl.classList.toggle('drop-after', after);
          cardEl.classList.toggle('drop-before', !after);
        });
        cardEl.addEventListener('dragleave', () => cardEl.classList.remove('drop-before', 'drop-after'));
        cardEl.addEventListener('drop', (ev) => {
          if (dragKey == null) return;
          ev.preventDefault();
          const after = cardEl.classList.contains('drop-after');
          cardEl.classList.remove('drop-before', 'drop-after');
          if (selected.has(it.key)) return;
          const moving = state.items.filter((x) => selected.has(x.key));
          const rest = state.items.filter((x) => !selected.has(x.key));
          let at = rest.indexOf(it) + (after ? 1 : 0);
          rest.splice(at, 0, ...moving);
          state.items = rest;
          paint();
        });
        if (!it.thumb && !it.blank) thumbObs.observe(cardEl);
        return cardEl;
      }));
    }

    let lastClicked = null;
    function select(it, ev) {
      if (ev.shiftKey && lastClicked != null) {
        const a = state.items.findIndex((x) => x.key === lastClicked);
        const b = state.items.indexOf(it);
        const [lo, hi] = a < b ? [a, b] : [b, a];
        if (!(ev.ctrlKey || ev.metaKey)) selected.clear();
        for (let i = lo; i <= hi; i++) selected.add(state.items[i].key);
      } else if (ev.ctrlKey || ev.metaKey) {
        if (selected.has(it.key)) selected.delete(it.key); else selected.add(it.key);
        lastClicked = it.key;
      } else {
        if (selected.size === 1 && selected.has(it.key)) selected.clear(); else selected = new Set([it.key]);
        lastClicked = it.key;
      }
      paint();
    }

    function needSel() {
      if (!selected.size) { M.toast('Hãy chọn ít nhất một trang', 'warn'); return false; }
      return true;
    }
    function rotateSel(d) {
      if (!needSel()) return;
      state.items.forEach((it) => { if (selected.has(it.key)) it.rot = (it.rot + d + 360) % 360; });
      paint();
    }
    function deleteSel() {
      if (!needSel()) return;
      state.items = state.items.filter((it) => !selected.has(it.key));
      selected.clear();
      paint();
    }
    function duplicateSel() {
      if (!needSel()) return;
      const out = [];
      state.items.forEach((it) => {
        out.push(it);
        if (selected.has(it.key)) out.push({ ...it, key: ++key });
      });
      state.items = out;
      paint();
    }
    function insertBlank() {
      if (!state.items.length) return;
      let at = state.items.length;
      if (selected.size) {
        const idxs = state.items.map((x, i) => (selected.has(x.key) ? i : -1)).filter((i) => i >= 0);
        at = Math.max(...idxs) + 1;
      }
      const ref = state.items[Math.max(0, at - 1)];
      state.items.splice(at, 0, { key: ++key, blank: true, rot: 0, like: ref.blank ? ref.like : ref.src });
      paint();
    }

    ctx.onFilesChanged = () => load(false);

    ctx.run = async ({ files }) => {
      const e = files.file[0];
      if (!state.items.length) throw new Error('Không còn trang nào để lưu');
      const src = await M.openPdfLib(e.bytes, e.name);
      const out = await PDFDocument.create();
      const nonBlank = state.items.filter((x) => !x.blank);
      const copied = await out.copyPages(src, nonBlank.map((x) => x.src));
      let ci = 0;
      for (const it of state.items) {
        if (it.blank) {
          const { width, height } = src.getPage(it.like || 0).getSize();
          const p = out.addPage([width, height]);
          if (it.rot) p.setRotation(degrees(it.rot));
        } else {
          const p = out.addPage(copied[ci++]);
          if (it.rot) p.setRotation(degrees((p.getRotation().angle + it.rot) % 360));
        }
      }
      copyInfo(src, out);
      return [await pdfOut(out, `${M.baseName(e.name)}_da-sap-xep.pdf`)];
    };

    paint();
  }

  M.tools = { TOOLS, buildPanel, createFileList };
})();
