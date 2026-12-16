/* MyPDF – tạo tệp Word (.docx) và Excel (.xlsx) từ mô hình tài liệu trung gian.
 *
 * Mô hình (đơn vị: point, 1pt = 1/72 inch):
 *   doc   = { title, pages: [page] }
 *   page  = { width, height, margins: {top,right,bottom,left}, blocks: [block], images: [image] }
 *   block = paragraph | table
 *   paragraph = { type:'p', align:'left|center|right|both', indLeft, indRight, firstLine,
 *                 before, line, lineRule:'exact'|'auto', runs:[run], keepNext }
 *   run   = { text, font, size, bold, italic, underline, color:'RRGGBB'|null }
 *   table = { type:'table', indent, cols:[width], rows:[{ height, header, cells:[cell] }] }
 *   cell  = { col, colspan, rowspan, paras:[paragraph], borders:{top,bottom,left,right}, shade, vAlign }
 *   image = { x, y, w, h, bytes(PNG/JPEG), mime, wrap:'square'|'none'|'inline', align }
 */
(function () {
  'use strict';
  const M = window.MyPDF;

  const TW = 20; // twip / pt
  const EMU = 12700; // EMU / pt

  // Bỏ ký tự điều khiển không hợp lệ trong XML
  // eslint-disable-next-line no-control-regex
  const BAD_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿\uD800-\uDFFF]/g;
  function esc(s) {
    return String(s ?? '').replace(BAD_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const tw = (pt) => Math.round((pt || 0) * TW);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

  // =====================================================================
  // DOCX
  // =====================================================================
  async function buildDocx(doc) {
    const zip = new JSZip();
    const media = []; // {name, bytes, rid}
    let docPrId = 1;
    const DEFAULT_FONT = doc.defaultFont || 'Times New Roman';

    function rPr(r) {
      const p = [];
      const f = r.font || DEFAULT_FONT;
      p.push(`<w:rFonts w:ascii="${esc(f)}" w:hAnsi="${esc(f)}" w:cs="${esc(f)}" w:eastAsia="${esc(f)}"/>`);
      if (r.bold) p.push('<w:b/><w:bCs/>');
      if (r.italic) p.push('<w:i/><w:iCs/>');
      if (r.color) p.push(`<w:color w:val="${esc(r.color)}"/>`);
      if (r.size) { const hp = Math.max(2, Math.round(r.size * 2)); p.push(`<w:sz w:val="${hp}"/><w:szCs w:val="${hp}"/>`); }
      if (r.underline) p.push('<w:u w:val="single"/>');
      if (r.vertAlign) p.push(`<w:vertAlign w:val="${r.vertAlign}"/>`);
      return p.length ? `<w:rPr>${p.join('')}</w:rPr>` : '';
    }

    function runXml(r) {
      // Tách dấu tab / xuống dòng thành phần tử riêng
      const parts = String(r.text ?? '').split(/(\t|\n)/);
      let inner = '';
      for (const s of parts) {
        if (s === '\t') inner += '<w:tab/>';
        else if (s === '\n') inner += '<w:br/>';
        else if (s) inner += `<w:t xml:space="preserve">${esc(s)}</w:t>`;
      }
      return `<w:r>${rPr(r)}${inner}</w:r>`;
    }

    function pPr(p, extra = '') {
      const x = [];
      if (p.keepNext) x.push('<w:keepNext/>');
      if (p.tabs && p.tabs.length) {
        x.push('<w:tabs>' + p.tabs.map((t) => `<w:tab w:val="${t.align || 'left'}" w:pos="${tw(t.pos)}"/>`).join('') + '</w:tabs>');
      }
      const sp = [];
      sp.push(`w:before="${tw(p.before)}"`);
      sp.push(`w:after="${tw(p.after)}"`);
      if (p.line && p.lineRule === 'exact') sp.push(`w:line="${tw(p.line)}" w:lineRule="exact"`);
      else if (p.line && p.lineRule === 'atLeast') sp.push(`w:line="${tw(p.line)}" w:lineRule="atLeast"`);
      else sp.push(`w:line="${Math.round((p.multiple || 1.15) * 240)}" w:lineRule="auto"`);
      x.push(`<w:spacing ${sp.join(' ')}/>`);
      const ind = [];
      if (p.indLeft) ind.push(`w:left="${tw(p.indLeft)}"`);
      if (p.indRight) ind.push(`w:right="${tw(p.indRight)}"`);
      if (p.firstLine > 0) ind.push(`w:firstLine="${tw(p.firstLine)}"`);
      else if (p.firstLine < 0) ind.push(`w:hanging="${tw(-p.firstLine)}"`);
      if (ind.length) x.push(`<w:ind ${ind.join(' ')}/>`);
      if (p.align && p.align !== 'left') x.push(`<w:jc w:val="${p.align}"/>`);
      const mark = p.runs && p.runs.length ? rPr({ ...p.runs[0], text: '' }) : (p.markSize ? rPr({ size: p.markSize }) : '');
      return `<w:pPr>${x.join('')}${mark}${extra}</w:pPr>`;
    }

    function paraXml(p, extra = '', prefixRuns = '') {
      return `<w:p>${pPr(p, extra)}${prefixRuns}${(p.runs || []).map(runXml).join('')}</w:p>`;
    }

    function addMedia(img) {
      const ext = /jpe?g/.test(img.mime || '') ? 'jpeg' : 'png';
      const name = `image${media.length + 1}.${ext}`;
      const rid = `rIdImg${media.length + 1}`;
      media.push({ name, bytes: img.bytes, rid, ext });
      return rid;
    }

    function graphicXml(rid, cx, cy, id, name) {
      return '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
        '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
        '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
        `<pic:nvPicPr><pic:cNvPr id="${id}" name="${esc(name)}"/><pic:cNvPicPr/></pic:nvPicPr>` +
        `<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
        `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
        '</pic:pic></a:graphicData></a:graphic>';
    }

    function imageRun(img) {
      const rid = addMedia(img);
      const id = docPrId++;
      const cx = Math.max(1, Math.round(img.w * EMU));
      const cy = Math.max(1, Math.round(img.h * EMU));
      const name = `Hình ${id}`;
      const frame = '<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>';
      if (img.wrap === 'inline') {
        return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">' +
          `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>` +
          `<wp:docPr id="${id}" name="${esc(name)}"/>${frame}${graphicXml(rid, cx, cy, id, name)}` +
          '</wp:inline></w:drawing></w:r>';
      }
      const wrap = img.wrap === 'none' ? '<wp:wrapNone/>' : '<wp:wrapSquare wrapText="bothSides"/>';
      return '<w:r><w:drawing>' +
        `<wp:anchor distT="0" distB="0" distL="57150" distR="57150" simplePos="0" relativeHeight="${251658240 + id}" behindDoc="${img.behind ? 1 : 0}" locked="0" layoutInCell="1" allowOverlap="1">` +
        '<wp:simplePos x="0" y="0"/>' +
        `<wp:positionH relativeFrom="page"><wp:posOffset>${Math.round(img.x * EMU)}</wp:posOffset></wp:positionH>` +
        `<wp:positionV relativeFrom="page"><wp:posOffset>${Math.round(img.y * EMU)}</wp:posOffset></wp:positionV>` +
        `<wp:extent cx="${cx}" cy="${cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/>${wrap}` +
        `<wp:docPr id="${id}" name="${esc(name)}"/>${frame}${graphicXml(rid, cx, cy, id, name)}` +
        '</wp:anchor></w:drawing></w:r>';
    }

    function borderXml(tag, on) {
      return on ? `<w:${tag} w:val="single" w:sz="4" w:space="0" w:color="000000"/>` : `<w:${tag} w:val="nil"/>`;
    }

    function tableXml(t) {
      const ncol = t.cols.length;
      const total = t.cols.reduce((a, b) => a + b, 0);
      let x = '<w:tbl><w:tblPr>' +
        `<w:tblW w:w="${tw(total)}" w:type="dxa"/>` +
        (t.align ? `<w:jc w:val="${t.align}"/>` : '') +
        (t.indent ? `<w:tblInd w:w="${tw(t.indent)}" w:type="dxa"/>` : '') +
        '<w:tblLayout w:type="fixed"/>' +
        `<w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="${tw(t.padX ?? 4)}" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="${tw(t.padX ?? 4)}" w:type="dxa"/></w:tblCellMar>` +
        '<w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/>' +
        '</w:tblPr><w:tblGrid>' + t.cols.map((w) => `<w:gridCol w:w="${tw(w)}"/>`).join('') + '</w:tblGrid>';

      // Lưới ô bị chiếm bởi ô gộp dọc
      const covered = t.rows.map(() => new Array(ncol).fill(null));
      t.rows.forEach((row, ri) => {
        for (const c of row.cells) {
          for (let rr = ri; rr < Math.min(t.rows.length, ri + (c.rowspan || 1)); rr++) {
            for (let cc = c.col; cc < Math.min(ncol, c.col + (c.colspan || 1)); cc++) covered[rr][cc] = { cell: c, start: rr === ri };
          }
        }
      });

      t.rows.forEach((row, ri) => {
        x += '<w:tr><w:trPr><w:cantSplit/>' +
          (row.height ? `<w:trHeight w:val="${tw(row.height)}" w:hRule="${row.exact ? 'exact' : 'atLeast'}"/>` : '') +
          (row.header ? '<w:tblHeader/>' : '') + '</w:trPr>';
        let ci = 0;
        while (ci < ncol) {
          const cov = covered[ri][ci];
          if (cov && cov.cell.col === ci) {
            const c = cov.cell;
            const span = Math.min(c.colspan || 1, ncol - ci);
            const width = t.cols.slice(ci, ci + span).reduce((a, b) => a + b, 0);
            const b = c.borders || { top: t.borders, bottom: t.borders, left: t.borders, right: t.borders };
            let tcPr = `<w:tcW w:w="${tw(width)}" w:type="dxa"/>`;
            if (span > 1) tcPr += `<w:gridSpan w:val="${span}"/>`;
            if ((c.rowspan || 1) > 1) tcPr += cov.start ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>';
            tcPr += `<w:tcBorders>${borderXml('top', b.top)}${borderXml('left', b.left)}${borderXml('bottom', b.bottom)}${borderXml('right', b.right)}</w:tcBorders>`;
            if (c.shade) tcPr += `<w:shd w:val="clear" w:color="auto" w:fill="${esc(c.shade)}"/>`;
            tcPr += `<w:vAlign w:val="${c.vAlign || 'top'}"/>`;
            let body = '';
            if (cov.start && c.paras && c.paras.length) body = c.paras.map((p) => paraXml(p)).join('');
            else body = `<w:p>${pPr({ before: 0, after: 0, line: 1, lineRule: 'atLeast', markSize: (c.paras && c.paras[0] && c.paras[0].runs[0] && c.paras[0].runs[0].size) || 0 })}</w:p>`;
            x += `<w:tc><w:tcPr>${tcPr}</w:tcPr>${body}</w:tc>`;
            ci += span;
          } else {
            // Ô trống (lưới không đều)
            const w = t.cols[ci];
            x += `<w:tc><w:tcPr><w:tcW w:w="${tw(w)}" w:type="dxa"/><w:tcBorders>${borderXml('top', false)}${borderXml('left', false)}${borderXml('bottom', false)}${borderXml('right', false)}</w:tcBorders></w:tcPr><w:p/></w:tc>`;
            ci++;
          }
        }
        x += '</w:tr>';
      });
      return x + '</w:tbl>';
    }

    function sectPr(page) {
      const W = page.width, H = page.height;
      const m = page.margins || { top: 72, right: 72, bottom: 72, left: 72 };
      const land = W > H;
      return '<w:sectPr>' +
        `<w:pgSz w:w="${tw(W)}" w:h="${tw(H)}"${land ? ' w:orient="landscape"' : ''}/>` +
        `<w:pgMar w:top="${tw(m.top)}" w:right="${tw(m.right)}" w:bottom="${tw(m.bottom)}" w:left="${tw(m.left)}" w:header="${tw(Math.min(m.top, 36))}" w:footer="${tw(Math.min(m.bottom, 36))}" w:gutter="0"/>` +
        '<w:cols w:space="720"/></w:sectPr>';
    }

    let body = '';
    doc.pages.forEach((page, pi) => {
      const last = pi === doc.pages.length - 1;
      const blocks = page.blocks.slice();
      const imgs = (page.images || []).filter((im) => im.wrap !== 'inline');
      let imgRuns = imgs.map(imageRun).join('');
      // Neo hình vào đoạn văn đầu tiên của trang (vị trí tuyệt đối so với trang)
      if (imgRuns && !(blocks[0] && blocks[0].type === 'p')) {
        blocks.unshift({ type: 'p', before: 0, after: 0, line: 1, lineRule: 'exact', runs: [], markSize: 1 });
      }
      blocks.forEach((b, bi) => {
        const isLast = bi === blocks.length - 1;
        if (b.type === 'table') {
          body += tableXml(b);
          if (isLast && !last) body += `<w:p>${pPr({ before: 0, after: 0, line: 1, lineRule: 'exact', markSize: 1 }, sectPr(page))}</w:p>`;
          return;
        }
        if (b.type === 'img') {
          body += `<w:p>${pPr({ ...b, runs: [] }, isLast && !last ? sectPr(page) : '')}${imageRun({ ...b.image, wrap: 'inline' })}</w:p>`;
          return;
        }
        const pre = bi === 0 ? imgRuns : '';
        if (bi === 0) imgRuns = '';
        body += paraXml(b, isLast && !last ? sectPr(page) : '', pre);
      });
      if (!blocks.length && !last) body += `<w:p>${pPr({ before: 0, after: 0 }, sectPr(page))}</w:p>`;
      if (last) body += sectPr(page);
    });
    if (!doc.pages.length) body = '<w:p/><w:sectPr/>';

    const NS = 'xmlns:wpc="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
      'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
      'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
      'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
    zip.file('word/document.xml', `${XML_HEAD}<w:document ${NS}><w:body>${body}</w:body></w:document>`);

    zip.file('word/styles.xml', XML_HEAD +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr>' +
      `<w:rFonts w:ascii="${esc(DEFAULT_FONT)}" w:hAnsi="${esc(DEFAULT_FONT)}" w:cs="${esc(DEFAULT_FONT)}" w:eastAsia="${esc(DEFAULT_FONT)}"/>` +
      `<w:sz w:val="${Math.round((doc.defaultSize || 12) * 2)}"/><w:szCs w:val="${Math.round((doc.defaultSize || 12) * 2)}"/>` +
      '<w:lang w:val="vi-VN" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault>' +
      '<w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
      '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>' +
      '</w:styles>');

    zip.file('word/settings.xml', XML_HEAD +
      '<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/>' +
      '<w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat>' +
      '</w:settings>');

    let rels = '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '<Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>';
    for (const m of media) {
      rels += `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.name}"/>`;
      zip.file('word/media/' + m.name, m.bytes, { createFolders: false });
    }
    zip.file('word/_rels/document.xml.rels', `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`);

    zip.file('[Content_Types].xml', XML_HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/>' +
      '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      '</Types>');
    zip.file('_rels/.rels', XML_HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>');
    addProps(zip, doc.title, 'Microsoft Office Word');
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }

  function addProps(zip, title, app) {
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    zip.file('docProps/core.xml', XML_HEAD +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${esc(title || '')}</dc:title><dc:creator>MyPDF</dc:creator>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
      '</cp:coreProperties>');
    zip.file('docProps/app.xml', XML_HEAD +
      '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
      `<Application>${esc(app)}</Application></Properties>`);
  }

  // =====================================================================
  // XLSX
  // =====================================================================

  /** Nhận diện số/ngày kiểu Việt Nam & quốc tế. Trả về { v, fmt } hoặc null. */
  function parseCellValue(raw) {
    let s = String(raw ?? '').trim();
    if (!s || s.length > 40) return null;
    let neg = false;
    let pct = false;
    // Ngày dd/mm/yyyy
    let m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
    if (m) {
      const d = +m[1], mo = +m[2], y = +m[3];
      if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12 && y >= 1900 && y <= 2200) {
        const serial = (Date.UTC(y, mo - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;
        return { v: serial, fmt: 'date' };
      }
      return null;
    }
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
    if (/^[-−–]\s*\d/.test(s)) { neg = !neg; s = s.replace(/^[-−–]\s*/, ''); }
    if (/%$/.test(s)) { pct = true; s = s.slice(0, -1).trim(); }
    s = s.replace(/^[+]/, '').replace(/\s?(đ|₫|VNĐ|VND|đồng)$/i, '').replace(/[   ]/g, (c, i, str) => (/\d/.test(str[i - 1] || '') && /\d/.test(str[i + 1] || '') ? '' : c));
    if (!/^\d/.test(s)) return null;
    if (/^0\d/.test(s) && !/^0[.,]\d/.test(s)) return null; // mã số, số điện thoại…
    let num = null;
    let dec = 0;
    if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) { // 1.234.567,89
      const [a, b] = s.split(',');
      num = +(a.replace(/\./g, '') + (b ? '.' + b : ''));
      dec = b ? b.length : 0;
    } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) { // 1,234,567.89
      const [a, b] = s.split('.');
      num = +(a.replace(/,/g, '') + (b ? '.' + b : ''));
      dec = b ? b.length : 0;
    } else if (/^\d+,\d+$/.test(s)) { // 12,5
      num = +s.replace(',', '.');
      dec = s.split(',')[1].length;
    } else if (/^\d+(\.\d+)?$/.test(s)) {
      if (s.replace('.', '').length > 15) return null;
      num = +s;
      dec = s.includes('.') ? s.split('.')[1].length : 0;
    }
    if (num == null || !isFinite(num)) return null;
    if (neg) num = -num;
    if (pct) return { v: num / 100, fmt: dec ? 'pct2' : 'pct' };
    const grouped = /[.,]\d{3}/.test(s) && !(dec && /^\d+[.,]\d+$/.test(s));
    if (dec) return { v: num, fmt: grouped ? 'num2' : 'dec' + Math.min(dec, 4) };
    return { v: num, fmt: grouped || Math.abs(num) >= 10000 ? 'int' : 'gen' };
  }

  function colName(i) {
    let s = '';
    i++;
    while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }

  /**
   * sheets = [{ name, cols:[widthPt], rows:[{ height, cells:[{ c, text, bold, italic, size, font, color, align, vAlign, wrap, border, shade, colspan, rowspan, parse }] }] }]
   */
  async function buildXlsx(sheets, { title, defaultFont = 'Times New Roman', defaultSize = 11 } = {}) {
    const zip = new JSZip();
    const fonts = [];
    const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    const xfs = [];
    const fontIdx = new Map(), fillIdx = new Map(), borderIdx = new Map(), xfIdx = new Map();
    const NUMFMT = { gen: 0, int: 3, num2: 4, pct: 9, pct2: 10, date: 164, dec1: 165, dec2: 166, dec3: 167, dec4: 168 };

    function font(f) {
      const k = JSON.stringify(f);
      if (!fontIdx.has(k)) {
        fontIdx.set(k, fonts.length);
        fonts.push(`<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}<sz val="${f.sz}"/>${f.color ? `<color rgb="FF${f.color}"/>` : '<color theme="1"/>'}<name val="${esc(f.name)}"/><family val="2"/></font>`);
      }
      return fontIdx.get(k);
    }
    function fill(color) {
      if (!color) return 0;
      if (!fillIdx.has(color)) { fillIdx.set(color, fills.length); fills.push(`<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`); }
      return fillIdx.get(color);
    }
    function border(b) {
      if (!b || !(b.top || b.bottom || b.left || b.right)) return 0;
      const k = `${+!!b.left}${+!!b.right}${+!!b.top}${+!!b.bottom}`;
      if (!borderIdx.has(k)) {
        const e = (t, on) => (on ? `<${t} style="thin"><color indexed="64"/></${t}>` : `<${t}/>`);
        borderIdx.set(k, borders.length);
        borders.push(`<border>${e('left', b.left)}${e('right', b.right)}${e('top', b.top)}${e('bottom', b.bottom)}<diagonal/></border>`);
      }
      return borderIdx.get(k);
    }
    function xf(st) {
      const fId = font({ name: st.font || defaultFont, sz: st.size || defaultSize, b: !!st.bold, i: !!st.italic, color: st.color || null });
      const fl = fill(st.shade);
      const bd = border(st.border);
      const nf = NUMFMT[st.fmt || 'gen'] || 0;
      const k = [fId, fl, bd, nf, st.align || '', st.vAlign || '', st.wrap ? 1 : 0].join('|');
      if (!xfIdx.has(k)) {
        xfIdx.set(k, xfs.length);
        const al = [];
        if (st.align && st.align !== 'left') al.push(`horizontal="${st.align === 'both' ? 'justify' : st.align}"`);
        al.push(`vertical="${st.vAlign === 'center' ? 'center' : st.vAlign === 'bottom' ? 'bottom' : 'top'}"`);
        if (st.wrap) al.push('wrapText="1"');
        xfs.push(`<xf numFmtId="${nf}" fontId="${fId}" fillId="${fl}" borderId="${bd}" xfId="0"${nf ? ' applyNumberFormat="1"' : ''} applyFont="1"${fl ? ' applyFill="1"' : ''}${bd ? ' applyBorder="1"' : ''} applyAlignment="1"><alignment ${al.join(' ')}/></xf>`);
      }
      return xfIdx.get(k);
    }
    xf({}); // kiểu mặc định = 0

    const usedNames = new Set();
    function sheetName(n, i) {
      let s = String(n || `Trang ${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || `Sheet${i + 1}`;
      let base = s, k = 2;
      while (usedNames.has(s.toLowerCase())) s = `${base.slice(0, 27)} (${k++})`;
      usedNames.add(s.toLowerCase());
      return s;
    }

    const wbSheets = [];
    sheets.forEach((sh, si) => {
      const name = sheetName(sh.name, si);
      const merges = [];
      sh.rows.forEach((row, ri) => {
        const r = ri + 1;
        let cells = '';
        const sorted = (row.cells || []).slice().sort((a, b) => a.c - b.c);
        for (const cell of sorted) {
          const ref = colName(cell.c) + r;
          const text = String(cell.text ?? '');
          let parsed = cell.parse === false ? null : parseCellValue(text);
          const st = { ...cell, fmt: parsed ? parsed.fmt : 'gen', wrap: cell.wrap || /\n/.test(text) };
          const s = xf(st);
          if (parsed) cells += `<c r="${ref}" s="${s}"><v>${parsed.v}</v></c>`;
          else if (text) cells += `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
          else cells += `<c r="${ref}" s="${s}"/>`;
          if ((cell.colspan || 1) > 1 || (cell.rowspan || 1) > 1) {
            merges.push(`${ref}:${colName(cell.c + (cell.colspan || 1) - 1)}${r + (cell.rowspan || 1) - 1}`);
          }
        }
        // Ô bị gộp vẫn cần kiểu viền để hiển thị đúng
        for (const cell of sorted) {
          if (!cell.border) continue;
          for (let rr = 0; rr < (cell.rowspan || 1); rr++) {
            for (let cc = 0; cc < (cell.colspan || 1); cc++) {
              if (!rr && !cc) continue;
              (sh._extra || (sh._extra = [])).push({ r: r + rr, c: cell.c + cc, s: xf({ ...cell, fmt: 'gen' }) });
            }
          }
        }
        (sh._rows || (sh._rows = [])).push({ r, ht: row.height, cells });
      });
      // Gộp các ô phụ (của vùng gộp) vào đúng hàng
      const extra = new Map();
      (sh._extra || []).forEach((e) => {
        if (!extra.has(e.r)) extra.set(e.r, []);
        extra.get(e.r).push(e);
      });
      const rowMap = new Map((sh._rows || []).map((x) => [x.r, x]));
      for (const r of extra.keys()) if (!rowMap.has(r)) rowMap.set(r, { r, cells: '' });
      const allRows = [...rowMap.values()].sort((a, b) => a.r - b.r);
      let data = '';
      for (const row of allRows) {
        let cells = row.cells;
        const ex = extra.get(row.r);
        if (ex) {
          // chèn và sắp xếp lại theo cột
          const list = [];
          cells.replace(/<c r="([A-Z]+)\d+"[\s\S]*?(?:<\/c>|\/>)/g, (all, col) => { list.push({ col: colIndex(col), xml: all }); return ''; });
          ex.forEach((e) => { if (!list.some((l) => l.col === e.c)) list.push({ col: e.c, xml: `<c r="${colName(e.c)}${row.r}" s="${e.s}"/>` }); });
          list.sort((a, b) => a.col - b.col);
          cells = list.map((l) => l.xml).join('');
        }
        data += `<row r="${row.r}"${row.ht ? ` ht="${Math.round(row.ht * 4) / 4}" customHeight="1"` : ''}>${cells}</row>`;
      }
      const cols = (sh.cols || []).map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${clamp(+(w / 5.25 + 0.7).toFixed(2), 2, 120)}" customWidth="1"/>`).join('');
      const xml = XML_HEAD +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheetViews><sheetView workbookViewId="0"${si === 0 ? ' tabSelected="1"' : ''}/></sheetViews>` +
        `<sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ''}` +
        `<sheetData>${data}</sheetData>` +
        (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '') +
        '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
        (sh.landscape ? '<pageSetup orientation="landscape"/>' : '') +
        '</worksheet>';
      zip.file(`xl/worksheets/sheet${si + 1}.xml`, xml);
      wbSheets.push(name);
    });
    if (!wbSheets.length) {
      zip.file('xl/worksheets/sheet1.xml', XML_HEAD + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>');
      wbSheets.push('Sheet1');
    }

    zip.file('xl/workbook.xml', XML_HEAD +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<bookViews><workbookView/></bookViews><sheets>' +
      wbSheets.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rIdS${i + 1}"/>`).join('') +
      '</sheets></workbook>');
    zip.file('xl/_rels/workbook.xml.rels', XML_HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      wbSheets.map((n, i) => `<Relationship Id="rIdS${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
      '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>');
    zip.file('xl/styles.xml', XML_HEAD +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="5"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.0"/><numFmt numFmtId="166" formatCode="0.00"/><numFmt numFmtId="167" formatCode="0.000"/><numFmt numFmtId="168" formatCode="0.0000"/></numFmts>' +
      `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
      `<fills count="${fills.length}">${fills.join('')}</fills>` +
      `<borders count="${borders.length}">${borders.join('')}</borders>` +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      `<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>');
    zip.file('[Content_Types].xml', XML_HEAD +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      wbSheets.map((n, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
      '</Types>');
    zip.file('_rels/.rels', XML_HEAD +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
      '</Relationships>');
    addProps(zip, title, 'Microsoft Excel');
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  }

  function colIndex(name) {
    let n = 0;
    for (const ch of name) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  }

  M.office = { buildDocx, buildXlsx, parseCellValue, colName };
})();
