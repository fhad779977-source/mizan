// قارئ وكاتب xlsx صغير بدون مكتبات خارجية (يعمل في Workers وNode 18+).
// القارئ يقرأ القيم المخزّنة (نتائج المعادلات) ولا يعدّل الملف الأصلي.

// ---------------- ZIP ----------------
const td = new TextDecoder();
const te = new TextEncoder();

async function inflateRaw(bytes) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function unzip(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('الملف ليس xlsx صالحًا');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('بنية zip غير صالحة');
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), cLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nameLen));
    const lNameLen = dv.getUint16(local + 26, true), lExtraLen = dv.getUint16(local + 28, true);
    const start = local + 30 + lNameLen + lExtraLen;
    files.set(name, { method, data: u8.subarray(start, start + csize) });
    p += 46 + nameLen + extraLen + cLen;
  }
  return {
    has: name => files.has(name),
    async text(name) {
      const f = files.get(name);
      if (!f) return null;
      if (f.method === 0) return td.decode(f.data);
      if (f.method === 8) return td.decode(await inflateRaw(f.data));
      throw new Error('ضغط غير مدعوم');
    }
  };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

export function zipStore(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameB = te.encode(name), data = typeof content === 'string' ? te.encode(content) : content;
    const crc = crc32(data);
    const lh = new Uint8Array(30 + nameB.length), lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameB.length, true); lh.set(nameB, 30);
    const ch = new Uint8Array(46 + nameB.length), cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameB.length, true); cv.setUint32(42, offset, true); ch.set(nameB, 46);
    parts.push(lh, data); central.push(ch);
    offset += lh.length + data.length;
  }
  const cSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cSize, true); ev.setUint32(16, offset, true);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((a, c) => a + c.length, 0));
  let o = 0; for (const c of all) { out.set(c, o); o += c.length; }
  return out;
}

// ---------------- القارئ ----------------
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');

export function colToNum(col) { let n = 0; for (const ch of col) n = n * 26 + ch.charCodeAt(0) - 64; return n; }
export function numToCol(n) { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); } return s; }

/** يقرأ الملف ويرجع { sheetNames, sheet(name) => { get('B7'), rows: Map(row => Map(col => value)) } } */
export async function readWorkbook(buf) {
  const z = await unzip(buf);
  const wb = await z.text('xl/workbook.xml');
  const rels = await z.text('xl/_rels/workbook.xml.rels');
  if (!wb || !rels) throw new Error('الملف ليس xlsx صالحًا');
  const relMap = new Map();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1], target = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && target) relMap.set(id, target.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }
  const sheets = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unesc(/name="([^"]*)"/.exec(m[0])[1]);
    const rid = /r:id="([^"]+)"/.exec(m[0])[1];
    sheets.push({ name, path: 'xl/' + relMap.get(rid) });
  }
  const sst = [];
  const sstXml = await z.text('xl/sharedStrings.xml');
  if (sstXml) {
    for (const si of sstXml.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      sst.push(unesc([...si[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join('')));
    }
  }
  const cache = new Map();
  async function sheet(name) {
    if (cache.has(name)) return cache.get(name);
    const s = sheets.find(x => x.name === name);
    if (!s) throw new Error(`الورقة «${name}» غير موجودة في الملف`);
    const xml = await z.text(s.path);
    const cells = new Map();
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], inner = c[2] || '';
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1];
      if (!ref) continue;
      const t = /t="([^"]+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let val = null;
      if (t === 's') val = v !== undefined ? sst[+v] : null;
      else if (t === 'inlineStr') val = unesc([...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''));
      else if (t === 'str' || t === 'e') val = v !== undefined ? unesc(v) : null;
      else if (t === 'b') val = v === '1';
      else if (v !== undefined) val = Number(v);
      if (val !== null && val !== '') cells.set(ref, val);
    }
    const api = {
      get: ref => cells.get(ref) ?? null,
      cells,
      /** أول صف في العمود يطابق النص (بعد تنظيف المسافات) */
      findRow(col, text, from = 1) {
        const clean = x => String(x).replace(/\s+/g, ' ').trim();
        let best = null;
        for (const [ref, val] of cells) {
          const m = /^([A-Z]+)(\d+)$/.exec(ref);
          if (m[1] === col && +m[2] >= from && typeof val === 'string' && clean(val) === clean(text)) {
            if (best === null || +m[2] < best) best = +m[2];
          }
        }
        return best;
      }
    };
    cache.set(name, api);
    return api;
  }
  return { sheetNames: sheets.map(s => s.name), sheet };
}

// ---------------- الكاتب ----------------
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * يكتب ملف xlsx. sheets = [{ name, rows: [[cell,...]], widths?: [n], headerRows?: 1 }]
 * الخلية: نص أو رقم أو null، أو { v, fmt: 'money'|'int'|'pct' }.
 */
export function writeWorkbook(sheets) {
  const fmtId = { money: 1, int: 2, pct: 3, text: 0 };
  const sheetXml = s => {
    const rowsXml = s.rows.map((row, ri) => {
      const r = ri + 1;
      const cells = row.map((cell, ci) => {
        if (cell === null || cell === undefined || cell === '') return '';
        const ref = numToCol(ci + 1) + r;
        const obj = typeof cell === 'object' ? cell : { v: cell };
        const header = ri < (s.headerRows ?? 1);
        let style = header ? 4 : (obj.fmt ? fmtId[obj.fmt] : 0);
        if (typeof obj.v === 'number' && Number.isFinite(obj.v)) {
          if (!header && !obj.fmt) style = Number.isInteger(obj.v) ? 2 : 1;
          return `<c r="${ref}" s="${style}"><v>${obj.v}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${esc(obj.v)}</t></is></c>`;
      }).join('');
      return `<row r="${r}">${cells}</row>`;
    }).join('');
    const cols = s.widths ? `<cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="${s.headerRows ?? 1}" topLeftCell="A${(s.headerRows ?? 1) + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rowsXml}</sheetData></worksheet>`;
  };
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF5EEE5"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="5"><xf/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="10" applyNumberFormat="1"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"><alignment wrapText="1" vertical="center"/></xf></cellXfs></styleSheet>`;
  const entries = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', styles],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])
  ];
  return zipStore(entries);
}
