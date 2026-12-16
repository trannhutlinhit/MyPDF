/* MyPDF – chuyển PDF sang Word (.docx) / Excel (.xlsx).
 *
 * Hai bộ máy:
 *  1. "Trên máy": phân tích bố cục từ lớp chữ của PDF (pdf.js) – dòng, đoạn, căn lề,
 *     thụt đầu dòng, giãn dòng, kiểu chữ, màu chữ, bảng có kẻ khung (gộp ô), bảng không
 *     khung, hình ảnh; tự sửa font tiếng Việt cũ (TCVN3/ABC, VNI); bản scan được nhận
 *     dạng chữ bằng Tesseract (OCR tiếng Việt, chạy offline).
 *  2. "AI Claude": gửi từng trang tới Claude (khóa API của người dùng) để dựng lại cấu
 *     trúc tài liệu; dùng khi bản scan mờ, bố cục phức tạp.
 */
(function () {
  'use strict';
  const M = window.MyPDF;
  const { el } = M;
  const pdfjsLib = window.pdfjsLib;
  const { Util, OPS } = pdfjsLib;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const median = (arr) => { if (!arr.length) return 0; const s = arr.slice().sort((a, b) => a - b); return s[s.length >> 1]; };
  const round2 = (v) => Math.round(v * 2) / 2;

  // =====================================================================
  // 1. Font tiếng Việt cũ: TCVN3 (ABC) và VNI → Unicode
  // =====================================================================
  const TCVN3 = {
    '¸': 'á', 'µ': 'à', '¶': 'ả', '·': 'ã', '¹': 'ạ',
    '¨': 'ă', '¾': 'ắ', '»': 'ằ', '¼': 'ẳ', '½': 'ẵ', 'Æ': 'ặ',
    '©': 'â', 'Ê': 'ấ', 'Ç': 'ầ', 'È': 'ẩ', 'É': 'ẫ', 'Ë': 'ậ',
    '®': 'đ',
    'Ð': 'é', 'Ì': 'è', 'Î': 'ẻ', 'Ï': 'ẽ', 'Ñ': 'ẹ',
    'ª': 'ê', 'Õ': 'ế', 'Ò': 'ề', 'Ó': 'ể', 'Ô': 'ễ', 'Ö': 'ệ',
    'Ý': 'í', '×': 'ì', 'Ø': 'ỉ', 'Ü': 'ĩ', 'Þ': 'ị',
    'ã': 'ó', 'ß': 'ò', 'á': 'ỏ', 'â': 'õ', 'ä': 'ọ',
    '«': 'ô', 'è': 'ố', 'å': 'ồ', 'æ': 'ổ', 'ç': 'ỗ', 'é': 'ộ',
    '¬': 'ơ', 'í': 'ớ', 'ê': 'ờ', 'ë': 'ở', 'ì': 'ỡ', 'î': 'ợ',
    'ó': 'ú', 'ï': 'ù', 'ñ': 'ủ', 'ò': 'ũ', 'ô': 'ụ',
    '­': 'ư', 'ø': 'ứ', 'õ': 'ừ', 'ö': 'ử', '÷': 'ữ', 'ù': 'ự',
    'ý': 'ý', 'ú': 'ỳ', 'û': 'ỷ', 'ü': 'ỹ', 'þ': 'ỵ',
    '¡': 'Ă', '¢': 'Â', '£': 'Ê', '¤': 'Ô', '¥': 'Ơ', '¦': 'Ư', '§': 'Đ',
  };
  const VNI_COMB = {
    'ù': '́', 'ø': '̀', 'û': '̉', 'õ': '̃', 'ï': '̣',
    'Ù': '́', 'Ø': '̀', 'Û': '̉', 'Õ': '̃', 'Ï': '̣',
    'â': '̂', 'á': '̂́', 'à': '̂̀', 'å': '̂̉', 'ã': '̂̃', 'ä': '̣̂',
    'Â': '̂', 'Á': '̂́', 'À': '̂̀', 'Å': '̂̉', 'Ã': '̂̃', 'Ä': '̣̂',
    'ê': '̆', 'é': '̆́', 'è': '̆̀', 'ú': '̆̉', 'ü': '̆̃', 'ë': '̣̆',
    'Ê': '̆', 'É': '̆́', 'È': '̆̀', 'Ú': '̆̉', 'Ü': '̆̃', 'Ë': '̣̆',
  };
  const VNI_CHAR = {
    'ñ': 'đ', 'Ñ': 'Đ', 'ô': 'ơ', 'Ô': 'Ơ', 'ö': 'ư', 'Ö': 'Ư',
    'í': 'í', 'Í': 'Í', 'ì': 'ì', 'Ì': 'Ì', 'æ': 'ỉ', 'Æ': 'Ỉ', 'ó': 'ĩ', 'Ó': 'Ĩ', 'ò': 'ị', 'Ò': 'Ị',
  };
  const VN_UNICODE = /[ĂăĐđĨĩŨũƠơƯưẠ-ỹ]/;

  // Ký tự vùng riêng (font "symbolic" ánh xạ mã 0xF0xx) → mã gốc
  const unPua = (s) => s.replace(/[-]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xF000));

  // Phụ âm đầu tiếng Việt: "Tr-ờng" → "Trường", "n-ớc" → "nước", "-u tiên" → "ưu tiên"
  const TCVN_U = /(^|[^\p{L}\p{N}])(ngh|ng|nh|ch|tr|th|ph|kh|gh|gi|qu|[bcdđghklmnprstvx])?-(?=(\p{Ll})|[^\p{L}\p{N}-]|$)/giu;
  function decodeTCVN3(s, upper) {
    let out = '';
    for (const ch of unPua(s)) out += TCVN3[ch] || ch;
    out = out.replace(TCVN_U, (all, pre, cons, next) => {
      if (!cons && !next) return all; // " - " là gạch nối thật
      const u = cons && cons === cons.toUpperCase() && cons !== cons.toLowerCase() ? 'Ư' : 'ư';
      return pre + (cons || '') + u;
    });
    return upper ? out.toLocaleUpperCase('vi') : out;
  }

  function decodeVNI(s) {
    let out = '';
    for (const ch of unPua(s)) {
      if (VNI_CHAR[ch]) out += VNI_CHAR[ch];
      else if (VNI_COMB[ch] && /[A-Za-zĐđƠơƯư]$/.test(out.normalize('NFD').replace(/[̀-ͯ]+$/, ''))) out += VNI_COMB[ch];
      else out += ch;
    }
    return out.normalize('NFC');
  }

  /** Xác định bảng mã theo tên font. */
  function legacyByName(rawName) {
    const n = String(rawName || '').replace(/^[A-Z]{6}\+/, '');
    const fam = n.split(/[,]/)[0].replace(/[-_](Bold|Italic|BoldItalic|Regular|Normal)$/i, '');
    if (/^\.?Vn[A-Z]/.test(fam) || /^\.Vn/i.test(fam)) return { kind: 'tcvn3', upper: /H$/.test(fam) && fam.length > 4 };
    if (/^VNI[-_ ]/i.test(fam)) return { kind: 'vni', upper: false };
    return null;
  }

  /** Đoán bảng mã khi tên font không cho biết (dựa trên thống kê ký tự). */
  function legacyByText(text) {
    if (VN_UNICODE.test(text)) return null;
    const words = text.split(/\s+/).filter((w) => /[A-Za-z¡-ÿ]/.test(w));
    if (words.length < 3) return null;
    // TCVN3 dùng các mã A1–BF mà VNI không dùng
    const tcWords = words.filter((w) => /[¡-¾]/.test(w) || /[bcdghklmnpqrstvx][Æ-þ]/i.test(w)).length;
    const vniWords = words.filter((w) => /[aeiouyAEIOUY][ùøûõïâáàåãäêéèúüëÙØÛÕÏÂÁÀÅÃÄÊÉÈÚÜË]/.test(w) || /[ñÑöÖ]/.test(w)).length;
    const hasLow = /[¡-¾]/.test(text);
    if (hasLow && tcWords >= 2 && tcWords / words.length >= 0.12) return { kind: 'tcvn3', upper: false };
    if (!hasLow && vniWords >= 2 && vniWords / words.length >= 0.12) return { kind: 'vni', upper: false };
    if (tcWords >= 2 && tcWords / words.length >= 0.2) return { kind: 'tcvn3', upper: false };
    return null;
  }

  function decodeLegacy(s, lk) {
    if (!lk) return s;
    return lk.kind === 'vni' ? decodeVNI(s) : decodeTCVN3(s, lk.upper);
  }

  // =====================================================================
  // 2. Tên font PDF → tên font Word
  // =====================================================================
  const FONT_TABLE = [
    [/timesnewroman|^times|timesroman|nimbusrom|liberationserif|tinos|^tnr/, 'Times New Roman'],
    [/arialnarrow/, 'Arial Narrow'],
    [/arial|helvetica|liberationsans|nimbussans|arimo/, 'Arial'],
    [/calibri|carlito/, 'Calibri'], [/cambria|caladea/, 'Cambria'], [/tahoma/, 'Tahoma'], [/verdana/, 'Verdana'],
    [/couriernew|courier|liberationmono|cousine/, 'Courier New'], [/georgia/, 'Georgia'], [/segoeui/, 'Segoe UI'],
    [/garamond/, 'Garamond'], [/bookantiqua|palatino/, 'Book Antiqua'], [/centurygothic/, 'Century Gothic'],
    [/symbol/, 'Symbol'], [/wingdings/, 'Wingdings'], [/roboto/, 'Roboto'], [/opensans/, 'Open Sans'],
    [/notoserif/, 'Noto Serif'], [/notosans/, 'Noto Sans'], [/dejavusans/, 'DejaVu Sans'], [/dejavuserif/, 'DejaVu Serif'],
    [/consolas/, 'Consolas'], [/candara/, 'Candara'], [/trebuchet/, 'Trebuchet MS'], [/comicsans/, 'Comic Sans MS'],
  ];
  function wordFont(rawName, fallbackFamily) {
    const n = String(rawName || '').replace(/^[A-Z]{6}\+/, '');
    const low = n.toLowerCase().replace(/[\s_-]/g, '');
    if (/^\.?vn/.test(low) || /^vni/.test(low)) return /arial|helv|swiss|univers|avant|sans/.test(low) ? 'Arial' : 'Times New Roman';
    for (const [re, name] of FONT_TABLE) if (re.test(low)) return name;
    let f = n.replace(/[,-](bold|italic|oblique|regular|roman|medium|light|semibold|black|heavy|book|demi|bd|it|bi|normal).*$/i, '')
      .replace(/(PS)?MT$/, '').replace(/PS$/, '');
    const generic = fallbackFamily === 'sans-serif' ? 'Arial' : fallbackFamily === 'monospace' ? 'Courier New' : 'Times New Roman';
    if (!f || f.length < 3 || /^(g_|f\d|t\d|tt\d|font|c\d|ff\d|[A-Z]\d+$|cid)/i.test(f)) return generic;
    return f.replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  }

  // =====================================================================
  // 3. Đồ hoạ trang: đường kẻ, hình ảnh, nền màu
  // =====================================================================
  function toRgb(a) {
    if (!a) return [0, 0, 0];
    if (typeof a[0] === 'string') {
      const h = a[0].replace('#', '');
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    return [a[0] | 0, a[1] | 0, a[2] | 0];
  }
  const isWhite = (c) => c[0] > 235 && c[1] > 235 && c[2] > 235;
  const hex = (c) => c.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase();

  function parseGraphics(opList, vp) {
    const { fnArray, argsArray } = opList;
    let ctm = [1, 0, 0, 1, 0, 0];
    let strokeC = [0, 0, 0], fillC = [0, 0, 0], lw = 1;
    const stack = [];
    const hs = [], vs = [], images = [], fills = [];
    let pending = null;
    const full = () => Util.transform(vp.transform, ctm);
    const pt = (m, x, y) => Util.applyTransform([x, y], m);

    function buildPath(ops, args) {
      const m = full();
      const subs = [];
      let cur = null, j = 0;
      for (const op of ops) {
        switch (op) {
          case OPS.rectangle: {
            const [x, y, w, h] = [args[j++], args[j++], args[j++], args[j++]];
            subs.push({ pts: [pt(m, x, y), pt(m, x + w, y), pt(m, x + w, y + h), pt(m, x, y + h)], closed: true, rect: true });
            cur = null;
            break;
          }
          case OPS.moveTo: cur = { pts: [pt(m, args[j++], args[j++])], closed: false }; subs.push(cur); break;
          case OPS.lineTo: { const p = pt(m, args[j++], args[j++]); if (cur) cur.pts.push(p); else { cur = { pts: [p] }; subs.push(cur); } break; }
          case OPS.curveTo: j += 6; if (cur) { cur.curved = true; } break;
          case OPS.curveTo2: case OPS.curveTo3: j += 4; if (cur) { cur.curved = true; } break;
          case OPS.closePath: if (cur) cur.closed = true; break;
          default: break;
        }
      }
      return { subs, scale: Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1 };
    }

    function seg(a, b, w) {
      const [x1, y1] = a, [x2, y2] = b;
      if (Math.abs(y1 - y2) < 1 && Math.abs(x1 - x2) > 2) hs.push({ y: (y1 + y2) / 2, x1: Math.min(x1, x2), x2: Math.max(x1, x2), w });
      else if (Math.abs(x1 - x2) < 1 && Math.abs(y1 - y2) > 2) vs.push({ x: (x1 + x2) / 2, y1: Math.min(y1, y2), y2: Math.max(y1, y2), w });
    }
    function bboxOf(pts) {
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    }
    function axisRect(s) {
      let pts = s.pts;
      if (pts.length === 5 && Math.abs(pts[0][0] - pts[4][0]) < 0.5 && Math.abs(pts[0][1] - pts[4][1]) < 0.5) pts = pts.slice(0, 4);
      if (s.rect || (pts.length === 4 && (s.closed || true))) {
        const ok = pts.every((p, i) => { const q = pts[(i + 1) % 4]; return Math.abs(p[0] - q[0]) < 0.6 || Math.abs(p[1] - q[1]) < 0.6; });
        if (ok) return bboxOf(pts);
      }
      return null;
    }
    function addStroke(path) {
      if (isWhite(strokeC)) return;
      const w = lw * path.scale;
      for (const s of path.subs) {
        if (s.curved) continue;
        const p = s.pts;
        for (let i = 0; i + 1 < p.length; i++) seg(p[i], p[i + 1], w);
        if ((s.closed || s.rect) && p.length > 2) seg(p[p.length - 1], p[0], w);
      }
    }
    function addFill(path) {
      if (isWhite(fillC)) return;
      for (const s of path.subs) {
        if (s.curved) continue;
        const b = axisRect(s);
        if (!b) continue;
        const w = b.x1 - b.x0, h = b.y1 - b.y0;
        if (h <= 3 && w > 3) hs.push({ y: (b.y0 + b.y1) / 2, x1: b.x0, x2: b.x1, w: h });
        else if (w <= 3 && h > 3) vs.push({ x: (b.x0 + b.x1) / 2, y1: b.y0, y2: b.y1, w });
        else if (w > 3 && h > 3) fills.push({ ...b, color: hex(fillC) });
      }
    }

    for (let i = 0; i < fnArray.length; i++) {
      const fn = fnArray[i], a = argsArray[i];
      switch (fn) {
        case OPS.save: stack.push([ctm, strokeC, fillC, lw]); break;
        case OPS.restore: if (stack.length) [ctm, strokeC, fillC, lw] = stack.pop(); break;
        case OPS.transform: ctm = Util.transform(ctm, a); break;
        case OPS.paintFormXObjectBegin:
          stack.push([ctm, strokeC, fillC, lw]);
          if (a && Array.isArray(a[0]) && a[0].length === 6) ctm = Util.transform(ctm, a[0]);
          break;
        case OPS.paintFormXObjectEnd: if (stack.length) [ctm, strokeC, fillC, lw] = stack.pop(); break;
        case OPS.setLineWidth: lw = a[0]; break;
        case OPS.setStrokeRGBColor: strokeC = toRgb(a); break;
        case OPS.setFillRGBColor: fillC = toRgb(a); break;
        case OPS.constructPath: pending = buildPath(a[0], a[1]); break;
        case OPS.stroke: case OPS.closeStroke: if (pending) addStroke(pending); pending = null; break;
        case OPS.fill: case OPS.eoFill: if (pending) addFill(pending); pending = null; break;
        case OPS.fillStroke: case OPS.eoFillStroke: case OPS.closeFillStroke: case OPS.closeEOFillStroke:
          if (pending) { addFill(pending); addStroke(pending); }
          pending = null;
          break;
        case OPS.endPath: pending = null; break;
        case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageXObjectRepeat: case OPS.paintJpegXObject: {
          const m = full();
          const b = bboxOf([pt(m, 0, 0), pt(m, 1, 0), pt(m, 0, 1), pt(m, 1, 1)]);
          if (b.x1 - b.x0 > 4 && b.y1 - b.y0 > 4) images.push(b);
          break;
        }
        default: break;
      }
    }
    return { hs, vs, images, fills };
  }

  function mergeH(segs, tol = 1.6) {
    const s = segs.slice().sort((a, b) => a.y - b.y || a.x1 - b.x1);
    const out = [];
    for (const g of s) {
      const last = out.find((o) => Math.abs(o.y - g.y) <= tol && g.x1 <= o.x2 + 2 && g.x2 >= o.x1 - 2);
      if (last) { last.x1 = Math.min(last.x1, g.x1); last.x2 = Math.max(last.x2, g.x2); last.w = Math.max(last.w, g.w); }
      else out.push({ ...g });
    }
    return out;
  }
  function mergeV(segs, tol = 1.6) {
    const s = segs.slice().sort((a, b) => a.x - b.x || a.y1 - b.y1);
    const out = [];
    for (const g of s) {
      const last = out.find((o) => Math.abs(o.x - g.x) <= tol && g.y1 <= o.y2 + 2 && g.y2 >= o.y1 - 2);
      if (last) { last.y1 = Math.min(last.y1, g.y1); last.y2 = Math.max(last.y2, g.y2); last.w = Math.max(last.w, g.w); }
      else out.push({ ...g });
    }
    return out;
  }

  /** Tìm đường kẻ thẳng trên ảnh quét (để nhận bảng trong bản scan). */
  function detectImageLines(img, S) {
    const { width: w, height: h, data } = img;
    const dark = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < w * h; i++, p += 4) dark[i] = (data[p] * 0.3 + data[p + 1] * 0.59 + data[p + 2] * 0.11) < 150 ? 1 : 0;
    const minH = Math.max(40, w * 0.04), minV = Math.max(30, h * 0.02);
    const runsH = [];
    for (let y = 0; y < h; y++) {
      let x = 0;
      const row = y * w;
      while (x < w) {
        if (!dark[row + x]) { x++; continue; }
        let e = x;
        // cho phép đứt quãng 2px
        while (e < w && (dark[row + e] || (e + 2 < w && (dark[row + e + 1] || dark[row + e + 2])))) e++;
        if (e - x >= minH) runsH.push({ y, x1: x, x2: e });
        x = e + 1;
      }
    }
    const runsV = [];
    for (let x = 0; x < w; x++) {
      let y = 0;
      while (y < h) {
        if (!dark[y * w + x]) { y++; continue; }
        let e = y;
        while (e < h && (dark[e * w + x] || (e + 2 < h && (dark[(e + 1) * w + x] || dark[(e + 2) * w + x])))) e++;
        if (e - y >= minV) runsV.push({ x, y1: y, y2: e });
        y = e + 1;
      }
    }
    // Gộp các dòng pixel liền kề thành một đường; bỏ vùng quá dày (ảnh, ô tô đậm)
    const hs = [];
    runsH.sort((a, b) => a.y - b.y);
    const openH = [];
    for (const r of runsH) {
      const o = openH.find((q) => r.y - q.yEnd <= 1 && r.x1 < q.x2 && r.x2 > q.x1);
      if (o) { o.yEnd = r.y; o.x1 = Math.min(o.x1, r.x1); o.x2 = Math.max(o.x2, r.x2); } else openH.push({ yStart: r.y, yEnd: r.y, x1: r.x1, x2: r.x2 });
    }
    for (const o of openH) if (o.yEnd - o.yStart <= Math.max(6, S * 2.5)) hs.push({ y: (o.yStart + o.yEnd) / 2 / S, x1: o.x1 / S, x2: o.x2 / S, w: (o.yEnd - o.yStart + 1) / S });
    const vs = [];
    runsV.sort((a, b) => a.x - b.x);
    const openV = [];
    for (const r of runsV) {
      const o = openV.find((q) => r.x - q.xEnd <= 1 && r.y1 < q.y2 && r.y2 > q.y1);
      if (o) { o.xEnd = r.x; o.y1 = Math.min(o.y1, r.y1); o.y2 = Math.max(o.y2, r.y2); } else openV.push({ xStart: r.x, xEnd: r.x, y1: r.y1, y2: r.y2 });
    }
    for (const o of openV) if (o.xEnd - o.xStart <= Math.max(6, S * 2.5)) vs.push({ x: (o.xStart + o.xEnd) / 2 / S, y1: o.y1 / S, y2: o.y2 / S, w: (o.xEnd - o.xStart + 1) / S });
    return { hs, vs };
  }

  // =====================================================================
  // 4. Bảng có kẻ khung
  // =====================================================================
  function cluster(vals, tol) {
    const s = vals.slice().sort((a, b) => a - b);
    const out = [];
    for (const v of s) {
      const last = out[out.length - 1];
      if (last && v - last.max <= tol) { last.sum += v; last.n++; last.max = v; } else out.push({ sum: v, n: 1, max: v });
    }
    return out.map((c) => c.sum / c.n);
  }

  function detectRuledTables(hsIn, vsIn) {
    const hs = mergeH(hsIn.filter((s) => s.x2 - s.x1 > 6));
    const vs = mergeV(vsIn.filter((s) => s.y2 - s.y1 > 6));
    const n = hs.length + vs.length;
    const parent = M.range(0, n - 1);
    const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
    const tol = 2.5;
    hs.forEach((h, i) => vs.forEach((v, j) => {
      if (v.x >= h.x1 - tol && v.x <= h.x2 + tol && h.y >= v.y1 - tol && h.y <= v.y2 + tol) parent[find(i)] = find(hs.length + j);
    }));
    const comps = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      if (!comps.has(r)) comps.set(r, { h: [], v: [] });
      if (i < hs.length) comps.get(r).h.push(hs[i]); else comps.get(r).v.push(vs[i - hs.length]);
    }
    const tables = [];
    for (const c of comps.values()) {
      if (c.h.length < 2 || c.v.length < 1) continue;
      const hx1 = Math.min(...c.h.map((s) => s.x1)), hx2 = Math.max(...c.h.map((s) => s.x2));
      const vy1 = Math.min(...c.v.map((s) => s.y1)), vy2 = Math.max(...c.v.map((s) => s.y2));
      const xs = cluster([...c.v.map((s) => s.x), hx1, hx2], 3);
      const ys = cluster([...c.h.map((s) => s.y), vy1, vy2], 3);
      if (xs.length < 2 || ys.length < 2) continue;
      const nr = ys.length - 1, nc = xs.length - 1;
      if (nr * nc < 2) continue; // một khung đơn lẻ: không coi là bảng
      if (xs[nc] - xs[0] < 20 || ys[nr] - ys[0] < 8) continue;
      const hasH = (y, xa, xb) => {
        const need = (xb - xa) * 0.6;
        let cov = 0;
        for (const s of c.h) if (Math.abs(s.y - y) <= 3) cov += Math.max(0, Math.min(xb, s.x2) - Math.max(xa, s.x1));
        return cov >= need;
      };
      const hasV = (x, ya, yb) => {
        const need = (yb - ya) * 0.6;
        let cov = 0;
        for (const s of c.v) if (Math.abs(s.x - x) <= 3) cov += Math.max(0, Math.min(yb, s.y2) - Math.max(ya, s.y1));
        return cov >= need;
      };
      // Gộp ô theo đường kẻ bị thiếu
      const id = (r, k) => r * nc + k;
      const up = M.range(0, nr * nc - 1);
      const f2 = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
      for (let r = 0; r < nr; r++) {
        for (let k = 0; k < nc; k++) {
          if (k + 1 < nc && !hasV(xs[k + 1], ys[r], ys[r + 1])) up[f2(id(r, k + 1))] = f2(id(r, k));
          if (r + 1 < nr && !hasH(ys[r + 1], xs[k], xs[k + 1])) up[f2(id(r + 1, k))] = f2(id(r, k));
        }
      }
      const groups = new Map();
      for (let r = 0; r < nr; r++) for (let k = 0; k < nc; k++) {
        const g = f2(id(r, k));
        if (!groups.has(g)) groups.set(g, { r0: r, r1: r, c0: k, c1: k, n: 0 });
        const G = groups.get(g);
        G.r0 = Math.min(G.r0, r); G.r1 = Math.max(G.r1, r); G.c0 = Math.min(G.c0, k); G.c1 = Math.max(G.c1, k); G.n++;
      }
      const owner = Array.from({ length: nr }, () => new Array(nc).fill(null));
      const cells = [];
      const sortedG = [...groups.values()].sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);
      for (const G of sortedG) {
        const rect = (G.r1 - G.r0 + 1) * (G.c1 - G.c0 + 1);
        let ok = rect === G.n;
        for (let r = G.r0; ok && r <= G.r1; r++) for (let k = G.c0; k <= G.c1; k++) if (owner[r][k]) ok = false;
        const parts = ok ? [G] : []; // nhóm không phải hình chữ nhật: tách thành từng ô
        if (!ok) for (let r = G.r0; r <= G.r1; r++) for (let k = G.c0; k <= G.c1; k++) if (!owner[r][k] && f2(id(r, k)) === f2(id(G.r0, G.c0))) parts.push({ r0: r, r1: r, c0: k, c1: k });
        for (const P of parts) {
          const cell = {
            r: P.r0, c: P.c0, rs: P.r1 - P.r0 + 1, cs: P.c1 - P.c0 + 1,
            x0: xs[P.c0], x1: xs[P.c1 + 1], y0: ys[P.r0], y1: ys[P.r1 + 1], items: [],
          };
          cell.borders = {
            top: hasH(ys[P.r0], cell.x0, cell.x1), bottom: hasH(ys[P.r1 + 1], cell.x0, cell.x1),
            left: hasV(xs[P.c0], cell.y0, cell.y1), right: hasV(xs[P.c1 + 1], cell.y0, cell.y1),
          };
          for (let r = P.r0; r <= P.r1; r++) for (let k = P.c0; k <= P.c1; k++) owner[r][k] = cell;
          cells.push(cell);
        }
      }
      tables.push({ kind: 'ruled', x0: xs[0], x1: xs[nc], y0: ys[0], y1: ys[nr], xs, ys, cells, owner, segs: c });
    }
    // Bỏ bảng nằm lồng trong bảng khác (giữ bảng ngoài)
    return tables.filter((t) => !tables.some((o) => o !== t && o.x0 <= t.x0 + 1 && o.x1 >= t.x1 - 1 && o.y0 <= t.y0 + 1 && o.y1 >= t.y1 - 1 && (o.x1 - o.x0) * (o.y1 - o.y0) > (t.x1 - t.x0) * (t.y1 - t.y0)));
  }

  function cellAt(t, x, y) {
    if (x < t.x0 || x > t.x1 || y < t.y0 || y > t.y1) return null;
    let c = 0, r = 0;
    while (c < t.xs.length - 2 && x > t.xs[c + 1]) c++;
    while (r < t.ys.length - 2 && y > t.ys[r + 1]) r++;
    return t.owner[r][c];
  }

  // =====================================================================
  // 5. Dòng, đoạn văn
  // =====================================================================
  const LIST_RE = /^\s*([-–—•+*·▪●○■□◦➢➤✓✔∗]|\(?\d{1,3}[.)]|\(?[a-zđ][.)]|[IVXLC]{1,5}\.|\d+\.\d+(\.\d+)*\.?)\s/i;

  function buildLines(items) {
    const sorted = items.slice().sort((a, b) => a.base - b.base || a.x0 - b.x0);
    const lines = [];
    for (const it of sorted) {
      let best = null, bestOv = 0;
      for (let k = lines.length - 1; k >= 0 && k >= lines.length - 8; k--) {
        const L = lines[k];
        const ov = Math.min(L.bottom, it.bottom) - Math.max(L.top, it.top);
        const hgt = Math.min(L.bottom - L.top, it.bottom - it.top);
        if (ov > 0.45 * hgt && Math.abs(L.base - it.base) < 0.7 * Math.max(L.size, it.size)) {
          if (ov > bestOv) { best = L; bestOv = ov; }
        }
      }
      if (best) {
        best.items.push(it);
        best.top = Math.min(best.top, it.top); best.bottom = Math.max(best.bottom, it.bottom);
        if (it.size > best.size * 0.8) best.baseVotes.push(it.base);
        best.size = Math.max(best.size, it.size);
      } else {
        lines.push({ items: [it], top: it.top, bottom: it.bottom, base: it.base, size: it.size, baseVotes: [it.base] });
      }
    }
    for (const L of lines) finishLine(L);
    return lines.sort((a, b) => a.base - b.base);
  }

  function finishLine(L) {
    L.items.sort((a, b) => a.x0 - b.x0);
    L.base = median(L.baseVotes);
    // kích cỡ chính của dòng = cỡ chữ chiếm nhiều ký tự nhất
    const bySize = new Map();
    for (const it of L.items) bySize.set(round2(it.size), (bySize.get(round2(it.size)) || 0) + it.str.length);
    L.size = [...bySize.entries()].sort((a, b) => b[1] - a[1])[0][0];
    // chỉ số trên
    for (const it of L.items) it.sup = it.size < L.size * 0.8 && L.base - it.base > it.size * 0.25;
    L.segs = [];
    let cur = null;
    for (const it of L.items) {
      if (cur && it.x0 - cur.x1 < Math.max(1.6 * L.size, 14) && it.x0 > cur.x0) { cur.items.push(it); cur.x1 = Math.max(cur.x1, it.x1); } else { cur = { items: [it], x0: it.x0, x1: it.x1 }; L.segs.push(cur); }
    }
    // bỏ khoảng trắng thừa ở mép
    for (const s of L.segs) {
      const t = s.items.filter((i) => i.str.trim());
      if (t.length) { s.x0 = Math.min(...t.map((i) => i.x0)); s.x1 = Math.max(...t.map((i) => i.x1)); }
    }
    L.segs = L.segs.filter((s) => s.items.some((i) => i.str.trim()));
    // cụm "mềm": tách ở khoảng trống ≥ 0,75 em (dùng để dò cột thẳng hàng qua nhiều dòng)
    L.soft = [];
    let sc = null;
    for (const it of L.items) {
      if (!it.str.trim()) continue;
      if (sc && it.x0 - sc.x1 < Math.max(0.75 * L.size, 6)) { sc.items.push(it); sc.x1 = Math.max(sc.x1, it.x1); } else { sc = { items: [it], x0: it.x0, x1: it.x1 }; L.soft.push(sc); }
    }
    L.x0 = L.segs.length ? L.segs[0].x0 : L.items[0].x0;
    L.x1 = L.segs.length ? L.segs[L.segs.length - 1].x1 : L.items[L.items.length - 1].x1;
    L.text = L.segs.map((s) => s.items.map((i) => i.str).join('')).join(' ');
    const letters = L.items.filter((i) => /[\p{L}\p{N}]/u.test(i.str));
    L.allBold = letters.length > 0 && letters.every((i) => i.bold);
  }

  /** Ghép các phần chữ thành các "run" có cùng kiểu. */
  function itemsToRuns(itemsSeq, lineSize, colorOf) {
    const runs = [];
    let prev = null;
    for (const entry of itemsSeq) {
      if (entry === '\t' || entry === ' ' || entry === '\n') {
        if (runs.length) runs[runs.length - 1].text += entry;
        prev = null;
        continue;
      }
      const it = entry;
      let text = it.str;
      if (prev) {
        const gap = it.x0 - prev.x1;
        if (gap > Math.min(it.size, prev.size) * 0.12 && !/\s$/.test(prev.str) && !/^\s/.test(text)) text = ' ' + text;
      }
      const style = {
        font: it.font, size: round2(it.sup ? lineSize : it.size), bold: !!it.bold, italic: !!it.italic,
        underline: !!it.underline, color: null, vertAlign: it.sup ? 'superscript' : null,
      };
      const col = colorOf ? colorOf(it) : null;
      // màu có thể khác nhau giữa các từ trong cùng một phần chữ
      const parts = Array.isArray(col) ? col.map((p, k) => ({ text: (k === 0 && text !== it.str ? ' ' : '') + p.text, color: p.color }))
        : [{ text, color: col }];
      for (const part of parts) {
        const st = { ...style, color: part.color };
        const last = runs[runs.length - 1];
        if (last && last.font === st.font && last.size === st.size && last.bold === st.bold && last.italic === st.italic &&
            last.underline === st.underline && last.color === st.color && last.vertAlign === st.vertAlign) last.text += part.text;
        else runs.push({ ...st, text: part.text });
      }
      prev = it;
    }
    // gọn khoảng trắng
    for (const r of runs) r.text = r.text.replace(/ {2,}/g, ' ');
    if (runs.length) { runs[0].text = runs[0].text.replace(/^\s+/, ''); runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, ''); }
    return runs.filter((r) => r.text);
  }

  function firstWordWidth(L) {
    const it = L.items.find((i) => i.str.trim());
    if (!it) return 0;
    const t = it.str.replace(/^\s+/, '');
    const m = t.match(/^\S+/);
    const n = m ? m[0].length : t.length;
    return (it.x1 - it.x0) * (n / Math.max(1, it.str.length));
  }

  function lineAlign(L, box) {
    const bw = box.x1 - box.x0;
    const lg = L.x0 - box.x0, rg = box.x1 - L.x1;
    const cx = (L.x0 + L.x1) / 2, bc = (box.x0 + box.x1) / 2;
    if (lg > 3 && rg > 3 && Math.abs(lg - rg) < Math.max(3.5, 0.02 * bw)) return 'center';
    if (lg < Math.max(0.02 * bw, 2.5) && rg < Math.max(0.035 * bw, 1.2 * L.size)) return 'full';
    if (rg < Math.max(0.015 * bw, 2.5) && lg > 0.2 * bw) return 'right';
    void cx; void bc;
    return 'left';
  }

  /** Nhóm các dòng (đã sắp theo chiều dọc) thành đoạn văn. */
  function linesToParagraphs(lines, box, pitchFor) {
    const paras = [];
    let P = null;
    const bw = box.x1 - box.x0;
    for (const L of lines) {
      L.align = lineAlign(L, box);
      if (P) {
        const A = P.lines[P.lines.length - 1];
        const sz = Math.max(A.size, L.size);
        const gap = L.base - A.base;
        const expected = P.lines.length >= 2 ? P.pitch : pitchFor(A.size);
        let brk = false;
        if (Math.abs(A.size - L.size) > Math.max(0.6, 0.06 * sz)) brk = true;
        else if (gap > expected * 1.2 + 0.8 || gap > 2.6 * sz) brk = true;
        else if (A.align !== L.align && A.align !== 'full' && L.align !== 'full') brk = true;
        else if (A.align === 'full' && L.align === 'center' && P.align0 !== 'center') brk = true;
        else if ((A.align === 'left' || A.align === 'full') && P.align0 !== 'center' && box.x1 - A.x1 > firstWordWidth(L) + 0.35 * A.size + 1) brk = true;
        else if (LIST_RE.test(L.text)) brk = true;
        else if (L.x0 > A.x0 + 0.8 * L.size && L.align !== 'center' && !(P.lines.length === 1 && LIST_RE.test(A.text))) brk = true;
        else if (A.allBold !== L.allBold) brk = true;
        else if (A.segs.length > 1 || L.segs.length > 1) brk = true;
        if (!brk) {
          P.lines.push(L);
          const gaps = [];
          for (let i = 1; i < P.lines.length; i++) gaps.push(P.lines[i].base - P.lines[i - 1].base);
          P.pitch = median(gaps);
          continue;
        }
      }
      P = { lines: [L], pitch: pitchFor(L.size), align0: L.align };
      paras.push(P);
    }
    for (const p of paras) finishParagraph(p, box);
    return paras;
  }

  function finishParagraph(P, box) {
    const ls = P.lines;
    const bw = box.x1 - box.x0;
    const aligns = ls.map((l) => l.align);
    const size = Math.max(...ls.map((l) => l.size));
    P.size = size;
    let align = 'left';
    if (aligns.every((a) => a === 'center' || a === 'full') && aligns.includes('center')) align = 'center';
    else if (aligns.every((a) => a === 'right')) align = 'right';
    else if (ls.length >= 2 && ls.slice(0, -1).every((l) => box.x1 - l.x1 < Math.max(0.6 * l.size, 0.012 * bw)) && ls.slice(0, -1).every((l) => l.align === 'full' || l.align === 'left')) align = 'both';
    else if (ls.length === 1 && aligns[0] === 'full') align = 'both';
    P.align = align;
    P.indLeft = 0; P.firstLine = 0; P.indRight = 0;
    if (align === 'left' || align === 'both') {
      const rest = ls.length >= 2 ? Math.min(...ls.slice(1).map((l) => l.x0)) : ls[0].x0;
      P.indLeft = Math.max(0, rest - box.x0);
      P.firstLine = ls[0].x0 - box.x0 - P.indLeft;
      if (Math.abs(P.indLeft) < 1.5) P.indLeft = 0;
      if (Math.abs(P.firstLine) < 1.5) P.firstLine = 0;
      if (P.firstLine < -P.indLeft) P.firstLine = -P.indLeft;
      // khối hẹp (vd. chữ ký bên phải) – giữ đúng bề rộng để không xuống dòng khác bản gốc
      const maxR = Math.max(...ls.map((l) => l.x1));
      if (ls.length >= 2 && box.x1 - maxR > 0.12 * bw) P.indRight = Math.max(0, box.x1 - maxR - 2);
    } else if (align === 'right') {
      const maxR = Math.max(...ls.map((l) => l.x1));
      P.indRight = Math.max(0, box.x1 - maxR - 0.5);
      if (P.indRight < 1.5) P.indRight = 0;
    } else if (align === 'center') {
      // căn giữa lệch khỏi tâm vùng (vd. "Nơi nhận" hay chữ ký ở nửa phải trang)
      const cx = ls.reduce((a, l) => a + (l.x0 + l.x1) / 2, 0) / ls.length;
      const off = cx - (box.x0 + box.x1) / 2;
      if (Math.abs(off) > Math.max(6, 0.04 * bw)) {
        const maxW = Math.max(...ls.map((l) => l.x1 - l.x0));
        if (bw - 2 * Math.abs(off) >= maxW + 4) {
          if (off > 0) P.indLeft = 2 * off; else P.indRight = -2 * off;
        } else {
          // không đủ chỗ để căn giữa lệch tâm → căn trái tại đúng vị trí
          P.align = 'left';
          P.indLeft = Math.max(0, Math.min(...ls.map((l) => l.x0)) - box.x0);
        }
      }
    }
    P.top = Math.min(...ls.map((l) => l.top));
    P.bottom = Math.max(...ls.map((l) => l.bottom));
    P.firstBase = ls[0].base;
    P.lastBase = ls[ls.length - 1].base;
    P.x0 = Math.min(...ls.map((l) => l.x0));
    P.x1 = Math.max(...ls.map((l) => l.x1));
  }

  function paragraphRuns(P, colorOf, box) {
    const seq = [];
    P.lines.forEach((L, li) => {
      if (li && !/[^\s]-$/.test(P.lines[li - 1].text)) seq.push(' ');
      L.segs.forEach((s, si) => {
        if (si) seq.push(box ? '\t' : ' ');
        seq.push(...s.items);
      });
    });
    const runs = itemsToRuns(seq, P.size, colorOf);
    // tab-stop cho dòng nhiều cụm chữ
    let tabs = null;
    if (box && P.lines.length === 1 && P.lines[0].segs.length > 1) {
      tabs = P.lines[0].segs.slice(1).map((s) => {
        const rightAligned = box && box.x1 - s.x1 < 3;
        return rightAligned ? { pos: s.x1 - box.x0, align: 'right' } : { pos: s.x0 - box.x0, align: 'left' };
      });
    }
    return { runs, tabs };
  }

  // Bảng không kẻ khung (các cột thẳng hàng, ví dụ tiêu đề hai cột của văn bản hành chính)
  function detectBorderlessTables(lines, pitchFor) {
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
      const L = lines[i];
      if (L.soft.length < 2) { i++; continue; }
      let gutters = gapsOf(L);
      const rows = [L];
      let multi = 1;
      let j = i + 1;
      while (j < lines.length && gutters.length) {
        const N = lines[j];
        const prev = rows[rows.length - 1];
        if (N.base - prev.base > Math.max(2.6 * Math.max(N.size, prev.size), pitchFor(prev.size) * 2.2)) break;
        const segFits = N.soft.every((s) => !gutters.some((g) => s.x0 < g[1] - 1 && s.x1 > g[0] + 1));
        if (N.soft.length >= 2) {
          const ng = [];
          for (const g of gutters) for (const h of gapsOf(N)) { const a = Math.max(g[0], h[0]), b = Math.min(g[1], h[1]); if (b - a >= 3) ng.push([a, b]); }
          if (!ng.length) break;
          // giữ các rãnh không bị chữ nào cắt ngang
          const kept = ng.filter((g) => rows.concat([N]).every((r) => r.soft.every((s) => !(s.x0 < g[1] - 1 && s.x1 > g[0] + 1))));
          if (!kept.length) break;
          gutters = kept;
          multi++;
        } else if (!segFits) break;
        rows.push(N);
        j++;
      }
      // bỏ các dòng một cụm ở cuối
      while (rows.length > 1 && rows[rows.length - 1].soft.length < 2) { rows.pop(); j--; }
      if (multi >= 2 && rows.length >= 2) {
        blocks.push({ kind: 'borderless', lines: rows, gutters: dedupeGutters(gutters) });
        i = j;
      } else i++;
    }
    return blocks;
  }
  function gapsOf(L) {
    const g = [];
    for (let k = 1; k < L.soft.length; k++) g.push([L.soft[k - 1].x1, L.soft[k].x0]);
    return g;
  }
  function dedupeGutters(gs) {
    const s = gs.slice().sort((a, b) => a[0] - b[0]);
    const out = [];
    for (const g of s) { const l = out[out.length - 1]; if (l && g[0] <= l[1]) l[1] = Math.max(l[1], g[1]); else out.push(g.slice()); }
    return out;
  }

  // =====================================================================
  // 6. Lấy màu chữ / nền từ ảnh trang
  // =====================================================================
  function makeSampler(img, S) {
    if (!img) return { ink: () => null, bg: () => null, hasColor: () => false };
    const { width: w, height: h, data } = img;
    const palette = [];
    function region(x0, y0, x1, y1) {
      const a = clamp(Math.floor(x0 * S), 0, w - 1), b = clamp(Math.floor(y0 * S), 0, h - 1);
      const c = clamp(Math.ceil(x1 * S), a + 1, w), d = clamp(Math.ceil(y1 * S), b + 1, h);
      return [a, b, c, d];
    }
    function mode(a, b, c, d, step) {
      const hist = new Map();
      let best = 0, bestK = 0;
      for (let y = b; y < d; y += step) for (let x = a; x < c; x += step) {
        const p = (y * w + x) * 4;
        const k = ((data[p] >> 4) << 8) | ((data[p + 1] >> 4) << 4) | (data[p + 2] >> 4);
        const v = (hist.get(k) || 0) + 1;
        hist.set(k, v);
        if (v > best) { best = v; bestK = k; }
      }
      // trung bình các điểm ảnh thuộc nhóm phổ biến nhất → màu chính xác hơn
      let r = 0, g = 0, bl = 0, n = 0;
      for (let y = b; y < d; y += step) for (let x = a; x < c; x += step) {
        const p = (y * w + x) * 4;
        if ((((data[p] >> 4) << 8) | ((data[p + 1] >> 4) << 4) | (data[p + 2] >> 4)) === bestK) { r += data[p]; g += data[p + 1]; bl += data[p + 2]; n++; }
      }
      return n ? [Math.round(r / n), Math.round(g / n), Math.round(bl / n)] : [((bestK >> 8) & 15) * 16 + 8, ((bestK >> 4) & 15) * 16 + 8, (bestK & 15) * 16 + 8];
    }
    return {
      ink(x0, y0, x1, y1) {
        const [a, b, c, d] = region(x0, y0, x1, y1);
        const area = (c - a) * (d - b);
        const step = area > 6000 ? Math.ceil(Math.sqrt(area / 6000)) : 1;
        const bg = mode(a, b, c, d, step);
        let maxD = 0;
        const px = [];
        for (let y = b; y < d; y += step) for (let x = a; x < c; x += step) {
          const p = (y * w + x) * 4;
          const dd = Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]);
          if (dd > 60) px.push([dd, data[p], data[p + 1], data[p + 2]]);
          if (dd > maxD) maxD = dd;
        }
        if (maxD < 120 || !px.length) return null;
        let r = 0, g = 0, bl = 0, n = 0;
        for (const q of px) if (q[0] >= maxD * 0.75) { r += q[1]; g += q[2]; bl += q[3]; n++; }
        r /= n; g /= n; bl /= n;
        const mx = Math.max(r, g, bl), mn = Math.min(r, g, bl);
        if (mx < 95 && mx - mn < 40) return null; // đen/xám đậm → màu tự động
        if (mx - mn < 30 && mx < 140) return null;
        // gom các màu gần nhau (do khử răng cưa) về một màu chung của trang
        for (const q of palette) if (Math.abs(q[0] - r) + Math.abs(q[1] - g) + Math.abs(q[2] - bl) < 48) return q[3];
        const hx = hex([r, g, bl]);
        palette.push([r, g, bl, hx]);
        return hx;
      },
      hasColor(x0, y0, x1, y1) {
        const [a, b, c, d] = region(x0, y0, x1, y1);
        const area = (c - a) * (d - b);
        const step = area > 20000 ? Math.ceil(Math.sqrt(area / 20000)) : 1;
        let n = 0;
        for (let y = b; y < d; y += step) for (let x = a; x < c; x += step) {
          const p = (y * w + x) * 4;
          const mx = Math.max(data[p], data[p + 1], data[p + 2]), mn = Math.min(data[p], data[p + 1], data[p + 2]);
          if (mx - mn > 60 && mn < 200 && ++n >= 3) return true;
        }
        return false;
      },
      bg(x0, y0, x1, y1) {
        const [a, b, c, d] = region(x0, y0, x1, y1);
        const area = (c - a) * (d - b);
        const step = area > 4000 ? Math.ceil(Math.sqrt(area / 4000)) : 1;
        const m = mode(a, b, c, d, step);
        if (m[0] > 244 && m[1] > 244 && m[2] > 244) return null;
        return hex(m);
      },
    };
  }

  let measureCtx;
  function measureText(text, it) {
    if (measureCtx === undefined) {
      try { measureCtx = document.createElement('canvas').getContext('2d'); } catch (e) { measureCtx = null; }
    }
    if (!measureCtx) return text.length;
    measureCtx.font = `${it.italic ? 'italic ' : ''}${it.bold ? 'bold ' : ''}20px ${/arial|helvet|sans|verdana|tahoma|calibri/i.test(it.font || '') ? 'sans-serif' : 'serif'}`;
    return measureCtx.measureText(text).width;
  }

  /** Màu chữ của một phần chữ: chuỗi hex, null (màu tự động) hoặc mảng [{text,color}] nếu các từ khác màu nhau. */
  function inkOfItem(it, sampler) {
    const y0 = it.top + it.size * 0.1, y1 = it.base + it.size * 0.1;
    if (!sampler.hasColor(it.x0, y0, it.x1, y1)) return null;
    const parts = it.str.split(/(\s+)/).filter((p) => p);
    const words = parts.filter((p) => /\S/.test(p));
    if (words.length <= 1) return sampler.ink(it.x0, y0, it.x1, y1);
    const ws = parts.map((p) => measureText(p, it));
    const k = (it.x1 - it.x0) / (ws.reduce((a, b) => a + b, 0) || 1);
    const segs = [];
    let x = it.x0;
    for (let i = 0; i < parts.length; i++) {
      const w = ws[i] * k;
      if (/\S/.test(parts[i])) {
        const pad = Math.min(w * 0.18, it.size * 0.25);
        const c = sampler.ink(x + pad, y0, x + w - pad, y1);
        const last = segs[segs.length - 1];
        if (last && last.color === c) last.text += parts[i];
        else segs.push({ text: parts[i], color: c });
      } else if (segs.length) segs[segs.length - 1].text += parts[i];
      else segs.push({ text: parts[i], color: null });
      x += w;
    }
    // khoảng trắng đầu dòng thuộc về đoạn kế tiếp
    if (segs.length > 1 && !/\S/.test(segs[0].text)) { segs[1].text = segs[0].text + segs[1].text; segs.shift(); }
    // gộp các đoạn liền kề cùng màu
    const out = [];
    for (const s of segs) { const l = out[out.length - 1]; if (l && l.color === s.color) l.text += s.text; else out.push(s); }
    return out.length === 1 ? out[0].color : out;
  }

  // =====================================================================
  // 7. OCR (Tesseract, tiếng Việt, chạy offline)
  // =====================================================================
  let ocrWorkerP = null;
  let ocrLog = null;
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = res;
      s.onerror = () => rej(new Error('Không tải được ' + src));
      document.head.appendChild(s);
    });
  }
  function ocrSupported() {
    return !(location.protocol === 'file:' && !window.desktop);
  }
  async function getOcrWorker() {
    if (!ocrSupported()) throw new Error('OCR không chạy được khi mở trực tiếp tệp index.html. Hãy dùng bản cài đặt MyPDF hoặc mở qua trang web.');
    if (!ocrWorkerP) {
      ocrWorkerP = (async () => {
        if (!window.Tesseract) await loadScript('vendor/tesseract/tesseract.min.js');
        const abs = (p) => new URL(p, location.href).href;
        const make = (core) => window.Tesseract.createWorker('vie', 1, {
          workerPath: abs('vendor/tesseract/worker.min.js'),
          corePath: abs('vendor/tesseract/core/' + core),
          langPath: abs('vendor/tesseract/lang'),
          gzip: true,
          cacheMethod: 'none',
          logger: (m) => { if (ocrLog) ocrLog(m); },
        });
        const simd = typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));
        let w;
        try { w = await make(simd ? 'tesseract-core-simd-lstm.wasm.js' : 'tesseract-core-lstm.wasm.js'); } catch (e) {
          if (!simd) throw e;
          w = await make('tesseract-core-lstm.wasm.js');
        }
        await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
        return w;
      })();
      ocrWorkerP.catch(() => { ocrWorkerP = null; });
    }
    return ocrWorkerP;
  }

  async function ocrPage(page, vp, progress) {
    const S = 300 / 72;
    const { canvas, img } = await renderPage(page, S, true);
    // Đường kẻ bảng: tìm trước rồi xoá khỏi ảnh để Tesseract không đọc nhầm thành chữ
    const lines = detectImageLines(img, S);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    for (const l of lines.hs) { const t = l.w * S + 4; ctx.fillRect(l.x1 * S - 2, l.y * S - t / 2, (l.x2 - l.x1) * S + 4, t); }
    for (const l of lines.vs) { const t = l.w * S + 4; ctx.fillRect(l.x * S - t / 2, l.y1 * S - 2, t, (l.y2 - l.y1) * S + 4); }
    // Làm sạch nền: điểm ảnh sáng (nền ô tô màu, vết ố của bản scan) → trắng, chữ giữ nguyên
    {
      const im = ctx.getImageData(0, 0, canvas.width, canvas.height), d = im.data;
      for (let p = 0; p < d.length; p += 4) {
        const l = d[p] * 0.3 + d[p + 1] * 0.59 + d[p + 2] * 0.11;
        if (l > 200) d[p] = d[p + 1] = d[p + 2] = 255;
      }
      ctx.putImageData(im, 0, 0);
    }
    // Vùng bảng: nhận dạng riêng từng ô (cắt ảnh nhỏ) để chữ không bị ghép lẫn giữa các ô
    const tables = detectRuledTables(lines.hs, lines.vs);
    const cellRects = [];
    for (const t of tables) {
      for (const c of t.cells) cellRects.push({ x0: c.x0 * S + 3, y0: c.y0 * S + 3, x1: c.x1 * S - 3, y1: c.y1 * S - 3 });
    }
    const worker = await getOcrWorker();
    const items = [];
    const letters = (t) => t.replace(/[^\p{L}]/gu, '');
    const collect = (data, ox, oy) => {
      for (const b of data.blocks || []) {
        for (const p of b.paragraphs || []) {
          const pl = [];
          for (const ln of p.lines || []) {
            // bỏ "chữ rác" độ tin cậy thấp (thường do hình ảnh, con dấu, nét vẽ)
            const words = (ln.words || []).filter((w) => {
              const t = (w.text || '').trim();
              if (!t) return false;
              const wordLike = /^[\p{L}\p{N}.,;:!?%()\/'"“”‘’–-]+$/u.test(t);
              if (!wordLike) return w.confidence >= 70;
              return w.confidence >= 45 || (w.confidence >= 15 && /\p{L}{2,}/u.test(t));
            });
            if (!words.length) continue;
            const lb = { x0: ln.bbox.x0 + ox, x1: ln.bbox.x1 + ox, y0: ln.bbox.y0 + oy, y1: ln.bbox.y1 + oy };
            const ra = ln.rowAttributes || {};
            let rowH = ra.rowHeight || ra.row_height || (lb.y1 - lb.y0);
            if (rowH > (lb.y1 - lb.y0) * 1.3) rowH = lb.y1 - lb.y0;
            const wh = words.filter((w) => /\p{L}{2,}/u.test(w.text)).map((w) => w.bbox.y1 - w.bbox.y0);
            if (wh.length && (lb.y1 - lb.y0 > rowH * 1.6 || rowH > 1.3 * medianOf(wh) / 0.85)) {
              // dòng bị kéo cao: ước lượng lại từ chiều cao từng từ
              rowH = medianOf(wh) / 0.85 * 0.92;
            }
            // chiều cao dòng của Tesseract ≈ 0.92 em; chữ in hoa có dấu tiếng Việt làm dòng cao hơn ~15%
            const lt = letters(words.map((w) => w.text).join(''));
            const caps = lt.length >= 3 && lt === lt.toUpperCase();
            const est = rowH / S / 0.92 / (caps ? 1.15 : 1);
            // dòng bị kéo cao bất thường (dính hình ảnh, nét vẽ) → không tin đường cơ sở của dòng
            const tall = lb.y1 - lb.y0 > rowH * 1.6;
            const bl = !tall && ln.baseline && ln.baseline.has_baseline !== false ? ln.baseline : null;
            pl.push({ words, lb, ra, est, bl, tall });
          }
          // cỡ chữ: trung vị trong cùng một đoạn để tránh dao động giữa các dòng
          const ests = pl.map((x) => x.est).sort((a, c) => a - c);
          const pMed = ests.length ? ests[Math.floor(ests.length / 2)] : 0;
          for (const x of pl) {
            const e = pl.length >= 3 && Math.abs(x.est - pMed) < pMed * 0.1 ? pMed : x.est;
            const size = snapSize(e);
            for (const w of x.words) {
              const wb = { x0: w.bbox.x0 + ox, x1: w.bbox.x1 + ox, y0: w.bbox.y0 + oy, y1: w.bbox.y1 + oy };
              const cx = (wb.x0 + wb.x1) / 2;
              let base;
              if (x.bl && x.bl.x1 !== x.bl.x0) base = oy + x.bl.y0 + (x.bl.y1 - x.bl.y0) * ((cx - ox - x.bl.x0) / (x.bl.x1 - x.bl.x0));
              else if (x.tall) base = wb.y1 - (/[gjpqyý,;()]/.test(w.text) ? size * S * 0.2 : 0);
              else base = x.lb.y1 - (x.ra.descenders ? Math.abs(x.ra.descenders) : (x.lb.y1 - x.lb.y0) * 0.18);
              items.push({
                str: w.text.normalize('NFC'), x0: wb.x0 / S, x1: wb.x1 / S, base: base / S, size,
                top: base / S - size * 0.8, bottom: base / S + size * 0.22,
                font: 'Times New Roman', bold: !!w.is_bold, italic: !!w.is_italic, conf: w.confidence, ocr: true,
              });
            }
          }
        }
      }
    };
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = canvas.width; pageCanvas.height = canvas.height;
    const pctx = pageCanvas.getContext('2d');
    pctx.drawImage(canvas, 0, 0);
    pctx.fillStyle = '#fff';
    for (const t of tables) pctx.fillRect(t.x0 * S - 3, t.y0 * S - 3, (t.x1 - t.x0) * S + 6, (t.y1 - t.y0) * S + 6);
    const total = 1 + cellRects.length * 0.08;
    try {
      ocrLog = (m) => { if (m.status === 'recognizing text' && progress) progress(m.progress / total); };
      const { data } = await worker.recognize(pageCanvas, {}, { blocks: true, text: false });
      collect(data, 0, 0);
      if (cellRects.length) {
        ocrLog = null;
        await worker.setParameters({ tessedit_pageseg_mode: '6' });
        const cc = document.createElement('canvas');
        const cctx = cc.getContext('2d');
        let k = 0;
        for (const r of cellRects) {
          k++;
          const w = Math.round(r.x1 - r.x0), h = Math.round(r.y1 - r.y0);
          if (w < 12 || h < 12) continue;
          // ô trống: bỏ qua
          const id = ctx.getImageData(Math.round(r.x0), Math.round(r.y0), w, h).data;
          let dark = 0;
          for (let p = 0; p < id.length; p += 4) if (id[p] < 140) dark++;
          if (dark < 12) continue;
          // (phóng to ô làm ảnh scan mờ hơn và nhận dạng kém đi → giữ nguyên tỉ lệ)
          const PADX = 24, Z = 1;
          cc.width = w * Z + 2 * PADX; cc.height = h * Z + 2 * PADX;
          cctx.fillStyle = '#fff';
          cctx.fillRect(0, 0, cc.width, cc.height);
          cctx.imageSmoothingQuality = 'high';
          cctx.drawImage(canvas, Math.round(r.x0), Math.round(r.y0), w, h, PADX, PADX, w * Z, h * Z);
          const res = await worker.recognize(cc, {}, { blocks: true, text: false });
          scaleOcrData(res.data, PADX, 1 / Z);
          const n0 = items.length;
          collect(res.data, Math.round(r.x0), Math.round(r.y0));
          for (let q = n0; q < items.length; q++) items[q].inCell = true;
          if (progress) progress((1 + k * 0.08) / total);
        }
      }
    } finally {
      ocrLog = null;
      pageCanvas.width = pageCanvas.height = 0;
      if (cellRects.length) await worker.setParameters({ tessedit_pageseg_mode: '3' }).catch(() => {});
    }
    // cỡ chữ trong bảng: các ô nhỏ cho ước lượng dao động → đưa về cỡ chung của bảng
    const cellSizes = items.filter((it) => it.inCell).map((it) => it.size);
    if (cellSizes.length >= 4) {
      const ms = medianOf(cellSizes);
      for (const it of items) {
        if (!it.inCell || Math.abs(it.size - ms) > ms * 0.3) continue;
        const d = ms - it.size;
        it.size = ms; it.top -= d * 0.8; it.bottom += d * 0.22;
      }
    }
    // từ bị nhận dạng hai lần (chồng lên nhau) → giữ từ tin cậy hơn
    for (let i = 0; i < items.length; i++) {
      const a = items[i];
      if (!a) continue;
      for (let j = i + 1; j < items.length; j++) {
        const b = items[j];
        if (!b) continue;
        const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 0.5 * Math.min(a.x1 - a.x0, b.x1 - b.x0) && oy > 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top)) {
          if ((b.conf || 0) > (a.conf || 0)) { items[i] = null; break; }
          items[j] = null;
        }
      }
    }
    for (let i = items.length - 1; i >= 0; i--) if (!items[i]) items.splice(i, 1);
    // in đậm: mật độ mực cao hơn hẳn trung vị
    const dens = items.map((it) => strokeWidth(img, S, it));
    const med = median(dens.filter((d) => d > 0));
    items.forEach((it, i) => { if (med && dens[i] > med * 1.3 && it.str.replace(/[^\p{L}\p{N}]/gu, '').length >= 2) it.bold = true; });
    canvas.width = canvas.height = 0;
    return { items, lines, img: null };
  }
  /** Đổi toạ độ kết quả OCR của ảnh đã phóng to/đệm lề về toạ độ ảnh gốc. */
  function scaleOcrData(data, pad, k) {
    const bb = (b) => { if (b) { b.x0 = (b.x0 - pad) * k; b.x1 = (b.x1 - pad) * k; b.y0 = (b.y0 - pad) * k; b.y1 = (b.y1 - pad) * k; } };
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const ln of p.lines || []) {
      bb(ln.bbox);
      if (ln.baseline) bb(ln.baseline);
      const ra = ln.rowAttributes;
      if (ra) for (const key of ['rowHeight', 'row_height', 'descenders', 'ascenders']) if (typeof ra[key] === 'number') ra[key] *= k;
      for (const w of ln.words || []) bb(w.bbox);
    }
  }
  function medianOf(a) { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 0; }
  function snapSize(s) {
    const common = [8, 9, 10, 10.5, 11, 12, 13, 14, 15, 16, 18, 20, 22, 24, 26, 28, 32, 36];
    for (const c of common) if (Math.abs(c - s) <= 0.6) return c;
    return round2(s);
  }
  /** Độ dày nét chữ trung bình (px): chữ đậm có nét dày hơn hẳn. */
  function strokeWidth(img, S, it) {
    const { width: w, height: h, data } = img;
    const x0 = Math.max(0, Math.floor(it.x0 * S)), x1 = Math.min(w, Math.ceil(it.x1 * S));
    const y0 = Math.max(0, Math.floor((it.base - it.size * 0.4) * S)), y1 = Math.min(h, Math.ceil((it.base - it.size * 0.1) * S));
    let total = 0, runs = 0;
    for (let y = y0; y < y1; y++) {
      let run = 0;
      for (let x = x0; x <= x1; x++) {
        const p = (y * w + x) * 4;
        const dark = x < x1 && data[p] * 0.3 + data[p + 1] * 0.59 + data[p + 2] * 0.11 < 140;
        if (dark) run++;
        else if (run) { if (run < it.size * S * 0.3) { total += run; runs++; } run = 0; }
      }
    }
    return runs >= 4 ? total / runs : 0;
  }


  // =====================================================================
  // 8. Phân tích một trang → mô hình trang
  // =====================================================================
  const PAGE_ROT = new WeakMap();
  const viewportOf = (page, scale) => (PAGE_ROT.has(page) ? page.getViewport({ scale, rotation: PAGE_ROT.get(page) }) : page.getViewport({ scale }));
  async function renderPage(page, S, wantImageData = true) {
    const vp = viewportOf(page, S);
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return { canvas, img: wantImageData ? ctx.getImageData(0, 0, canvas.width, canvas.height) : null };
  }

  function cropToBytes(canvas, S, b) {
    const x = Math.max(0, Math.floor(b.x0 * S)), y = Math.max(0, Math.floor(b.y0 * S));
    const w = Math.min(canvas.width - x, Math.ceil((b.x1 - b.x0) * S)), h = Math.min(canvas.height - y, Math.ceil((b.y1 - b.y0) * S));
    if (w < 2 || h < 2) return null;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
    const jpeg = w * h > 300000;
    return new Promise((res) => c.toBlob(async (blob) => {
      res({ bytes: new Uint8Array(await blob.arrayBuffer()), mime: jpeg ? 'image/jpeg' : 'image/png' });
      c.width = c.height = 0;
    }, jpeg ? 'image/jpeg' : 'image/png', 0.9));
  }

  const NORMALIZE_LIG = /[ﬀ-ﬆ -   ]/g;

  /**
   * Phân tích trang: trả về { width, height, margins, blocks, images, stats }
   * st: trạng thái chung của cả tài liệu (cache bảng mã font, tuỳ chọn, cảnh báo…)
   */
  async function analyzePage(pdf, pageNo, st, progress) {
    const page = await pdf.getPage(pageNo);
    const tc = await page.getTextContent({ disableNormalization: true });
    // Hướng đọc: nếu phần lớn chữ đang nằm dọc/ngược (trang bị xoay), xoay lại để chữ nằm ngang
    {
      const vp0 = page.getViewport({ scale: 1 });
      const cnt = [0, 0, 0, 0];
      for (const it of tc.items) {
        if (!it.str || !it.str.trim()) continue;
        const tx = Util.transform(vp0.transform, it.transform);
        const q = ((Math.round(Math.atan2(tx[1], tx[0]) / (Math.PI / 2)) % 4) + 4) % 4;
        cnt[q] += it.str.length;
      }
      const tot = cnt[0] + cnt[1] + cnt[2] + cnt[3];
      const best = cnt.indexOf(Math.max(...cnt));
      const extra = [0, 270, 180, 90][best];
      if (extra && cnt[best] > tot * 0.6) PAGE_ROT.set(page, (page.rotate + extra) % 360);
    }
    const vp = viewportOf(page, 1);
    const W = vp.width, H = vp.height;
    const opList = await page.getOperatorList();
    const gfx = parseGraphics(opList, vp);

    // ---- chữ ----
    let items = [];
    for (const it of tc.items) {
      if (!('str' in it) || !it.str) continue;
      const tx = Util.transform(vp.transform, it.transform);
      const sx = Math.hypot(tx[0], tx[1]);
      const size = Math.hypot(tx[2], tx[3]);
      if (size < 1 || sx <= 0) continue;
      if (Math.abs(tx[1]) > 0.2 * sx || tx[0] <= 0) continue; // chữ xoay / dọc: bỏ qua
      let fobj = null;
      try { if (page.commonObjs.has(it.fontName)) fobj = page.commonObjs.get(it.fontName); } catch (_) { fobj = null; }
      const style = tc.styles[it.fontName] || {};
      const rawName = (fobj && fobj.name) || style.fontFamily || '';
      const asc = style.ascent && style.ascent > 0.5 && style.ascent < 1.3 ? style.ascent : 0.85;
      const desc = style.descent && style.descent < 0 && style.descent > -0.6 ? -style.descent : 0.22;
      const x0 = tx[4], base = tx[5];
      const w = Math.abs(it.width);
      items.push({
        str: it.str.replace(NORMALIZE_LIG, (c) => c.normalize('NFKC')),
        x0, x1: x0 + (w || it.str.length * size * 0.5), base, size,
        top: base - size * asc, bottom: base + size * desc,
        fk: it.fontName, rawName,
        bold: !!(fobj && (fobj.bold || fobj.black)) || /bold|black|heavy|semibold|demi|,bd/i.test(rawName),
        italic: !!(fobj && fobj.italic) || /italic|oblique/i.test(rawName),
        family: style.fontFamily,
      });
    }

    // chữ in đậm giả (in hai lần lệch nhẹ) → gộp
    items.sort((a, b) => a.base - b.base || a.x0 - b.x0);
    const dedup = [];
    for (const it of items) {
      const d = dedup.find((o) => o.str === it.str && Math.abs(o.base - it.base) < 1 && Math.abs(o.x0 - it.x0) < Math.max(1.5, it.size * 0.15));
      if (d) { d.bold = true; continue; }
      dedup.push(it);
    }
    items = dedup;

    // ---- sửa font tiếng Việt cũ ----
    const byFont = new Map();
    for (const it of items) { if (!byFont.has(it.fk)) byFont.set(it.fk, []); byFont.get(it.fk).push(it); }
    for (const [fk, list] of byFont) {
      let lk = null;
      if (st.fixFont) {
        const key = list[0].rawName + '|' + fk;
        if (st.fontKinds.has(key)) lk = st.fontKinds.get(key);
        else {
          const text = list.map((i) => i.str).join(' ');
          lk = legacyByName(list[0].rawName);
          if (lk && VN_UNICODE.test(text)) lk = null; // đã có Unicode đúng
          if (!lk) lk = legacyByText(text);
          if (lk || text.length > 40) st.fontKinds.set(key, lk);
        }
      }
      for (const it of list) {
        it.font = wordFont(it.rawName, it.family);
        if (lk) { it.str = decodeLegacy(it.str, lk); st.legacy.add(lk.kind); }
      }
    }

    // bỏ phần tử chỉ chứa khoảng trắng / ký tự vô hình (khoảng cách sẽ được dựng lại theo vị trí)
    items = items.filter((it) => !/^[\s\u200B-\u200D\u2060\uFEFF\u00AD]*$/.test(it.str));

    // ---- quyết định bản scan / chữ lỗi ----
    const allText = items.map((i) => i.str).join('');
    const meaningful = allText.replace(/\s/g, '').length;
    // eslint-disable-next-line no-control-regex
    const junk = (allText.match(/[-�\u0000-\u0008\u000E-\u001F]/g) || []).length;
    const pageArea = W * H;
    const imgArea = gfx.images.reduce((a, b) => a + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
    const garbled = meaningful > 10 && junk / meaningful > 0.3;
    const isScan = (meaningful < 15 && imgArea > pageArea * 0.3) || garbled;

    let ruleSegs = { hs: gfx.hs, vs: gfx.vs };
    let ocred = false;
    if (isScan) {
      if (st.ocr) {
        progress && progress(0);
        const r = await ocrPage(page, vp, progress);
        items = r.items;
        ruleSegs = r.lines;
        ocred = true;
        st.ocrPages++;
      } else if (!garbled) {
        // không OCR: chèn ảnh cả trang
        const { canvas } = await renderPage(page, 2, false);
        const im = await cropToBytes(canvas, 2, { x0: 0, y0: 0, x1: W, y1: H });
        canvas.width = canvas.height = 0;
        page.cleanup();
        st.scanNoOcr++;
        const m = 18;
        const s = Math.min((W - 2 * m) / W, (H - 2 * m - 4) / H);
        return {
          width: W, height: H, margins: { top: m, right: m, bottom: m, left: m },
          blocks: im ? [{ type: 'img', align: 'center', before: 0, after: 0, image: { ...im, w: W * s, h: H * s } }] : [],
          images: [], scan: true,
        };
      }
    }

    // ---- ảnh trang (màu chữ, cắt hình) ----
    const S = 2;
    const { canvas, img } = await renderPage(page, S, true);
    const sampler = makeSampler(img, S);

    // ---- gạch chân: đường kẻ ngắn sát dưới chữ ----
    const hsAll = [];
    for (const h of ruleSegs.hs) {
      const under = items.filter((it) => h.y > it.base - 0.5 && h.y < it.base + it.size * 0.3 && it.x1 > h.x1 - 1 && it.x0 < h.x2 + 1);
      const covered = under.reduce((a, it) => a + Math.max(0, Math.min(it.x1, h.x2) - Math.max(it.x0, h.x1)), 0);
      if (under.length && covered > (h.x2 - h.x1) * 0.7 && h.w < 2.5) { under.forEach((it) => { it.underline = true; }); continue; }
      hsAll.push(h);
    }

    // ---- bảng kẻ khung ----
    const tables = detectRuledTables(hsAll, ruleSegs.vs);
    const free = [];
    for (const it of items) {
      const cx = (it.x0 + it.x1) / 2, cy = it.base - it.size * 0.3;
      let placed = false;
      for (const t of tables) {
        const c = cellAt(t, cx, cy);
        if (c) { c.items.push(it); placed = true; break; }
      }
      if (!placed) free.push(it);
    }

    // ---- khoảng cách dòng điển hình theo cỡ chữ ----
    const allLines = buildLines(free);
    const pitchStats = new Map();
    for (let i = 1; i < allLines.length; i++) {
      const a = allLines[i - 1], b = allLines[i];
      if (Math.abs(a.size - b.size) > 0.1 * a.size) continue;
      const g = b.base - a.base;
      if (g < 0.9 * a.size || g > 2.2 * a.size) continue;
      const k = Math.round(a.size);
      if (!pitchStats.has(k)) pitchStats.set(k, []);
      pitchStats.get(k).push(Math.round(g * 4) / 4);
    }
    const pitchFor = (size) => {
      const arr = pitchStats.get(Math.round(size));
      if (arr && arr.length >= 2) {
        const cnt = new Map();
        arr.forEach((v) => cnt.set(v, (cnt.get(v) || 0) + 1));
        return [...cnt.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
      }
      if (st.pitch.has(Math.round(size))) return st.pitch.get(Math.round(size));
      return size * 1.2;
    };
    for (const [k, arr] of pitchStats) if (arr.length >= 3) st.pitch.set(k, median(arr));

    // ---- vùng chữ (lề trái/phải) ----
    let textBox = textArea(allLines, tables, W);
    const longLines = allLines.filter((l) => l.x1 - l.x0 > W * 0.3).length;
    if (longLines >= 4 && !st.box) st.box = { ...textBox, W };
    else if (longLines < 4) {
      if (st.box && Math.abs(st.box.W - W) < 2) textBox = { x0: Math.min(st.box.x0, textBox.x0), x1: Math.max(st.box.x1, textBox.x1) };
      else textBox = { x0: Math.min(textBox.x0, Math.max(36, Math.min(72, W * 0.12))), x1: Math.max(textBox.x1, W - Math.max(36, Math.min(72, W * 0.12))) };
    }

    // ---- bảng không khung ----
    const bl = detectBorderlessTables(allLines, pitchFor);
    const inBl = new Set(bl.flatMap((b) => b.lines));
    const flowLines = allLines.filter((l) => !inBl.has(l));

    const colorOf = (it) => (it.ocr ? null : inkOfItem(it, sampler));

    // ---- đoạn văn ----
    const paras = linesToParagraphs(flowLines, textBox, pitchFor);
    const blocks = [];
    for (const P of paras) {
      const { runs, tabs } = paragraphRuns(P, colorOf, textBox);
      if (!runs.length) continue;
      if (tabs) { P.align = 'left'; P.indLeft = Math.max(0, P.lines[0].x0 - textBox.x0); P.firstLine = 0; P.indRight = 0; }
      blocks.push({ kind: 'p', y0: P.top, y1: P.bottom, P, runs, tabs });
    }
    for (const b of bl) blocks.push({ kind: 'bl', y0: Math.min(...b.lines.map((l) => l.top)), y1: Math.max(...b.lines.map((l) => l.bottom)), b });
    for (const t of tables) blocks.push({ kind: 't', y0: t.y0, y1: t.y1, t });
    blocks.sort((a, b) => a.y0 - b.y0);

    // ---- dựng khối Word ----
    const out = [];
    let prevBottom = null; // vị trí đáy của khối trước (pt)
    let prevKind = null;
    let firstTop = null;
    for (const B of blocks) {
      if (B.kind === 'p') {
        const P = B.P;
        const L = P.lines.length >= 2 ? P.pitch : Math.max(pitchFor(P.size), P.size * 1.05);
        const top = P.firstBase - 0.8 * L;
        const para = {
          type: 'p', align: P.align, indLeft: P.indLeft, indRight: P.indRight, firstLine: P.firstLine,
          line: round2(L * 10) / 10, lineRule: 'exact', before: 0, after: 0, runs: B.runs, tabs: B.tabs, src: P,
        };
        if (prevBottom == null) firstTop = top;
        else para.before = Math.max(0, Math.round((top - prevBottom) * 2) / 2);
        if (prevKind === 't') para.before = Math.max(0, para.before);
        out.push(para);
        prevBottom = P.lastBase + 0.2 * L;
        prevKind = 'p';
      } else {
        const tbl = B.kind === 't' ? ruledToTable(B.t, textBox, pitchFor, colorOf, sampler) : borderlessToTable(B.b, textBox, pitchFor, colorOf);
        if (!tbl) continue;
        const top = B.kind === 't' ? B.t.y0 : tbl.top;
        if (prevBottom == null) firstTop = top;
        else {
          const gap = Math.max(0, top - prevBottom);
          if (prevKind === 't') out.push({ type: 'p', before: 0, after: 0, line: Math.max(1, round2(gap)), lineRule: 'exact', runs: [], markSize: 1 });
          else if (out.length) out[out.length - 1].after = Math.round(gap * 2) / 2;
        }
        out.push(tbl);
        prevBottom = B.kind === 't' ? B.t.y1 : tbl.bottom;
        prevKind = 't';
      }
    }

    // ---- hình ảnh ----
    const images = [];
    if (st.images) {
      const textItems = items;
      for (const b of gfx.images) {
        const area = (b.x1 - b.x0) * (b.y1 - b.y0);
        if (area > pageArea * 0.7 && items.length > 5) continue; // ảnh nền / bản scan có sẵn lớp chữ
        if (b.x1 - b.x0 < 6 || b.y1 - b.y0 < 6) continue;
        const cb = { x0: clamp(b.x0, 0, W), y0: clamp(b.y0, 0, H), x1: clamp(b.x1, 0, W), y1: clamp(b.y1, 0, H) };
        if (cb.x1 - cb.x0 < 4 || cb.y1 - cb.y0 < 4) continue;
        const im = await cropToBytes(canvas, S, cb);
        if (!im) continue;
        let ov = 0;
        for (const it of textItems) ov += Math.max(0, Math.min(it.x1, cb.x1) - Math.max(it.x0, cb.x0)) * Math.max(0, Math.min(it.bottom, cb.y1) - Math.max(it.top, cb.y0));
        images.push({ ...im, x: cb.x0, y: cb.y0, w: cb.x1 - cb.x0, h: cb.y1 - cb.y0, wrap: ov > area * 0.05 ? 'none' : 'square' });
      }
    }
    canvas.width = canvas.height = 0;
    page.cleanup();

    // ---- lề trang ----
    const lastBottom = prevBottom == null ? H - 72 : prevBottom;
    const margins = {
      left: clamp(textBox.x0, 8, W * 0.4),
      right: clamp(W - textBox.x1, 8, W * 0.4),
      top: clamp(firstTop == null ? 72 : firstTop, 6, H * 0.5),
      bottom: 0,
    };
    margins.bottom = clamp(H - lastBottom - 6, 8, 42);
    if (margins.top + margins.bottom > H - 60) margins.bottom = 8;
    // khối nằm lệch ra ngoài vùng chữ (vd. bảng rộng hơn lề) → dùng thụt âm
    for (const b of out) if (b.type === 'table') b.indent = (b.x0 ?? margins.left) - margins.left;

    for (const it of items) st.fontUse.set(it.font, (st.fontUse.get(it.font) || 0) + it.str.length);

    return { width: W, height: H, margins, blocks: out, images, ocr: ocred, textBox, items };
  }

  function textArea(lines, tables, W) {
    const long = lines.filter((l) => l.x1 - l.x0 > W * 0.3 && l.segs.length === 1);
    const xs0 = (long.length >= 2 ? long : lines).map((l) => l.x0);
    const xs1 = (long.length >= 2 ? long : lines).map((l) => l.x1);
    tables.forEach((t) => { xs0.push(t.x0); xs1.push(t.x1); });
    if (!xs0.length) return { x0: 72, x1: W - 72 };
    // lề trái: giá trị nhỏ thường gặp (bỏ ngoại lệ)
    const s0 = xs0.slice().sort((a, b) => a - b);
    const s1 = xs1.slice().sort((a, b) => a - b);
    const cnt = new Map();
    for (const x of s0) { const k = Math.round(x / 2) * 2; cnt.set(k, (cnt.get(k) || 0) + 1); }
    let left = s0[0];
    const modeLeft = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0];
    if (modeLeft - left > 40 && cnt.get(modeLeft) >= 3) left = Math.min(modeLeft, s0[Math.floor(s0.length * 0.1)]);
    const right = s1[Math.min(s1.length - 1, Math.floor(s1.length * 0.95))];
    const maxRight = s1[s1.length - 1];
    return { x0: left, x1: Math.max(right, Math.min(maxRight, right + 3)) };
  }

  function cellParas(items, box, pitchFor, colorOf) {
    if (!items.length) return [];
    const lines = buildLines(items);
    const paras = linesToParagraphs(lines, box, pitchFor);
    return paras.map((P) => {
      const { runs } = paragraphRuns(P, colorOf, null);
      const L = P.lines.length >= 2 ? P.pitch : Math.max(pitchFor(P.size), P.size * 1.08);
      return {
        type: 'p', align: P.align === 'both' && P.lines.length < 2 ? 'left' : P.align,
        indLeft: P.align === 'center' ? 0 : Math.max(0, P.indLeft - 0), indRight: P.align === 'center' ? 0 : P.indRight, firstLine: P.align === 'center' ? 0 : P.firstLine,
        line: round2(L), lineRule: 'exact', before: 0, after: 0, runs, src: P,
      };
    }).filter((p) => p.runs.length);
  }

  function ruledToTable(t, textBox, pitchFor, colorOf, sampler) {
    const cols = [];
    for (let i = 0; i + 1 < t.xs.length; i++) cols.push(Math.max(2, t.xs[i + 1] - t.xs[i]));
    const rows = [];
    for (let r = 0; r + 1 < t.ys.length; r++) rows.push({ height: Math.max(4, t.ys[r + 1] - t.ys[r]), cells: [] });
    // lề trong ô: ước lượng từ khoảng cách chữ tới cạnh trái của ô
    const lps = [];
    for (const c of t.cells) {
      if (!c.items.length) continue;
      const lp = Math.min(...c.items.map((i) => i.x0)) - c.x0;
      if (lp >= 0 && lp < Math.min(12, 0.25 * (c.x1 - c.x0))) lps.push(lp);
    }
    const PAD = lps.length ? clamp(median(lps) - 0.5, 1, 8) : 3;
    for (const c of t.cells) {
      const box = { x0: c.x0 + PAD, x1: c.x1 - PAD };
      const paras = cellParas(c.items, box, pitchFor, colorOf);
      // căn dọc
      let vAlign = 'top';
      if (c.items.length) {
        const top = Math.min(...c.items.map((i) => i.top)), bot = Math.max(...c.items.map((i) => i.bottom));
        const gTop = top - c.y0, gBot = c.y1 - bot;
        if (Math.abs(gTop - gBot) < Math.max(3, 0.15 * (c.y1 - c.y0)) && gTop > 3) vAlign = 'center';
        else if (gTop > gBot + 6) vAlign = 'bottom';
        // khoảng trên của đoạn đầu (khi căn trên)
        if (vAlign === 'top' && paras[0]) paras[0].before = clamp(round2(top - c.y0 - 1.5), 0, 30);
      }
      const shade = sampler.bg(c.x0 + 1.5, c.y0 + 1.5, c.x1 - 1.5, c.y1 - 1.5);
      rows[c.r].cells.push({ col: c.c, colspan: c.cs, rowspan: c.rs, paras, borders: c.borders, shade, vAlign });
    }
    rows.forEach((r) => r.cells.sort((a, b) => a.col - b.col));
    return { type: 'table', x0: t.x0, cols, rows, borders: true, padX: PAD, kind: 'ruled', top: t.y0, bottom: t.y1 };
  }

  function borderlessToTable(b, textBox, pitchFor, colorOf) {
    const lines = b.lines;
    const x0 = Math.min(textBox.x0, ...lines.map((l) => l.x0));
    const x1 = Math.max(textBox.x1, ...lines.map((l) => l.x1));
    let bounds = [x0, ...b.gutters.map((g) => (g[0] + g[1]) / 2), x1];
    // cột có các dòng cùng tâm → căn giữa; chỉnh biên cột để tâm ô trùng tâm chữ
    const ncols = bounds.length - 1;
    const colInfo = [];
    for (let c = 0; c < ncols; c++) {
      const segs = lines.flatMap((L) => L.soft.filter((s) => { const cx = (s.x0 + s.x1) / 2; return cx >= bounds[c] && cx < bounds[c + 1]; }));
      if (!segs.length) { colInfo.push(null); continue; }
      // gom các cụm cùng dòng
      const byLine = new Map();
      for (const L of lines) {
        const ss = L.soft.filter((s) => { const cx = (s.x0 + s.x1) / 2; return cx >= bounds[c] && cx < bounds[c + 1]; });
        if (ss.length) byLine.set(L, { x0: ss[0].x0, x1: ss[ss.length - 1].x1 });
      }
      const ext = [...byLine.values()];
      const centers = ext.map((e) => (e.x0 + e.x1) / 2);
      const x0s = ext.map((e) => e.x0);
      const spreadC = Math.max(...centers) - Math.min(...centers);
      const spreadL = Math.max(...x0s) - Math.min(...x0s);
      colInfo.push({ centered: ext.length >= 2 && spreadC < 4 && spreadL > 6, center: centers.reduce((a, v) => a + v, 0) / centers.length, minX0: Math.min(...x0s), maxX1: Math.max(...ext.map((e) => e.x1)) });
    }
    const nb = [bounds[0]];
    for (let c = 0; c < ncols; c++) {
      const info = colInfo[c];
      let end = bounds[c + 1];
      if (info && info.centered) {
        const want = 2 * info.center - nb[c];
        const lo = info.maxX1 + 1;
        const hi = c + 1 < ncols && colInfo[c + 1] ? colInfo[c + 1].minX0 - 1 : Infinity;
        if (want >= lo && want <= hi) end = want;
        else if (c === ncols - 1 && want >= lo) end = want;
      }
      nb.push(end);
    }
    bounds = nb;
    const cols = [];
    for (let i = 0; i + 1 < bounds.length; i++) cols.push(Math.max(4, bounds[i + 1] - bounds[i]));
    const rows = [];
    lines.forEach((L, li) => {
      const next = lines[li + 1];
      const pitch = next ? next.base - L.base : pitchFor(L.size);
      const cells = [];
      for (let c = 0; c < cols.length; c++) {
        const parts = L.soft.filter((s) => { const cx = (s.x0 + s.x1) / 2; return cx >= bounds[c] && cx < bounds[c + 1]; });
        const segs = parts.length ? [{ items: parts.flatMap((q) => q.items), x0: parts[0].x0, x1: parts[parts.length - 1].x1 }] : [];
        if (!segs.length) { cells.push({ col: c, colspan: 1, rowspan: 1, paras: [], borders: { top: false, bottom: false, left: false, right: false } }); continue; }
        const box = { x0: bounds[c] + (c ? 2 : 0), x1: bounds[c + 1] - (c < cols.length - 1 ? 2 : 0) };
        const fakeLine = { ...L, segs, x0: segs[0].x0, x1: segs[segs.length - 1].x1, text: segs.map((s) => s.items.map((i) => i.str).join('')).join(' ') };
        const al = colInfo[c] && colInfo[c].centered ? 'center' : lineAlign(fakeLine, box);
        const P = { lines: [fakeLine], size: L.size, pitch };
        const { runs } = paragraphRuns(P, colorOf, null);
        const align = al === 'center' ? 'center' : al === 'right' ? 'right' : 'left';
        cells.push({
          col: c, colspan: 1, rowspan: 1, vAlign: 'top',
          paras: [{ type: 'p', align, indLeft: align === 'left' ? Math.max(0, fakeLine.x0 - box.x0) : 0, line: round2(Math.max(pitch, L.size * 1.05)), lineRule: 'exact', before: 0, after: 0, runs }],
          borders: { top: false, bottom: false, left: false, right: false },
        });
      }
      rows.push({ height: Math.max(pitch, L.size), cells, exact: false });
    });
    const top = lines[0].base - 0.8 * (rows[0] ? rows[0].height : lines[0].size * 1.2);
    const bottom = lines[lines.length - 1].base + 0.2 * rows[rows.length - 1].height;
    return { type: 'table', x0, cols, rows, borders: false, padX: 0, kind: 'borderless', top, bottom };
  }

  // =====================================================================
  // 9. Mô hình trang → bảng tính Excel
  // =====================================================================
  function pagesToSheets(pages, { perPage = true, tablesOnly = false } = {}) {
    const sheets = [];
    let sheet = null;
    const newSheet = (name, landscape) => { sheet = { name, rows: [], cols: [], landscape }; sheets.push(sheet); };
    const paraText = (p) => (p.runs || []).map((r) => r.text).join('');
    const runStyle = (runs) => {
      const letters = (runs || []).filter((r) => /\S/.test(r.text));
      return {
        bold: letters.length > 0 && letters.every((r) => r.bold),
        italic: letters.length > 0 && letters.every((r) => r.italic),
        size: letters.length ? Math.max(...letters.map((r) => r.size || 11)) : undefined,
        font: letters[0] && letters[0].font,
        color: letters.length && letters.every((r) => r.color === letters[0].color) ? letters[0].color : null,
      };
    };
    pages.forEach((pg, pi) => {
      if (perPage || !sheet) newSheet(perPage ? `Trang ${pg.pageNo || pi + 1}` : 'Dữ liệu', pg.width > pg.height);
      else sheet.rows.push({ cells: [] });
      for (const b of pg.blocks) {
        if (b.type === 'p') {
          if (tablesOnly) continue;
          const parts = paraText(b).split('\t');
          const st = runStyle(b.runs);
          sheet.rows.push({ cells: parts.map((t, i) => ({ c: i, text: t.trim(), ...st })) });
        } else if (b.type === 'table') {
          const base = sheet.rows.length;
          b.rows.forEach((row) => {
            const cells = row.cells.filter((c) => c.paras && c.paras.length).map((c) => {
              const text = c.paras.map(paraText).join('\n');
              const runs = c.paras.flatMap((p) => p.runs);
              const al = c.paras[0] && c.paras[0].align;
              return {
                c: c.col, text, ...runStyle(runs), colspan: c.colspan, rowspan: c.rowspan,
                align: al === 'center' ? 'center' : al === 'right' ? 'right' : null, vAlign: c.vAlign === 'center' ? 'center' : c.vAlign,
                wrap: true, border: b.borders ? (c.borders || { top: 1, bottom: 1, left: 1, right: 1 }) : null, shade: c.shade,
              };
            });
            // ô trống có viền
            if (b.borders) {
              row.cells.filter((c) => !(c.paras && c.paras.length)).forEach((c) => cells.push({ c: c.col, text: '', colspan: c.colspan, rowspan: c.rowspan, border: c.borders, shade: c.shade }));
            }
            sheet.rows.push({ height: b.borders ? clamp(row.height, 12, 400) : undefined, cells });
          });
          b.cols.forEach((w, i) => { sheet.cols[i] = Math.max(sheet.cols[i] || 0, w); });
          if (base === sheet.rows.length) continue;
          sheet.rows.push({ cells: [] });
        } else if (b.type === 'img') {
          if (!tablesOnly) sheet.rows.push({ cells: [{ c: 0, text: '[Trang dạng ảnh – bật OCR để lấy chữ]', italic: true }] });
        }
      }
      // xoá dòng trống cuối
      while (sheet.rows.length && !sheet.rows[sheet.rows.length - 1].cells.length) sheet.rows.pop();
    });
    for (const s of sheets) for (let i = 0; i < s.cols.length; i++) if (!s.cols[i]) s.cols[i] = 50;
    return sheets;
  }

  // =====================================================================
  // 10. Chế độ AI (Claude)
  // =====================================================================
  const AI_MODELS = [
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 – chính xác nhất', inP: 4, outP: 20, fallback: true },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 – nhanh, rẻ hơn', inP: 2, outP: 10, fallback: true },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 – rẻ nhất', inP: 0.1, outP: 0.5, fallback: false },
  ];
  const KEY_STORE = 'mypdf-claude-key';
  // Gemini (Google): có gói miễn phí giới hạn lượt dùng. Dùng tên "latest" để luôn trỏ tới bản hiện hành.
  const GEMINI_MODELS = [
    { id: 'gemini-flash-latest', label: 'Gemini Flash – khuyên dùng' },
    { id: 'gemini-flash-lite-latest', label: 'Gemini Flash-Lite – nhanh hơn, thường được nhiều lượt miễn phí hơn' },
    { id: 'gemini-pro-latest', label: 'Gemini Pro – chính xác hơn (có thể cần bật thanh toán)' },
  ];
  const GKEY_STORE = 'mypdf-gemini-key';

  const AI_SCHEMA = {
    type: 'object', additionalProperties: false, required: ['blocks'],
    properties: { blocks: { type: 'array', items: { anyOf: [{ $ref: '#/$defs/paragraph' }, { $ref: '#/$defs/table' }, { $ref: '#/$defs/image' }] } } },
    $defs: {
      run: {
        type: 'object', additionalProperties: false, required: ['t', 'b', 'i', 'u', 'sz', 'c'],
        properties: { t: { type: 'string' }, b: { type: 'boolean' }, i: { type: 'boolean' }, u: { type: 'boolean' }, sz: { type: 'number' }, c: { type: 'string' } },
      },
      cellPara: {
        type: 'object', additionalProperties: false, required: ['align', 'runs'],
        properties: { align: { type: 'string', enum: ['left', 'center', 'right', 'justify'] }, runs: { type: 'array', items: { $ref: '#/$defs/run' } } },
      },
      paragraph: {
        type: 'object', additionalProperties: false, required: ['kind', 'align', 'indent', 'first', 'before', 'runs'],
        properties: {
          kind: { type: 'string', enum: ['paragraph'] }, align: { type: 'string', enum: ['left', 'center', 'right', 'justify'] },
          indent: { type: 'number' }, first: { type: 'number' }, before: { type: 'number' },
          runs: { type: 'array', items: { $ref: '#/$defs/run' } },
        },
      },
      table: {
        type: 'object', additionalProperties: false, required: ['kind', 'borders', 'widths', 'rows'],
        properties: {
          kind: { type: 'string', enum: ['table'] }, borders: { type: 'boolean' }, widths: { type: 'array', items: { type: 'number' } },
          rows: {
            type: 'array', items: {
              type: 'object', additionalProperties: false, required: ['cells'],
              properties: {
                cells: {
                  type: 'array', items: {
                    type: 'object', additionalProperties: false, required: ['cs', 'rs', 'shade', 'paras'],
                    properties: { cs: { type: 'integer' }, rs: { type: 'integer' }, shade: { type: 'string' }, paras: { type: 'array', items: { $ref: '#/$defs/cellPara' } } },
                  },
                },
              },
            },
          },
        },
      },
      image: {
        type: 'object', additionalProperties: false, required: ['kind', 'x', 'y', 'w', 'h'],
        properties: { kind: { type: 'string', enum: ['image'] }, x: { type: 'number' }, y: { type: 'number' }, w: { type: 'number' }, h: { type: 'number' } },
      },
    },
  };

  const AI_SYSTEM = [
    'You rebuild one PDF page as structured JSON so it can be turned into an editable Word/Excel document that looks like the original.',
    'Transcribe ALL visible text exactly as printed, in natural reading order (top to bottom, left to right). Never translate, summarize, correct spelling, or skip text.',
    'Documents are usually Vietnamese: reproduce every diacritic exactly, as Unicode NFC. Keep numbers, punctuation, capitalization and bullet characters as printed.',
    'If the PDF text layer is garbled (legacy Vietnamese fonts TCVN3/ABC or VNI produce strings like "Céng hßa x· héi" or "Coäng hoøa xaõ"), ignore it and read the text from the page image.',
    'Blocks:',
    '- paragraph: one per visual paragraph; join wrapped lines with a single space; use "\\n" only for deliberate line breaks inside a block. align; indent = left indent in pt from the text margin; first = first-line indent in pt (negative for hanging); before = space above in pt.',
    '- runs: split where formatting changes. b bold, i italic, u underline, sz font size in pt (estimate from the page), c text colour as 6-digit hex without # or "" for black/automatic.',
    '- table: rows of cells, HTML-like: cs colspan, rs rowspan; omit cells covered by another cell\'s span. widths = column widths in percent of the table width. borders = true when grid lines are visible. shade = cell background hex or "".',
    '- Content laid out as side-by-side columns (e.g. the header of a Vietnamese official document: agency name on the left, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM / Độc lập - Tự do - Hạnh phúc" on the right; signature blocks) MUST be a borderless table (borders=false) so the columns stay side by side.',
    '- image: photos, logos, stamps, signatures, charts – x, y, w, h as fractions (0..1) of the page width/height. Do not transcribe text that is part of a picture.',
    'Include page headers, footers and page numbers as ordinary paragraphs where they appear.',
  ].join('\n');

  class AiError extends Error {
    constructor(msg, { retry = false, after = 0, fatal = false, quota = false, noModel = false } = {}) {
      super(msg); this.retry = retry; this.after = after; this.fatal = fatal; this.quota = quota; this.noModel = noModel;
    }
  }

  async function callClaude({ key, model, pdfB64, pngB64, pageNo, onProgress, signal }) {
    const mdl = AI_MODELS.find((m) => m.id === model) || AI_MODELS[0];
    const content = [];
    if (pdfB64) content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdfB64 } });
    else content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: pngB64 } });
    content.push({ type: 'text', text: `Rebuild page ${pageNo} of the document as JSON following the schema.` });
    const body = {
      model: mdl.id,
      max_tokens: 64000,
      stream: true,
      system: AI_SYSTEM,
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: AI_SCHEMA } },
      messages: [{ role: 'user', content }],
    };
    const headers = {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
    if (mdl.fallback) {
      headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
      body.fallbacks = 'default';
    }
    let res;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers, body: JSON.stringify(body), signal });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw new AiError('Không kết nối được tới máy chủ AI (api.anthropic.com). Kiểm tra kết nối Internet.', { retry: true, after: 3 });
    }
    if (!res.ok) {
      let err = {};
      try { err = (await res.json()).error || {}; } catch (_) { /* ignore */ }
      const msg = err.message || res.statusText;
      const after = +(res.headers.get('retry-after') || 0);
      if (res.status === 401) throw new AiError('Khóa API không đúng hoặc đã bị thu hồi. Kiểm tra lại khóa tại console.anthropic.com.', { fatal: true });
      if (res.status === 403) throw new AiError('Khóa API không có quyền dùng mô hình này: ' + msg, { fatal: true });
      if (res.status === 429) throw new AiError('Vượt giới hạn tần suất của tài khoản AI, đang thử lại…', { retry: true, after: after || 20 });
      if (res.status === 529 || res.status >= 500) throw new AiError('Máy chủ AI đang quá tải, đang thử lại…', { retry: true, after: after || 8 });
      if (/credit balance/i.test(msg)) throw new AiError('Tài khoản Claude API đã hết tín dụng. Nạp thêm tại console.anthropic.com → Billing.', { fatal: true });
      throw new AiError(`Lỗi AI (${res.status}): ${msg}`, { fatal: res.status === 400 });
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', text = '', stop = null;
    const usage = { input: 0, output: 0 };
    const types = {};
    const handle = (ev) => {
      switch (ev.type) {
        case 'message_start': {
          const u = (ev.message && ev.message.usage) || {};
          usage.input += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
          break;
        }
        case 'content_block_start':
          types[ev.index] = ev.content_block && ev.content_block.type;
          if (types[ev.index] === 'fallback') text = ''; // mô hình dự phòng làm lại từ đầu
          break;
        case 'content_block_delta':
          if (ev.delta && ev.delta.type === 'text_delta') { text += ev.delta.text; if (onProgress) onProgress(text.length); }
          break;
        case 'message_delta':
          if (ev.delta && ev.delta.stop_reason) stop = ev.delta.stop_reason;
          if (ev.usage && ev.usage.output_tokens != null) usage.output = ev.usage.output_tokens;
          break;
        case 'error':
          throw new AiError('Lỗi AI: ' + ((ev.error && ev.error.message) || 'không rõ'), { retry: ev.error && /overloaded/.test(ev.error.type), after: 8 });
        default: break;
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let k;
      while ((k = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, k);
        buf = buf.slice(k + 2);
        const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) continue;
        let ev;
        try { ev = JSON.parse(data); } catch (_) { continue; }
        handle(ev);
      }
    }
    if (stop === 'refusal') throw new AiError('AI từ chối xử lý trang này', { fatal: false });
    if (stop === 'max_tokens') throw new AiError('Trang quá dài so với giới hạn trả lời của AI', { fatal: false });
    let json;
    try { json = JSON.parse(text); } catch (_) { throw new AiError('AI trả về dữ liệu không hợp lệ', { retry: true, after: 2 }); }
    usage.cost = (usage.input * mdl.inP + usage.output * mdl.outP) / 1e6;
    return { json, usage };
  }

  async function callGemini({ key, model, pdfB64, pngB64, pageNo, onProgress, signal }) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`;
    const body = {
      systemInstruction: { parts: [{ text: AI_SYSTEM }] },
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: pdfB64 ? 'application/pdf' : 'image/png', data: pdfB64 || pngB64 } },
          { text: `Rebuild page ${pageNo} of the document as JSON following the schema.` },
        ],
      }],
      generationConfig: { responseMimeType: 'application/json', responseJsonSchema: AI_SCHEMA, maxOutputTokens: 32768 },
    };
    let res;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal });
    } catch (e) {
      if (signal && signal.aborted) throw e;
      throw new AiError('Không kết nối được tới máy chủ Gemini (generativelanguage.googleapis.com). Kiểm tra kết nối Internet.', { retry: true, after: 3 });
    }
    if (!res.ok) {
      let err = {};
      try { err = (await res.json()).error || {}; } catch (_) { /* ignore */ }
      const msg = err.message || res.statusText || '';
      const details = JSON.stringify(err.details || []);
      if (/API_KEY_INVALID|API key not valid|API key expired/i.test(msg + details)) {
        throw new AiError('Khóa API Gemini không đúng hoặc đã hết hạn. Tạo khóa mới tại aistudio.google.com/apikey.', { fatal: true });
      }
      if (res.status === 404) throw new AiError(`Mô hình ${model} hiện không dùng được với khóa này`, { noModel: true });
      if (res.status === 403) throw new AiError('Khóa API Gemini không có quyền gọi mô hình này: ' + msg, { fatal: true });
      if (res.status === 429) {
        const m = /"retryDelay":"(\d+(?:\.\d+)?)s"/.exec(details);
        if (/per ?day|PerDay|daily/i.test(msg + details)) {
          throw new AiError(`Đã hết lượt miễn phí hôm nay của ${model}.`, { quota: true });
        }
        throw new AiError('Gemini giới hạn số lượt mỗi phút ở gói miễn phí, đang chờ để thử lại…', { retry: true, after: m ? Math.ceil(+m[1]) + 1 : 30 });
      }
      if (res.status >= 500) throw new AiError('Máy chủ Gemini đang bận, đang thử lại…', { retry: true, after: 8 });
      throw new AiError(`Lỗi Gemini (${res.status}): ${msg}`, { fatal: res.status === 400 && !/schema|too large|exceeds/i.test(msg) });
    }
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', text = '', finish = null, blocked = null;
    const usage = { input: 0, output: 0, cost: 0 };
    const handle = (ev) => {
      if (ev.error) throw new AiError('Lỗi Gemini: ' + (ev.error.message || 'không rõ'), { retry: true, after: 8 });
      if (ev.promptFeedback && ev.promptFeedback.blockReason) blocked = ev.promptFeedback.blockReason;
      const c = ev.candidates && ev.candidates[0];
      if (c) {
        for (const part of (c.content && c.content.parts) || []) {
          if (part.thought || typeof part.text !== 'string') continue;
          text += part.text;
        }
        if (c.finishReason) finish = c.finishReason;
        if (onProgress) onProgress(text.length);
      }
      const u = ev.usageMetadata;
      if (u) { usage.input = u.promptTokenCount || usage.input; usage.output = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0); }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let k;
      while ((k = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, k);
        buf = buf.slice(k + 2);
        const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
        if (!data) continue;
        let ev;
        try { ev = JSON.parse(data); } catch (_) { continue; }
        handle(ev);
      }
    }
    if (blocked) throw new AiError('Gemini từ chối xử lý trang này (' + blocked + ')');
    if (finish === 'MAX_TOKENS') throw new AiError('Trang quá dài so với giới hạn trả lời của Gemini');
    if (finish && finish !== 'STOP') throw new AiError('Gemini dừng giữa chừng (' + finish + ')');
    let json;
    try { json = JSON.parse(text); } catch (_) { throw new AiError('Gemini trả về dữ liệu không hợp lệ', { retry: true, after: 2 }); }
    return { json, usage };
  }

  async function callAiRetry(fn, args, progress) {
    let attempt = 0;
    for (;;) {
      try {
        return await fn(args);
      } catch (e) {
        attempt++;
        if (!(e instanceof AiError) || !e.retry || attempt >= 4) throw e;
        const wait = Math.min(60, (e.after || 4) * attempt);
        if (progress) progress(`${e.message} (${wait} giây)`);
        await new Promise((r) => setTimeout(r, wait * 1000));
      }
    }
  }

  const b64 = (bytes) => {
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  };

  /** Kết quả JSON của AI → mô hình trang. */
  async function aiToPage(json, local, page, st) {
    const W = local.width, H = local.height;
    const m = local.margins && local.margins.left ? { ...local.margins } : { top: 56, right: 56, bottom: 42, left: 70 };
    m.bottom = Math.min(m.bottom, 36);
    const tw = W - m.left - m.right;
    const font = mainFont(local.items) || 'Times New Roman';
    const mainSize = mainSizeOf(local.items) || 13;
    const run = (r) => ({
      text: String(r.t || '').normalize('NFC'), bold: !!r.b, italic: !!r.i, underline: !!r.u,
      size: r.sz > 3 && r.sz < 96 ? round2(r.sz) : mainSize, font,
      color: /^#?[0-9a-f]{6}$/i.test(r.c || '') && !/^#?0{6}$/.test(r.c) ? r.c.replace('#', '').toUpperCase() : null,
    });
    const AL = { left: 'left', center: 'center', right: 'right', justify: 'both' };
    const blocks = [];
    const images = [];
    let canvasP = null;
    for (const b of json.blocks || []) {
      if (b.kind === 'paragraph') {
        blocks.push({
          type: 'p', align: AL[b.align] || 'left', indLeft: clamp(+b.indent || 0, 0, tw * 0.8), firstLine: clamp(+b.first || 0, -tw / 2, tw / 2),
          before: clamp(+b.before || 0, 0, 72), after: 0, multiple: 1.1, runs: (b.runs || []).map(run).filter((r) => r.text),
        });
      } else if (b.kind === 'table') {
        const rowsIn = b.rows || [];
        // xếp ô vào lưới (giống HTML)
        const occ = [];
        const rows = rowsIn.map(() => ({ cells: [] }));
        let ncol = 0;
        rowsIn.forEach((row, r) => {
          occ[r] = occ[r] || [];
          let c = 0;
          for (const cell of row.cells || []) {
            while (occ[r][c]) c++;
            const cs = clamp(cell.cs | 0 || 1, 1, 60), rs = clamp(cell.rs | 0 || 1, 1, rowsIn.length - r);
            for (let rr = r; rr < r + rs; rr++) { occ[rr] = occ[rr] || []; for (let cc = c; cc < c + cs; cc++) occ[rr][cc] = true; }
            rows[r].cells.push({
              col: c, colspan: cs, rowspan: rs, vAlign: 'center',
              shade: /^#?[0-9a-f]{6}$/i.test(cell.shade || '') && !/^#?f{6}$/i.test(cell.shade) ? cell.shade.replace('#', '').toUpperCase() : null,
              paras: (cell.paras || []).map((p) => ({ type: 'p', align: AL[p.align] || 'left', before: 0, after: 0, multiple: 1.05, runs: (p.runs || []).map(run).filter((x) => x.text) })),
              borders: b.borders ? { top: true, bottom: true, left: true, right: true } : { top: false, bottom: false, left: false, right: false },
            });
            c += cs;
          }
          ncol = Math.max(ncol, occ[r].length);
        });
        if (!ncol) continue;
        let widths = (b.widths || []).slice(0, ncol).map((x) => Math.max(1, +x || 0));
        while (widths.length < ncol) widths.push(100 / ncol);
        const sum = widths.reduce((a, x) => a + x, 0);
        const cols = widths.map((x) => (x / sum) * tw);
        blocks.push({ type: 'table', cols, rows, borders: !!b.borders, padX: b.borders ? 4 : 1, x0: m.left });
        // Word gộp hai bảng liền nhau: chèn đoạn trống nhỏ
        blocks.push({ type: 'p', before: 0, after: 0, line: 4, lineRule: 'exact', runs: [], markSize: 1 });
      } else if (b.kind === 'image' && st.images) {
        const bx = { x0: clamp(b.x, 0, 1) * W, y0: clamp(b.y, 0, 1) * H, x1: clamp(b.x + b.w, 0, 1) * W, y1: clamp(b.y + b.h, 0, 1) * H };
        if (bx.x1 - bx.x0 < 4 || bx.y1 - bx.y0 < 4) continue;
        if (!canvasP) canvasP = renderPage(page, 2, false);
        const { canvas } = await canvasP;
        const im = await cropToBytes(canvas, 2, bx);
        if (im) images.push({ ...im, x: bx.x0, y: bx.y0, w: bx.x1 - bx.x0, h: bx.y1 - bx.y0, wrap: 'square' });
      }
    }
    if (canvasP) { const { canvas } = await canvasP; canvas.width = canvas.height = 0; }
    while (blocks.length && blocks[blocks.length - 1].type === 'p' && !blocks[blocks.length - 1].runs.length && blocks[blocks.length - 2] && blocks[blocks.length - 2].type !== 'table') blocks.pop();
    return { width: W, height: H, margins: m, blocks, images, ai: true };
  }

  function mainFont(items) {
    const c = new Map();
    for (const it of items || []) c.set(it.font, (c.get(it.font) || 0) + it.str.length);
    const e = [...c.entries()].sort((a, b) => b[1] - a[1])[0];
    return e && e[0];
  }
  function mainSizeOf(items) {
    const c = new Map();
    for (const it of items || []) c.set(round2(it.size), (c.get(round2(it.size)) || 0) + it.str.length);
    const e = [...c.entries()].sort((a, b) => b[1] - a[1])[0];
    return e && e[0];
  }

  // =====================================================================
  // 11. Điều phối chuyển đổi
  // =====================================================================
  async function convertPdf(entry, opt, target, progress) {
    const pdf = await M.openPdfJsInteractive(entry.bytes, entry.name);
    const st = {
      fixFont: opt.fixFont !== false, ocr: !!opt.ocr && (opt.engine || 'local') === 'local', images: opt.images !== false,
      fontKinds: new Map(), pitch: new Map(), legacy: new Set(), ocrPages: 0, scanNoOcr: 0, fontUse: new Map(),
    };
    const report = [];
    try {
      const idx = M.parseRanges(opt.pages, pdf.numPages, { unique: true });
      if (!idx.length) throw new Error('Không có trang nào được chọn');
      const pages = [];
      const gem = opt.engine === 'gemini';
      const ai = opt.engine === 'ai' || gem;
      let aiLib = null;
      const gModels = gem ? [opt.gModel, ...GEMINI_MODELS.map((m) => m.id).filter((id) => id !== opt.gModel && id !== 'gemini-pro-latest')] : [];
      let aiOff = false;
      if (ai) {
        if (gem && String(opt.gApiKey || '').trim().length < 20) throw new Error('Hãy nhập khóa API Gemini (tạo miễn phí tại aistudio.google.com/apikey)');
        if (!gem && !/^sk-ant-/.test(String(opt.apiKey || '').trim())) throw new Error('Hãy nhập khóa API Claude (bắt đầu bằng "sk-ant-")');
        try { aiLib = await M.PDFLib.PDFDocument.load(entry.bytes.slice(), { ignoreEncryption: false }); } catch (_) { aiLib = null; }
      }
      let cost = 0, aiFail = 0;
      for (let k = 0; k < idx.length; k++) {
        const pn = idx[k] + 1;
        const base = k / idx.length;
        const step = 1 / idx.length;
        progress(`Đang phân tích trang ${pn} (${k + 1}/${idx.length})…`, base);
        const local = await analyzePage(pdf, pn, st, (f) => progress(`Đang nhận dạng chữ (OCR) trang ${pn}… ${Math.round(f * 100)}%`, base + step * f * 0.9));
        local.pageNo = pn;
        if (!ai || aiOff) { pages.push(local); continue; }
        // ---- AI ----
        let pdfB64 = null, pngB64 = null;
        if (aiLib) {
          const one = await M.PDFLib.PDFDocument.create();
          const [p] = await one.copyPages(aiLib, [idx[k]]);
          one.addPage(p);
          pdfB64 = b64(await one.save({ useObjectStreams: true }));
        } else {
          const page = await pdf.getPage(pn);
          const { canvas } = await renderPage(page, 2, false);
          const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
          pngB64 = b64(new Uint8Array(await blob.arrayBuffer()));
          canvas.width = canvas.height = 0;
        }
        try {
          const t0 = Date.now();
          const args = {
            key: String(gem ? opt.gApiKey : opt.apiKey).trim(), model: gem ? gModels[0] : opt.model, pdfB64, pngB64, pageNo: pn,
            onProgress: (n) => progress(`AI đang dựng lại trang ${pn} (${k + 1}/${idx.length})… ${Math.round((Date.now() - t0) / 1000)} giây, ${n.toLocaleString('vi-VN')} ký tự`, base + step * 0.5),
          };
          let r;
          for (;;) {
            try {
              r = await callAiRetry(gem ? callGemini : callClaude, args, (m) => progress(m, base));
              break;
            } catch (e) {
              // mô hình Gemini không có / hết lượt trong ngày → thử mô hình kế tiếp
              if (gem && e instanceof AiError && (e.noModel || e.quota) && gModels.length > 1) {
                report.push(`${e.message} Chuyển sang ${gModels[1]}.`);
                gModels.shift();
                args.model = gModels[0];
                continue;
              }
              if (e instanceof AiError && (e.noModel || e.quota)) aiOff = true;
              throw e;
            }
          }
          const { json, usage } = r;
          cost += usage.cost;
          const page = await pdf.getPage(pn);
          const pg = await aiToPage(json, local, page, st);
          pg.pageNo = pn;
          pg.ai = true;
          pages.push(pg);
        } catch (e) {
          if (e instanceof AiError && e.fatal) throw e;
          aiFail++;
          report.push(aiOff ? `${e.message} Từ trang ${pn} trở đi dùng bộ chuyển đổi trên máy${e.quota ? '; lượt miễn phí sẽ được cấp lại vào ngày mai' : ''}.` : `Trang ${pn}: ${e.message} – đã dùng bộ chuyển đổi trên máy.`);
          pages.push(local);
        }
      }
      // ---- xuất tệp ----
      progress('Đang tạo tệp…', 0.98);
      const name = M.baseName(entry.name);
      const docFont = [...st.fontUse.entries()].sort((a, b) => b[1] - a[1])[0];
      if (st.legacy.size) report.unshift(`Đã chuyển font tiếng Việt cũ (${[...st.legacy].map((k) => (k === 'vni' ? 'VNI' : 'TCVN3/ABC')).join(', ')}) sang Unicode.`);
      if (st.ocrPages) report.unshift(`Đã nhận dạng chữ (OCR) ${st.ocrPages} trang scan.`);
      if (st.scanNoOcr) report.push(`${st.scanNoOcr} trang dạng ảnh được giữ nguyên ảnh (bật OCR để lấy chữ).`);
      const aiDone = pages.filter((p) => p.ai).length;
      if (gem) report.unshift(`Gemini đã xử lý ${aiDone}/${idx.length} trang.`);
      else if (ai) report.unshift(`AI đã xử lý ${aiDone}/${idx.length} trang – chi phí ước tính ~${cost < 0.01 ? '<0,01' : cost.toFixed(2).replace('.', ',')} USD.`);
      let out;
      if (target === 'docx') {
        const bytes = await M.office.buildDocx({ title: name, pages, defaultFont: docFont ? docFont[0] : 'Times New Roman', defaultSize: 12 });
        out = { name: `${name}.docx`, bytes, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
      } else {
        const sheets = pagesToSheets(pages, { perPage: opt.sheets !== 'one', tablesOnly: !!opt.tablesOnly });
        const bytes = await M.office.buildXlsx(sheets, { title: name, defaultFont: docFont ? docFont[0] : 'Times New Roman', defaultSize: 11 });
        out = { name: `${name}.xlsx`, bytes, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
      }
      out.report = report;
      return out;
    } finally {
      pdf.destroy();
    }
  }

  // =====================================================================
  // 12. Giao diện công cụ
  // =====================================================================
  const RANGE_HINT = 'Ví dụ: <code>1-3, 5, 8-</code> · để trống = tất cả trang';
  let savedKey = '', savedGKey = '';
  try { savedKey = localStorage.getItem(KEY_STORE) || ''; } catch (_) { savedKey = ''; }
  try { savedGKey = localStorage.getItem(GKEY_STORE) || ''; } catch (_) { savedGKey = ''; }

  function commonFields(extra) {
    return [
      { key: 'pages', type: 'text', label: 'Trang cần chuyển', placeholder: 'Tất cả trang', hint: RANGE_HINT },
      {
        key: 'engine', type: 'radio', label: 'Bộ chuyển đổi', default: 'local', options: [
          { value: 'local', label: 'Trên máy – miễn phí, riêng tư', hint: 'Không cần Internet, tệp không rời khỏi máy. Giữ bố cục, bảng, hình, kiểu chữ.' },
          { value: 'gemini', label: 'AI Gemini (Google) – có gói miễn phí', hint: 'Dùng khóa API miễn phí của Google AI Studio, giới hạn số trang mỗi phút và mỗi ngày. Các trang được gửi tới Google; dữ liệu gửi qua gói miễn phí có thể được Google dùng để cải thiện sản phẩm – không nên dùng cho tài liệu mật.' },
          { value: 'ai', label: 'AI Claude – chính xác nhất (trả phí)', hint: 'Dùng khóa API Claude của bạn, tính phí theo lượng dùng; các trang được gửi tới Anthropic để xử lý. Hợp với bản scan mờ, bảng phức tạp.' },
        ],
      },
      { key: 'ocr', type: 'checkbox', label: 'Tự nhận dạng chữ nếu là bản scan (OCR tiếng Việt)', default: true, showIf: (v) => v.engine === 'local' },
      { key: 'fixFont', type: 'checkbox', label: 'Tự sửa lỗi font tiếng Việt cũ (TCVN3/ABC, VNI → Unicode)', default: true },
      ...extra,
      {
        key: 'apiKey', type: 'password', label: 'Khóa API Claude', default: savedKey, placeholder: 'sk-ant-…', showIf: (v) => v.engine === 'ai',
        onChange: (v, api) => keyChanged('claude', v.apiKey, v.remember, api), onMount: (api) => keySync.claude.push(api),
        hint: 'Tạo khóa tại <a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>. Khóa chỉ lưu trên máy bạn.',
      },
      {
        key: 'model', type: 'select', label: 'Mô hình AI', default: AI_MODELS[0].id, showIf: (v) => v.engine === 'ai',
        options: AI_MODELS.map((m) => ({ value: m.id, label: m.label })),
        hint: 'Chi phí ước tính mỗi trang: Opus ~0,05–0,15 USD · Sonnet ~0,03–0,08 USD · Haiku &lt;0,01 USD (tuỳ độ dày chữ).',
      },
      { key: 'remember', type: 'checkbox', label: 'Ghi nhớ khóa API trên máy này', default: true, showIf: (v) => v.engine === 'ai', onChange: (v, api) => keyChanged('claude', v.apiKey, v.remember, api) },
      {
        key: 'gApiKey', type: 'password', label: 'Khóa API Gemini', default: savedGKey, placeholder: 'AIza…', showIf: (v) => v.engine === 'gemini',
        onChange: (v, api) => keyChanged('gemini', v.gApiKey, v.gRemember, api), onMount: (api) => keySync.gemini.push(api),
        hint: 'Tạo khóa miễn phí tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a> (đăng nhập tài khoản Google → Create API key). Khóa chỉ lưu trên máy bạn. Không bật thanh toán cho dự án thì Google không tính phí.',
      },
      {
        key: 'gModel', type: 'select', label: 'Mô hình Gemini', default: GEMINI_MODELS[0].id, showIf: (v) => v.engine === 'gemini',
        options: GEMINI_MODELS.map((m) => ({ value: m.id, label: m.label })),
        hint: 'Hết lượt miễn phí của mô hình đã chọn thì ứng dụng tự chuyển sang mô hình Gemini khác, sau đó tới bộ chuyển đổi trên máy.',
      },
      { key: 'gRemember', type: 'checkbox', label: 'Ghi nhớ khóa API trên máy này', default: true, showIf: (v) => v.engine === 'gemini', onChange: (v, api) => keyChanged('gemini', v.gApiKey, v.gRemember, api) },
    ];
  }

  // Lưu khóa ngay khi nhập (không cần bấm chuyển đổi) và đồng bộ giữa các công cụ Word/Excel
  const keySync = { claude: [], gemini: [] };
  function keyChanged(kind, key, remember, api) {
    const store = kind === 'gemini' ? GKEY_STORE : KEY_STORE;
    const field = kind === 'gemini' ? 'gApiKey' : 'apiKey';
    const k = String(key || '').trim();
    const ok = kind === 'gemini' ? k.length >= 20 : /^sk-ant-\S{20,}$/.test(k);
    try {
      if (remember && ok) {
        localStorage.setItem(store, k);
        api.status('✓ Đã lưu khóa trên máy này');
      } else if (!remember) {
        localStorage.removeItem(store);
        api.status(k ? 'Khóa sẽ không được lưu lại sau khi đóng ứng dụng' : '');
      } else {
        api.status(k ? (kind === 'gemini' ? 'Khóa Gemini chưa đúng dạng (bắt đầu bằng "AIza")' : 'Khóa chưa đúng dạng (bắt đầu bằng "sk-ant-")') : '');
      }
    } catch (_) { api.status('Không lưu được khóa trên máy này'); }
    // đồng bộ sang công cụ còn lại
    for (const other of keySync[kind]) if (other.set !== api.set && other.values()[field] !== k) other.set(field, k);
  }
  function saveKey(opt) {
    if (opt.engine === 'gemini') {
      try {
        if (opt.gRemember && opt.gApiKey) localStorage.setItem(GKEY_STORE, String(opt.gApiKey).trim());
        else if (!opt.gRemember) localStorage.removeItem(GKEY_STORE);
      } catch (_) { /* ignore */ }
      return;
    }
    if (opt.engine !== 'ai') return;
    try {
      if (opt.remember && opt.apiKey) localStorage.setItem(KEY_STORE, String(opt.apiKey).trim());
      else if (!opt.remember) localStorage.removeItem(KEY_STORE);
    } catch (_) { /* ignore */ }
  }

  async function runTool(target, { files, opt, progress }) {
    saveKey(opt);
    const e = files.file[0];
    const out = await convertPdf(e, opt, target, progress);
    if (out.report && out.report.length) M.toast(out.report.join(' '), 'info', 9000);
    return [out];
  }

  const TOOLS = [
    {
      id: 'pdf2word', group: 'Chuyển đổi', icon: '📝', name: 'PDF → Word',
      desc: 'Chuyển PDF sang Word (.docx) giữ bố cục, bảng, hình ảnh, kiểu chữ. Tự sửa lỗi font tiếng Việt cũ, nhận dạng chữ bản scan, hoặc dùng AI (Gemini miễn phí, Claude chính xác nhất).',
      runLabel: 'Chuyển sang Word',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: commonFields([{ key: 'images', type: 'checkbox', label: 'Giữ hình ảnh, logo, con dấu', default: true }]),
      run: (a) => runTool('docx', a),
    },
    {
      id: 'pdf2excel', group: 'Chuyển đổi', icon: '📊', name: 'PDF → Excel',
      desc: 'Chuyển bảng trong PDF sang Excel (.xlsx): giữ ô gộp, viền, chữ đậm; tự nhận số kiểu Việt Nam (1.234.567,5), ngày tháng, phần trăm.',
      runLabel: 'Chuyển sang Excel',
      inputs: [{ key: 'file', kind: 'pdf' }],
      fields: commonFields([
        { key: 'sheets', type: 'select', label: 'Trang tính', default: 'page', options: [{ value: 'page', label: 'Mỗi trang PDF một trang tính' }, { value: 'one', label: 'Gộp tất cả vào một trang tính' }] },
        { key: 'tablesOnly', type: 'checkbox', label: 'Chỉ lấy bảng (bỏ đoạn văn ngoài bảng)', default: false },
      ]),
      run: (a) => runTool('xlsx', a),
    },
  ];

  // Chèn ngay sau công cụ "PDF → Ảnh"
  const list = M.tools.TOOLS;
  const at = list.findIndex((t) => t.id === 'pdf2img');
  list.splice(at >= 0 ? at + 1 : list.length, 0, ...TOOLS);

  M.convert = {
    convertPdf, analyzePage, pagesToSheets, decodeTCVN3, decodeVNI, legacyByName, legacyByText, wordFont,
    aiToPage, callClaude, callGemini, AI_SCHEMA, ocrSupported,
    _internal: { buildLines, linesToParagraphs, lineAlign, firstWordWidth, detectRuledTables, parseGraphics, makeSampler, renderPage, ocrPage, getOcrWorker },
  };
})();
