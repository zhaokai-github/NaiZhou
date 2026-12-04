(function (global) {
  'use strict';

  const NZ = (global.NZ = global.NZ || {});
  const EPS = 1e-6;

  function round3(n) {
    return Math.round(n * 1000) / 1000;
  }

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function uid(prefix) {
    const rand = Math.random().toString(36).slice(2, 7);
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + rand;
  }

  function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function debounce(fn, wait) {
    let timer = null;
    return function () {
      const args = arguments;
      const ctx = this;
      clearTimeout(timer);
      timer = setTimeout(function () {
        fn.apply(ctx, args);
      }, wait);
    };
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDate(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  /* ------------------------------ time ------------------------------ */

  function parseTime(value, mode) {
    if (value === null || value === undefined || value === '') return NaN;

    if (typeof value === 'number') {
      if (!isFinite(value)) return NaN;
      if (mode === 'seconds') return round3(value);
      let seconds;
      // Excel stores a clock time as a fraction of a day.
      if (value >= 0 && value < 1) seconds = round3(value * 86400);
      else seconds = round3(value);
      if (mode === 'divide60') return round3(seconds / 60);
      if (mode === 'multiply60') return round3(seconds * 60);
      return seconds;
    }

    let s = String(value).trim();
    if (!s) return NaN;
    s = s.replace(/：/g, ':').replace(/．/g, '.').replace(/\s+/g, '');

    if (/^\d+(?:\.\d+)?$/.test(s)) {
      const n = parseFloat(s);
      if (mode === 'divide60') {
        // A decimal string can be an Excel time fraction exported to CSV.
        if (n >= 0 && n < 1) return round3(n * 1440);
        return round3(n / 60);
      }
      if (mode === 'multiply60') return round3(n * 60);
      return n;
    }

    // 1小时2分3秒 / 1h2m3s
    const unit = s.match(/^(?:(\d+(?:\.\d+)?)(?:小时|h))?(?:(\d+(?:\.\d+)?)(?:分|m))?(?:(\d+(?:\.\d+)?)(?:秒|s))?$/i);
    if (unit && (unit[1] || unit[2] || unit[3])) {
      return round3((parseFloat(unit[1] || 0) || 0) * 3600 + (parseFloat(unit[2] || 0) || 0) * 60 + (parseFloat(unit[3] || 0) || 0));
    }

    if (s.indexOf(':') >= 0) {
      const parts = s.split(':');
      if (parts.length === 2) {
        const a = parseFloat(parts[0]);
        const b = parseFloat(parts[1]);
        if (isFinite(a) && isFinite(b)) return round3(a * 60 + b);
      } else if (parts.length === 3) {
        const a = parseFloat(parts[0]);
        const b = parseFloat(parts[1]);
        const c = parseFloat(parts[2]);
        if (isFinite(a) && isFinite(b) && isFinite(c)) return round3(a * 3600 + b * 60 + c);
      }
    }

    return NaN;
  }

  function formatTime(seconds) {
    if (seconds === null || seconds === undefined || !isFinite(seconds)) return '—';
    let sec = Math.max(0, Number(seconds));
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec - h * 3600 - m * 60;
    let ss;
    if (Math.abs(s - Math.round(s)) < EPS) ss = pad2(Math.round(s));
    else ss = s.toFixed(1).padStart(4, '0');
    if (h > 0) return h + ':' + pad2(m) + ':' + ss;
    return pad2(m) + ':' + ss;
  }

  /* ----------------------------- numbers ----------------------------- */

  function parseNumber(value) {
    if (value === null || value === undefined || value === '') return 0;
    if (typeof value === 'number') return isFinite(value) ? value : 0;
    let s = String(value).trim().replace(/[,\uFF0C\s]/g, '');
    if (!s) return 0;
    let mul = 1;
    if (s.indexOf('万') >= 0) {
      mul = 10000;
      s = s.replace(/万/g, '');
    }
    const n = parseFloat(s.replace(/[^\d.\-]/g, ''));
    return isFinite(n) ? n * mul : 0;
  }

  function parseDamage(value) {
    return parseNumber(value);
  }

  function parseValue(value) {
    return parseNumber(value);
  }

  function formatNumber(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return Math.round(Number(n)).toLocaleString('zh-CN');
  }

  function formatPercent(n, digits) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return Number(n).toFixed(digits == null ? 1 : digits) + '%';
  }

  function reductionPercent(original, final) {
    if (!original || !isFinite(original)) return null;
    return (1 - final / original) * 100;
  }

  /* ------------------------------- CSV ------------------------------- */

  function countChar(text, ch) {
    let n = 0;
    for (let i = 0; i < text.length; i++) if (text[i] === ch) n++;
    return n;
  }

  function detectDelimiter(text) {
    const sample = String(text).split(/\r?\n/).slice(0, 6).join('\n');
    let best = ',';
    let bestCount = 0;
    const candidates = ['\t', ',', ';'];
    for (let i = 0; i < candidates.length; i++) {
      const count = countChar(sample, candidates[i]);
      if (count > bestCount) {
        bestCount = count;
        best = candidates[i];
      }
    }
    return best;
  }

  function parseCSV(text, delimiter) {
    let source = String(text == null ? '' : text).replace(/^\uFEFF/, '');
    const delim = delimiter || detectDelimiter(source);
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < source.length; i++) {
      const ch = source[i];
      if (inQuotes) {
        if (ch === '"') {
          if (source[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        row.push(field);
        field = '';
      } else if (ch === '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      } else if (ch === '\r') {
        // ignore CR; the LF handles the row break
      } else {
        field += ch;
      }
    }

    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    return rows;
  }

  function csvEscape(value) {
    const s = value === null || value === undefined ? '' : String(value);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function toCSV(rows) {
    return rows.map(function (row) {
      return row.map(csvEscape).join(',');
    }).join('\r\n');
  }

  /* ------------------------------ files ------------------------------ */

  function readFileAsArrayBuffer(file) {
    return new Promise(function (resolve, reject) {
      const reader = new FileReader();
      reader.onload = function () { resolve(reader.result); };
      reader.onerror = function () { reject(reader.error || new Error('读取文件失败')); };
      reader.readAsArrayBuffer(file);
    });
  }

  async function readFileAsText(file) {
    const buffer = await readFileAsArrayBuffer(file);
    let text = '';
    try {
      text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    } catch (err) {
      text = '';
    }
    if (!text || text.indexOf('\uFFFD') >= 0) {
      try {
        const gbk = new TextDecoder('gbk').decode(buffer);
        if (gbk) text = gbk;
      } catch (err) {
        // keep UTF-8 result
      }
    }
    return text.replace(/^\uFEFF/, '');
  }

  function download(filename, content, mime) {
    const type = mime || 'text/plain;charset=utf-8';
    const blob = content instanceof Blob ? content : new Blob([content], { type: type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1200);
  }

  /* ------------------------------ XLSX ------------------------------ */

  function parseXml(bytes) {
    const decoder = new TextDecoder('utf-8');
    let text = decoder.decode(bytes);
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length > 0) {
      throw new Error('xlsx 内部 XML 解析失败');
    }
    return doc;
  }

  function textOf(node) {
    if (!node) return '';
    const ts = node.getElementsByTagName('t');
    let out = '';
    for (let i = 0; i < ts.length; i++) {
      let parent = ts[i].parentNode;
      let skip = false;
      while (parent && parent !== node) {
        if (parent.nodeName === 'rPh') {
          skip = true;
          break;
        }
        parent = parent.parentNode;
      }
      if (!skip) out += ts[i].textContent || '';
    }
    return out;
  }

  function parseSharedStrings(bytes) {
    const doc = parseXml(bytes);
    const out = [];
    const sis = doc.getElementsByTagName('si');
    for (let i = 0; i < sis.length; i++) out.push(textOf(sis[i]));
    return out;
  }

  function resolveSheetPath(target) {
    if (!target) return '';
    let t = String(target).replace(/\\/g, '/');
    if (t.charAt(0) === '/') return t.slice(1);
    if (t.indexOf('xl/') === 0) return t;
    t = t.replace(/^\.\//, '');
    return 'xl/' + t;
  }

  function parseWorkbook(bytes, relsBytes) {
    const doc = parseXml(bytes);
    const rels = {};
    if (relsBytes) {
      const rdoc = parseXml(relsBytes);
      const rlist = rdoc.getElementsByTagName('Relationship');
      for (let i = 0; i < rlist.length; i++) {
        const id = rlist[i].getAttribute('Id');
        const target = rlist[i].getAttribute('Target');
        if (id && target) rels[id] = target;
      }
    }
    const out = [];
    const sheets = doc.getElementsByTagName('sheet');
    for (let i = 0; i < sheets.length; i++) {
      const name = sheets[i].getAttribute('name') || 'Sheet' + (i + 1);
      let rid = sheets[i].getAttribute('r:id');
      if (!rid) {
        try {
          rid = sheets[i].getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
        } catch (err) {
          rid = null;
        }
      }
      out.push({ name: name, path: resolveSheetPath(rels[rid] || '') });
    }
    return out;
  }

  function colToIndex(ref) {
    const letters = String(ref || '').replace(/[^A-Za-z]/g, '').toUpperCase();
    let n = 0;
    for (let i = 0; i < letters.length; i++) {
      n = n * 26 + (letters.charCodeAt(i) - 64);
    }
    return n - 1;
  }

  function parseSheet(bytes, sharedStrings) {
    const doc = parseXml(bytes);
    const rows = [];
    const rowEls = doc.getElementsByTagName('row');

    for (let r = 0; r < rowEls.length; r++) {
      const rowEl = rowEls[r];
      const rowNum = parseInt(rowEl.getAttribute('r') || String(r + 1), 10) || (r + 1);
      const cells = [];
      const cellEls = rowEl.getElementsByTagName('c');

      for (let c = 0; c < cellEls.length; c++) {
        const cell = cellEls[c];
        const ref = cell.getAttribute('r');
        const idx = ref ? colToIndex(ref) : c;
        const type = cell.getAttribute('t') || 'n';
        let value = '';

        if (type === 'inlineStr') {
          const inline = cell.getElementsByTagName('is')[0];
          value = textOf(inline);
        } else {
          const vEl = cell.getElementsByTagName('v')[0];
          const raw = vEl ? (vEl.textContent || '') : '';
          if (type === 's') {
            const si = parseInt(raw, 10);
            value = sharedStrings[si] == null ? '' : sharedStrings[si];
          } else if (type === 'str' || type === 'e') {
            value = raw;
          } else if (type === 'b') {
            value = raw === '1';
          } else if (raw === '') {
            value = '';
          } else {
            const num = parseFloat(raw);
            value = isNaN(num) ? raw : num;
          }
        }
        cells[idx] = value;
      }

      for (let i = 0; i < cells.length; i++) if (cells[i] === undefined) cells[i] = '';
      rows[rowNum - 1] = cells;
    }

    const out = [];
    for (let i = 0; i < rows.length; i++) out.push(rows[i] || []);
    return out;
  }

  function findEOCD(view, length) {
    const min = Math.max(0, length - 65557);
    for (let i = length - 22; i >= min; i--) {
      if (view.getUint32(i, true) === 0x06054b50) return i;
    }
    return -1;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('当前浏览器不支持直接解析 xlsx，请另存为 CSV 再导入，或使用最新版 Chrome / Edge');
    }
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    const buffer = await new Response(stream).arrayBuffer();
    return new Uint8Array(buffer);
  }

  async function unzip(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    const eocd = findEOCD(view, bytes.length);
    if (eocd < 0) throw new Error('不是有效的 xlsx 文件（找不到 zip 目录）');

    const total = view.getUint16(eocd + 10, true);
    const cdOffset = view.getUint32(eocd + 16, true);
    if (cdOffset === 0xFFFFFFFF) throw new Error('暂不支持 zip64 格式的 xlsx，请另存为普通 xlsx 或 CSV');

    const files = {};
    let p = cdOffset;
    const decoder = new TextDecoder('utf-8');

    for (let i = 0; i < total; i++) {
      if (view.getUint32(p, true) !== 0x02014b50) break;
      const method = view.getUint16(p + 10, true);
      const compSize = view.getUint32(p + 20, true);
      const nameLen = view.getUint16(p + 28, true);
      const extraLen = view.getUint16(p + 30, true);
      const commentLen = view.getUint16(p + 32, true);
      const localOffset = view.getUint32(p + 42, true);
      const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));

      const lh = localOffset;
      if (view.getUint32(lh, true) !== 0x04034b50) throw new Error('xlsx 压缩目录损坏');
      const lNameLen = view.getUint16(lh + 26, true);
      const lExtraLen = view.getUint16(lh + 28, true);
      const dataStart = lh + 30 + lNameLen + lExtraLen;
      const compressed = bytes.subarray(dataStart, dataStart + compSize);

      let data;
      if (method === 0) data = compressed;
      else if (method === 8) data = await inflateRaw(compressed);
      else throw new Error('xlsx 使用了不支持的压缩方式：' + method);

      files[name] = data;
      p += 46 + nameLen + extraLen + commentLen;
    }
    return files;
  }

  async function parseXlsx(buffer) {
    const files = await unzip(buffer);
    const sharedStrings = files['xl/sharedStrings.xml'] ? parseSharedStrings(files['xl/sharedStrings.xml']) : [];
    let sheetsMeta = [];

    if (files['xl/workbook.xml']) {
      sheetsMeta = parseWorkbook(
        files['xl/workbook.xml'],
        files['xl/_rels/workbook.xml.rels']
      );
    }

    if (!sheetsMeta.length) {
      const names = Object.keys(files).filter(function (n) {
        return /^xl\/worksheets\/sheet\d+\.xml$/.test(n);
      });
      names.sort(function (a, b) {
        const na = parseInt((a.match(/(\d+)\.xml$/) || [])[1] || '0', 10);
        const nb = parseInt((b.match(/(\d+)\.xml$/) || [])[1] || '0', 10);
        return na - nb;
      });
      sheetsMeta = names.map(function (n, i) {
        return { name: 'Sheet' + (i + 1), path: n };
      });
    }

    const sheets = [];
    for (let i = 0; i < sheetsMeta.length; i++) {
      const meta = sheetsMeta[i];
      let path = meta.path;
      if (!path || !files[path]) path = 'xl/worksheets/sheet' + (i + 1) + '.xml';
      if (!files[path]) continue;
      sheets.push({
        name: meta.name || 'Sheet' + (i + 1),
        rows: parseSheet(files[path], sharedStrings)
      });
    }

    if (!sheets.length) throw new Error('xlsx 里没有找到可读的工作表');
    return { sheets: sheets };
  }

  NZ.util = {
    EPS: EPS,
    round3: round3,
    clamp: clamp,
    escapeHtml: escapeHtml,
    uid: uid,
    deepClone: deepClone,
    debounce: debounce,
    formatDate: formatDate,
    parseTime: parseTime,
    formatTime: formatTime,
    parseNumber: parseNumber,
    parseDamage: parseDamage,
    parseValue: parseValue,
    formatNumber: formatNumber,
    formatPercent: formatPercent,
    reductionPercent: reductionPercent,
    detectDelimiter: detectDelimiter,
    parseCSV: parseCSV,
    toCSV: toCSV,
    readFileAsArrayBuffer: readFileAsArrayBuffer,
    readFileAsText: readFileAsText,
    download: download,
    parseXlsx: parseXlsx
  };
})(typeof window !== 'undefined' ? window : globalThis);
