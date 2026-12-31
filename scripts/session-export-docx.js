'use strict';

const zlib = require('node:zlib');
const { redactText } = require('./session-export-doc.js');

const REPO_URL = 'https://github.com/Ghost64847/WorkDaddy';
const MAX_CELL_PREVIEW = 600;

const DOCX_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'clean-print',
    name: '简约印刷',
    nameEn: 'Clean Print',
    description: '白纸黑字、翡翠绿点缀，清晰利落，适合日常打印与阅读。',
  }),
  Object.freeze({
    id: 'matcha-print',
    name: '护眼手账打印版',
    nameEn: 'Matcha Print',
    description: '柔和抹茶绿标题与浅色底纹提示框，延续护眼观感并保持打印清晰。',
  }),
  Object.freeze({
    id: 'academic',
    name: '学术留白',
    nameEn: 'Academic',
    description: '古典衬线字体、细灰分隔线与宽松留白，适合正式归档与学术留存。',
  }),
]);

const TEMPLATE_STYLES = {
  'clean-print': {
    accent: '16a34a',
    accentSoft: 'dcfce7',
    accentLighter: 'f0fdf4',
    ink: '111827',
    muted: '6b7280',
    hairline: 'e5e7eb',
    codeBg: 'f8fafc',
    codeBorder: 'e2e8f0',
    inlineCodeBg: 'f1f5f9',
    quoteBg: 'f0fdf4',
    ascii: 'Segoe UI',
    hAnsi: 'Segoe UI',
    eastAsia: 'Microsoft YaHei',
    mono: 'Consolas',
    bodySize: 21,
    codeSize: 18,
    titleSize: 44,
  },
  'matcha-print': {
    accent: '3b6d11',
    accentSoft: 'e3efd4',
    accentLighter: 'f3f7ee',
    ink: '2b3a26',
    muted: '67755f',
    hairline: 'd9e5cc',
    codeBg: 'f3f7ee',
    codeBorder: 'cfdec1',
    inlineCodeBg: 'eaf1e2',
    quoteBg: 'f3f7ee',
    ascii: 'Segoe UI',
    hAnsi: 'Segoe UI',
    eastAsia: 'Microsoft YaHei',
    mono: 'Consolas',
    bodySize: 22,
    codeSize: 19,
    titleSize: 40,
  },
  academic: {
    accent: '1f2937',
    accentSoft: 'e5e7eb',
    accentLighter: 'f9fafb',
    ink: '1f2937',
    muted: '6b7280',
    hairline: 'd1d5db',
    codeBg: 'f7f7f5',
    codeBorder: 'd1d5db',
    inlineCodeBg: 'f3f4f6',
    quoteBg: 'f9fafb',
    ascii: 'Georgia',
    hAnsi: 'Georgia',
    eastAsia: 'SimSun',
    mono: 'Consolas',
    bodySize: 21,
    codeSize: 18,
    titleSize: 42,
  },
};

const DEFAULT_TEMPLATE = 'matcha-print';

let activeTemplateStyle = TEMPLATE_STYLES[DEFAULT_TEMPLATE];

function getTemplate(id) {
  const tpl = DOCX_TEMPLATES.find((item) => item.id === id)
    || DOCX_TEMPLATES.find((item) => item.id === DEFAULT_TEMPLATE);
  return { meta: tpl, style: TEMPLATE_STYLES[tpl.id] };
}

/* ------------------------------------------------------------------ */
/* XML helpers                                                         */
/* ------------------------------------------------------------------ */

const INVALID_XML_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

function stripInvalidXml(value) {
  return String(value == null ? '' : value).replace(INVALID_XML_RE, '');
}

function escapeXml(value) {
  return stripInvalidXml(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&apos;',
  }[ch]));
}

function run(text, opts) {
  const o = opts || {};
  const plain = stripInvalidXml(text);
  if (!plain) return '';
  const rPr = [];
  if (o.mono) {
    const m = o.mono === true ? 'Consolas' : String(o.mono);
    rPr.push('<w:rFonts w:ascii="' + m + '" w:hAnsi="' + m + '" w:eastAsia="' + activeTemplateStyle.eastAsia + '"/>');
  } else {
    const f = activeTemplateStyle;
    rPr.push('<w:rFonts w:ascii="' + f.ascii + '" w:hAnsi="' + f.hAnsi + '" w:eastAsia="' + f.eastAsia + '"/>');
  }
  if (o.bold) rPr.push('<w:b/><w:bCs/>');
  if (o.italic) rPr.push('<w:i/><w:iCs/>');
  if (o.color) rPr.push('<w:color w:val="' + o.color + '"/>');
  if (o.size) rPr.push('<w:sz w:val="' + o.size + '"/><w:szCs w:val="' + o.size + '"/>');
  if (o.letterSpacing) rPr.push('<w:spacing w:val="' + o.letterSpacing + '"/>');
  if (o.shading) rPr.push('<w:shd w:val="clear" w:color="auto" w:fill="' + o.shading + '"/>');
  const rPrXml = rPr.length ? '<w:rPr>' + rPr.join('') + '</w:rPr>' : '';
  return '<w:r>' + rPrXml + '<w:t xml:space="preserve">' + escapeXml(plain) + '</w:t></w:r>';
}

function para(innerXml, opts) {
  const o = opts || {};
  const pPr = [];
  if (o.style) pPr.push('<w:pStyle w:val="' + o.style + '"/>');
  if (o.keepNext) pPr.push('<w:keepNext/>');
  if (o.keepLines) pPr.push('<w:keepLines/>');
  if (o.widowControl !== false) pPr.push('<w:widowControl/>');
  if (o.tabs) pPr.push(o.tabs);
  if (o.border) pPr.push('<w:pBdr>' + o.border + '</w:pBdr>');
  if (o.shading) pPr.push('<w:shd w:val="clear" w:color="auto" w:fill="' + o.shading + '"/>');
  if (o.spacing) pPr.push('<w:spacing ' + o.spacing + '/>');
  if (o.indent) pPr.push('<w:ind ' + o.indent + '/>');
  if (o.align) pPr.push('<w:jc w:val="' + o.align + '"/>');
  if (o.outlineLvl) pPr.push('<w:outlineLvl w:val="' + o.outlineLvl + '"/>');
  const pPrXml = pPr.length ? '<w:pPr>' + pPr.join('') + '</w:pPr>' : '';
  return '<w:p>' + pPrXml + (innerXml || '') + '</w:p>';
}

function leftBorder(color, size, space) {
  return '<w:left w:val="single" w:sz="' + (size || 24) + '" w:space="' + (space == null ? 8 : space) + '" w:color="' + color + '"/>';
}

function bottomBorder(color, size) {
  return '<w:bottom w:val="single" w:sz="' + (size || 6) + '" w:space="4" w:color="' + color + '"/>';
}

function fieldXml(instr, placeholder, T, size) {
  const rPr = '<w:rPr><w:color w:val="' + T.muted + '"/><w:sz w:val="' + (size || 16) + '"/><w:szCs w:val="' + (size || 16) + '"/></w:rPr>';
  return '<w:r>' + rPr + '<w:fldChar w:fldCharType="begin"/></w:r>'
    + '<w:r>' + rPr + '<w:instrText xml:space="preserve"> ' + instr + ' </w:instrText></w:r>'
    + '<w:r>' + rPr + '<w:fldChar w:fldCharType="separate"/></w:r>'
    + '<w:r>' + rPr + '<w:t>' + escapeXml(placeholder) + '</w:t></w:r>'
    + '<w:r>' + rPr + '<w:fldChar w:fldCharType="end"/></w:r>';
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

function brXml() {
  return '<w:r><w:br/></w:r>';
}

function formatTimestamp(isoOrMs) {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs || '');
  if (!Number.isFinite(ms) || !ms) return '';
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
    + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function formatInt(value) {
  return Math.round(Number(value) || 0).toLocaleString('en-US');
}

function formatPercent(value) {
  const n = Number(value) || 0;
  return (Math.round(n * 10) / 10).toString() + '%';
}

function truncate(text, limit) {
  const s = String(text == null ? '' : text);
  const cap = limit || MAX_CELL_PREVIEW;
  if (s.length <= cap) return s;
  return s.slice(0, cap) + '…';
}

function makeRedactor(options) {
  const opts = options || {};
  const shouldRedactSecrets = opts.redact !== false;
  const shouldMaskPaths = opts.maskPaths === true;
  if (!shouldRedactSecrets && !shouldMaskPaths && !opts.maskContacts && !opts.maskPii && !opts.maskEmails && !opts.maskPhones) {
    return (value) => String(value == null ? '' : value);
  }
  return (value) => {
    let out = String(value == null ? '' : value);
    if (shouldRedactSecrets) {
      out = redactText(out, {
        maskPaths: shouldMaskPaths,
        maskContacts: opts.maskContacts === true || opts.maskPii === true,
        maskEmails: opts.maskEmails === true,
        maskPhones: opts.maskPhones === true,
      }).text;
      out = out.replace(/\bBearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{4,}/gi, 'Bearer [REDACTED]');
    } else if (shouldMaskPaths) {
      out = out.replace(/([A-Za-z]:\\\\Users\\\\)[^\\/\s"'<>|:*?]+/gi, '$1<user>')
        .replace(/([A-Za-z]:\\Users\\)[^\\/\s"'<>|:*?]+/gi, '$1<user>')
        .replace(/([A-Za-z]:\/Users\/)[^/\s"'<>|:*?]+/gi, '$1<user>')
        .replace(/(\/Users\/)[^/\s"'<>]+/g, '$1<user>')
        .replace(/(\/home\/)[^/\s"'<>]+/g, '$1<user>');
    }
    return out;
  };
}

/* ------------------------------------------------------------------ */
/* Markdown rendering                                                  */
/* ------------------------------------------------------------------ */

function inlineRuns(raw, T, opts) {
  const o = opts || {};
  const text = String(raw == null ? '' : raw);
  const out = [];
  const segments = text.split(/(`[^`\n]+`)/g);
  for (const segment of segments) {
    if (!segment) continue;
    if (segment.length > 2 && segment.charAt(0) === '`' && segment.charAt(segment.length - 1) === '`') {
      out.push(run(segment.slice(1, -1), {
        mono: T.mono,
        color: T.accent,
        shading: T.inlineCodeBg,
        size: o.size ? Math.max(14, o.size - 2) : 19,
      }));
      continue;
    }
    const boldSegments = segment.split(/(\*\*[^*\n]+\*\*)/g);
    for (const bit of boldSegments) {
      if (!bit) continue;
      if (bit.length > 4 && bit.startsWith('**') && bit.endsWith('**')) {
        out.push(run(bit.slice(2, -2), { bold: true, color: o.color, size: o.size }));
      } else {
        out.push(run(bit, { color: o.color, size: o.size }));
      }
    }
  }
  return out.join('');
}

function inlineWithBreaks(raw, T, opts) {
  const lines = String(raw == null ? '' : raw).replace(/\r\n?/g, '\n').split('\n');
  return lines.map((line) => inlineRuns(line, T, opts)).join(brXml());
}

function isTableSeparator(line) {
  if (!line || line.indexOf('-') === -1 || line.indexOf('|') === -1) return false;
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitTableRow(line) {
  let s = String(line || '').trim();
  if (s.charAt(0) === '|') s = s.slice(1);
  if (s.charAt(s.length - 1) === '|' && s.charAt(s.length - 2) !== '\\') s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function tableAlign(cell) {
  const t = String(cell || '').trim();
  const left = t.charAt(0) === ':';
  const right = t.charAt(t.length - 1) === ':';
  if (left && right) return 'center';
  if (right) return 'right';
  return 'left';
}

function cellXml(innerXml, opts) {
  const o = opts || {};
  const tcPr = [];
  if (o.width) tcPr.push('<w:tcW w:w="' + o.width + '" w:type="dxa"/>');
  if (o.shading) tcPr.push('<w:shd w:val="clear" w:color="auto" w:fill="' + o.shading + '"/>');
  tcPr.push('<w:vAlign w:val="center"/>');
  const tcPrXml = tcPr.length ? '<w:tcPr>' + tcPr.join('') + '</w:tcPr>' : '';
  return '<w:tc>' + tcPrXml + innerXml + '</w:tc>';
}

function tableXml(rowsXml, opts) {
  const o = opts || {};
  const borderColor = o.borderColor;
  const borders = '<w:tblBorders>'
    + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((side) =>
      '<w:' + side + ' w:val="single" w:sz="' + (o.borderSize || 4) + '" w:space="0" w:color="' + borderColor + '"/>'
    ).join('')
    + '</w:tblBorders>';
  const tblPr = '<w:tblPr>'
    + '<w:tblW w:w="' + (o.totalWidth || 9746) + '" w:type="dxa"/>'
    + '<w:tblInd w:w="0" w:type="dxa"/>'
    + borders
    + '<w:tblCellMar><w:top w:w="70" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="70" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar>'
    + '<w:tblLayout w:type="fixed"/>'
    + '</w:tblPr>';
  const grid = '<w:tblGrid>'
    + (o.colWidths || []).map((w) => '<w:gridCol w:w="' + w + '"/>').join('')
    + '</w:tblGrid>';
  return '<w:tbl>' + tblPr + grid + rowsXml.join('') + '</w:tbl>';
}

function markdownTableXml(headers, rows, aligns, T) {
  const colCount = Math.max(1, headers.length);
  const total = 9746;
  const colWidth = Math.floor(total / colCount);
  const colWidths = new Array(colCount).fill(colWidth);
  colWidths[colWidths.length - 1] = total - colWidth * (colCount - 1);
  const rowsXml = [];
  const headerCells = headers.map((cell, idx) => cellXml(
    para(inlineRuns(cell, T, { size: 19, color: T.ink }), {
      spacing: 'w:before="0" w:after="0" w:line="260" w:lineRule="auto"',
      align: aligns[idx] === 'left' ? null : aligns[idx],
    }),
    { width: colWidths[idx], shading: T.accentSoft }
  )).join('');
  rowsXml.push('<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' + headerCells + '</w:tr>');
  for (const row of rows) {
    const cells = headers.map((_, idx) => cellXml(
      para(inlineWithBreaks(row[idx] || '', T, { size: 19, color: T.ink }), {
        spacing: 'w:before="0" w:after="0" w:line="260" w:lineRule="auto"',
        align: aligns[idx] === 'left' ? null : aligns[idx],
      }),
      { width: colWidths[idx] }
    )).join('');
    rowsXml.push('<w:tr><w:trPr><w:cantSplit/></w:trPr>' + cells + '</w:tr>');
  }
  return tableXml(rowsXml, {
    borderColor: T.hairline,
    borderSize: 4,
    totalWidth: total,
    colWidths,
  });
}

function codeBlockXml(code, lang, T) {
  const total = 9746;
  const lines = String(code == null ? '' : code).replace(/\r\n?/g, '\n').split('\n');
  const runs = [];
  if (lang) {
    runs.push(run(String(lang).toUpperCase(), { mono: T.mono, color: T.muted, size: 15, bold: true }));
    runs.push(brXml());
  }
  lines.forEach((line, idx) => {
    if (idx > 0) runs.push(brXml());
    const cleaned = stripInvalidXml(line);
    if (cleaned) {
      runs.push('<w:r><w:rPr><w:rFonts w:ascii="' + T.mono + '" w:hAnsi="' + T.mono + '" w:eastAsia="' + T.eastAsia + '"/>'
        + '<w:color w:val="' + T.ink + '"/><w:sz w:val="' + T.codeSize + '"/><w:szCs w:val="' + T.codeSize + '"/></w:rPr>'
        + '<w:t xml:space="preserve">' + escapeXml(cleaned) + '</w:t></w:r>');
    }
  });
  const inner = para(runs.join('') || run(' ', { mono: T.mono, size: T.codeSize }), {
    spacing: 'w:before="0" w:after="0" w:line="276" w:lineRule="auto"',
  });
  const cell = cellXml(inner, { width: total, shading: T.codeBg });
  const borders = '<w:tblBorders>'
    + ['top', 'left', 'bottom', 'right'].map((side) =>
      '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="' + T.codeBorder + '"/>'
    ).join('')
    + '</w:tblBorders>';
  const tblPr = '<w:tblPr><w:tblW w:w="' + total + '" w:type="dxa"/><w:tblInd w:w="0" w:type="dxa"/>'
    + borders
    + '<w:tblCellMar><w:top w:w="110" w:type="dxa"/><w:left w:w="160" w:type="dxa"/><w:bottom w:w="110" w:type="dxa"/><w:right w:w="160" w:type="dxa"/></w:tblCellMar>'
    + '<w:tblLayout w:type="fixed"/></w:tblPr>';
  return '<w:tbl>' + tblPr + '<w:tblGrid><w:gridCol w:w="' + total + '"/></w:tblGrid><w:tr>' + cell + '</w:tr></w:tbl>'
    + para('', { spacing: 'w:before="0" w:after="60" w:line="120" w:lineRule="auto"' });
}

function isSpecialLine(lines, index) {
  const line = lines[index] || '';
  if (!line.trim()) return true;
  if (/^\s*(`{3,}|~{3,})/.test(line)) return true;
  if (/^#{1,6}\s/.test(line)) return true;
  if (/^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) return true;
  if (/^\s*>/.test(line)) return true;
  if (/^\s{0,3}(?:[-+*]|\d{1,6}[.)])\s+/.test(line)) return true;
  if (line.includes('|') && isTableSeparator(lines[index + 1])) return true;
  return false;
}

function renderMarkdown(markdown, T, opts) {
  const o = opts || {};
  const lines = String(markdown == null ? '' : markdown).replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i += 1; continue; }

    const fence = line.match(/^(`{3,}|~{3,})\s*([\w.+-]*)\s*$/);
    if (fence) {
      const markerChar = fence[1].charAt(0);
      const markerLen = fence[1].length;
      const closeRe = new RegExp('^\\s*' + (markerChar === '`' ? '`' : '~') + '{' + markerLen + ',}\\s*$');
      const codeLines = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      out.push(codeBlockXml(codeLines.join('\n'), fence[2] || '', T));
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const level = Math.min(3, heading[1].length);
      const size = level === 1 ? 30 : level === 2 ? 26 : 23;
      out.push(para(inlineRuns(heading[2], T, { size, color: T.accent }), {
        style: 'Heading' + level,
        keepNext: true,
        spacing: 'w:before="' + (level === 1 ? 260 : 200) + '" w:after="100" w:line="300" w:lineRule="auto"',
      }));
      i += 1;
      continue;
    }

    if (/^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      out.push(para('', {
        border: bottomBorder(T.hairline, 6),
        spacing: 'w:before="80" w:after="120" w:line="240" w:lineRule="auto"',
      }));
      i += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoteLines = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      const innerRuns = quoteLines.map((ql) => inlineRuns(ql, T, { size: 20, color: T.muted })).join(brXml());
      out.push(para(innerRuns, {
        border: leftBorder(T.accent, 18, 8),
        shading: T.quoteBg,
        indent: 'w:left="220" w:right="120"',
        spacing: 'w:before="80" w:after="140" w:line="320" w:lineRule="auto"',
      }));
      continue;
    }

    if (line.includes('|') && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const seps = splitTableRow(lines[i + 1]);
      const aligns = headers.map((_, idx) => tableAlign(seps[idx]));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|') && !/^\s*(?:#{1,6}\s|>)/.test(lines[i])) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      out.push(markdownTableXml(headers, rows, aligns, T));
      out.push(para('', { spacing: 'w:before="0" w:after="60" w:line="120" w:lineRule="auto"' }));
      continue;
    }

    const ulMatch = line.match(/^\s{0,3}[-+*]\s+(.+)$/);
    const olMatch = line.match(/^\s{0,3}(\d{1,6})[.)]\s+(.+)$/);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const itemRe = ordered ? /^\s{0,3}(\d{1,6})[.)]\s+(.+)$/ : /^\s{0,3}[-+*]\s+(.+)$/;
      while (i < lines.length) {
        const m = lines[i].match(itemRe);
        if (!m) break;
        const marker = ordered ? m[1] + '. ' : '• ';
        const body = ordered ? m[2] : m[1];
        out.push(para(
          run(marker, { color: T.accent, bold: true, size: o.size || 20 })
            + inlineRuns(body, T, { size: o.size || 20, color: o.color }),
          {
            indent: 'w:left="360" w:hanging="220"',
            spacing: 'w:before="0" w:after="70" w:line="300" w:lineRule="auto"',
          }
        ));
        i += 1;
      }
      continue;
    }

    const paraLines = [];
    while (i < lines.length && !isSpecialLine(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length) {
      const runs = paraLines.map((textLine) => inlineRuns(textLine, T, { size: o.size || T.bodySize, color: o.color })).join(brXml());
      out.push(para(runs, {
        spacing: 'w:before="0" w:after="120" w:line="336" w:lineRule="auto"',
      }));
    } else {
      i += 1;
    }
  }
  return out.join('');
}

/* ------------------------------------------------------------------ */
/* Document sections                                                   */
/* ------------------------------------------------------------------ */

function renderTitleBlock(data, meta, T, redact) {
  const title = redact(data.title || '未命名会话');
  const out = [];
  out.push(para(
    run(meta.name + ' · ' + meta.nameEn.toUpperCase(), {
      color: T.accent,
      bold: true,
      size: 17,
      letterSpacing: 30,
    }),
    { spacing: 'w:before="0" w:after="100" w:line="260" w:lineRule="auto"', keepNext: true }
  ));
  out.push(para(run(title, { color: T.ink, bold: true, size: T.titleSize }), {
    spacing: 'w:before="0" w:after="120" w:line="320" w:lineRule="auto"',
    keepNext: true,
  }));
  out.push(para(run(meta.description, { color: T.muted, size: 18 }), {
    border: bottomBorder(T.accent, 12),
    spacing: 'w:before="0" w:after="260" w:line="280" w:lineRule="auto"',
  }));
  return out.join('');
}

function renderMetaTable(data, T, redact, turns) {
  const stats = data.stats && typeof data.stats === 'object' ? data.stats : {};
  const toolTotal = turns.reduce((sum, turn) => sum + (Array.isArray(turn && turn.tools) ? turn.tools.length : 0), 0);
  const turnCount = stats.turns != null ? stats.turns : turns.length;
  const started = formatTimestamp(data.startedAt);
  const ended = formatTimestamp(data.endedAt);
  const range = (started || ended)
    ? (started || '未知') + ' 至 ' + (ended || '未知')
    : '未知';
  const tokenLine = formatInt(stats.totalTokens)
    + '（输入 ' + formatInt(stats.inputTokens)
    + ' / 输出 ' + formatInt(stats.outputTokens)
    + ' / 缓存读取 ' + formatInt(stats.cacheReadTokens) + '）';
  const rows = [
    ['模型', data.model ? redact(data.model) : '未知'],
    ['会话 ID', data.sessionId ? redact(data.sessionId) : '未知'],
    ['起止时间', range],
    ['Token 总量', tokenLine],
    ['缓存命中率', formatPercent(stats.hitRate)],
    ['轮次', formatInt(turnCount) + ' 条消息'],
    ['工具调用', formatInt(toolTotal) + ' 次工具调用 · ' + formatInt(stats.calls) + ' 次模型调用'],
  ];
  const labelWidth = 2100;
  const valueWidth = 9746 - labelWidth;
  const rowsXml = rows.map(([label, value]) => {
    const labelCell = cellXml(
      para(run(label, { color: T.accent, bold: true, size: 18 }), {
        spacing: 'w:before="0" w:after="0" w:line="260" w:lineRule="auto"',
      }),
      { width: labelWidth, shading: T.accentLighter }
    );
    const valueCell = cellXml(
      para(inlineRuns(value, T, { size: 18, color: T.ink }), {
        spacing: 'w:before="0" w:after="0" w:line="260" w:lineRule="auto"',
      }),
      { width: valueWidth }
    );
    return '<w:tr>' + labelCell + valueCell + '</w:tr>';
  });
  return tableXml(rowsXml, {
    borderColor: T.hairline,
    borderSize: 4,
    totalWidth: 9746,
    colWidths: [labelWidth, valueWidth],
  }) + para('', { spacing: 'w:before="0" w:after="80" w:line="120" w:lineRule="auto"' });
}

function renderTurnHeader(turn, T, redact) {
  const num = String(turn.index || 0).padStart(2, '0');
  const isUser = turn.role === 'user';
  const roleLabel = isUser ? '用户' : '助手';
  const runs = [
    run(num, { color: T.accent, bold: true, size: 30 }),
    run('  ' + roleLabel, { color: T.ink, bold: true, size: 25 }),
  ].join('');
  const metaBits = [];
  if (turn.timestamp) {
    const ts = formatTimestamp(turn.timestamp);
    if (ts) metaBits.push(ts);
  }
  if (turn.model) metaBits.push('模型 ' + redact(turn.model));
  const out = [];
  const headerRuns = [
    run(num, { color: T.accent, bold: true, size: 26 }),
    run('  ' + roleLabel, { color: T.ink, bold: true, size: 24 }),
  ];
  if (metaBits.length) {
    headerRuns.push(run('   ·   ' + metaBits.join(' · '), { color: T.muted, size: 17 }));
  }
  out.push(para(headerRuns.join(''), {
    border: leftBorder(T.accent, 16, 10),
    indent: 'w:left="140" w:right="60"',
    spacing: 'w:before="240" w:after="100" w:line="300" w:lineRule="auto"',
    keepNext: true,
    keepLines: true,
  }));
  return out.join('');
}

function renderThinking(thinking, T, redact) {
  const out = [];
  const content = String(thinking || '').trim();
  if (!content) return '';
  out.push(para(
    run('思考过程 / Reasoning', { color: T.accent, bold: true, size: 17, letterSpacing: 10 })
      + run('  ' + formatInt(content.length) + ' 字符', { color: T.muted, size: 16 }),
    {
      border: leftBorder(T.accent, 18, 8),
      shading: T.accentLighter,
      indent: 'w:left="120"',
      spacing: 'w:before="140" w:after="80" w:line="260" w:lineRule="auto"',
      keepNext: true,
    }
  ));
  out.push(renderMarkdown(redact(content), T, { size: 18, color: T.muted }));
  return out.join('');
}

function statusMeta(status, T) {
  if (status === 'success') return { label: '成功', color: T.accent };
  if (status === 'error') return { label: '失败', color: 'dc2626' };
  return { label: '待完成', color: T.muted };
}

function renderTools(tools, T, redact) {
  if (!Array.isArray(tools) || !tools.length) return '';
  const out = [];
  out.push(para(
    run('工具调用 / Tools', { color: T.accent, bold: true, size: 17, letterSpacing: 10 })
      + run('  ' + tools.length + ' 项', { color: T.muted, size: 16 }),
    {
      border: leftBorder(T.accent, 18, 8),
      shading: T.accentLighter,
      indent: 'w:left="120"',
      spacing: 'w:before="140" w:after="80" w:line="260" w:lineRule="auto"',
      keepNext: true,
    }
  ));
  const colWidths = [500, 1800, 850, 3298, 3298];
  const headers = ['#', '工具', '状态', '参数摘要', '输出摘要'];
  const headerCells = headers.map((label, idx) => cellXml(
    para(run(label, { color: T.ink, bold: true, size: 18 }), {
      spacing: 'w:before="0" w:after="0" w:line="240" w:lineRule="auto"',
    }),
    { width: colWidths[idx], shading: T.accentSoft }
  )).join('');
  const rowsXml = ['<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' + headerCells + '</w:tr>'];
  tools.forEach((tool, idx) => {
    const t = tool && typeof tool === 'object' ? tool : {};
    const st = statusMeta(t.status, T);
    const cells = [
      para(run(String(idx + 1), { color: T.muted, size: 18 }), { spacing: 'w:before="0" w:after="0" w:line="240" w:lineRule="auto"' }),
      para(inlineRuns(redact(t.name || 'tool'), T, { size: 18, color: T.ink }), { spacing: 'w:before="0" w:after="0" w:line="240" w:lineRule="auto"' }),
      para(run(st.label, { color: st.color, bold: true, size: 18 }), { spacing: 'w:before="0" w:after="0" w:line="240" w:lineRule="auto"' }),
      para(inlineWithBreaks(truncate(redact(t.argsPreview || ''), MAX_CELL_PREVIEW), T, { size: 16, color: T.muted }), { spacing: 'w:before="0" w:after="0" w:line="240" w:lineRule="auto"' }),
      para(inlineWithBreaks(truncate(redact(t.outputPreview || ''), MAX_CELL_PREVIEW), T, { size: 16, color: T.muted }), { spacing: 'w:before="0" w:after="0" w:line="240" w:lineRule="auto"' }),
    ].map((p, cellIdx) => cellXml(p, { width: colWidths[cellIdx] })).join('');
    rowsXml.push('<w:tr><w:trPr><w:cantSplit/></w:trPr>' + cells + '</w:tr>');
  });
  out.push(tableXml(rowsXml, {
    borderColor: T.hairline,
    borderSize: 4,
    totalWidth: 9746,
    colWidths,
  }));
  out.push(para('', { spacing: 'w:before="0" w:after="60" w:line="120" w:lineRule="auto"' }));
  return out.join('');
}

function renderFiles(files, T, redact) {
  if (!Array.isArray(files) || !files.length) return '';
  const joined = files.map((file) => redact(file)).join('、');
  return para(
    run('文件变更：', { color: T.ink, bold: true, size: 18 })
      + run(joined, { color: T.muted, size: 17, mono: T.mono }),
    {
      spacing: 'w:before="80" w:after="80" w:line="260" w:lineRule="auto"',
      indent: 'w:left="120"',
    }
  );
}

function renderUsage(usage, T) {
  if (!usage || typeof usage !== 'object') return '';
  const text = 'Token：输入 ' + formatInt(usage.input)
    + ' · 输出 ' + formatInt(usage.output)
    + ' · 缓存读取 ' + formatInt(usage.cacheRead);
  return para(run(text, { color: T.muted, size: 16 }), {
    spacing: 'w:before="60" w:after="120" w:line="240" w:lineRule="auto"',
    indent: 'w:left="120"',
  });
}

/* ------------------------------------------------------------------ */
/* OOXML parts                                                         */
/* ------------------------------------------------------------------ */

function buildContentTypesXml() {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
    + '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
    + '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>'
    + '</Types>';
}

function buildRootRelsXml() {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
    + '</Relationships>';
}

function buildDocumentRelsXml() {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>'
    + '</Relationships>';
}

function buildStylesXml(T) {
  const fontAttrs = 'w:ascii="' + T.ascii + '" w:hAnsi="' + T.hAnsi + '" w:eastAsia="' + T.eastAsia + '" w:cs="' + T.ascii + '"';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + '<w:docDefaults>'
    + '<w:rPrDefault><w:rPr>'
    + '<w:rFonts ' + fontAttrs + '/>'
    + '<w:color w:val="' + T.ink + '"/>'
    + '<w:sz w:val="' + T.bodySize + '"/><w:szCs w:val="' + T.bodySize + '"/>'
    + '<w:lang w:val="en-US" w:eastAsia="zh-CN"/>'
    + '</w:rPr></w:rPrDefault>'
    + '<w:pPrDefault><w:pPr><w:widowControl/><w:spacing w:after="120" w:line="336" w:lineRule="auto"/></w:pPr></w:pPrDefault>'
    + '</w:docDefaults>'
    + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
    + '<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="280" w:after="100" w:line="300" w:lineRule="auto"/><w:outlineLvl w:val="0"/></w:pPr>'
    + '<w:rPr><w:b/><w:bCs/><w:color w:val="' + T.accent + '"/><w:sz w:val="30"/><w:szCs w:val="30"/></w:rPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
    + '<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="220" w:after="80" w:line="300" w:lineRule="auto"/><w:outlineLvl w:val="1"/></w:pPr>'
    + '<w:rPr><w:b/><w:bCs/><w:color w:val="' + T.ink + '"/><w:sz w:val="26"/><w:szCs w:val="26"/></w:rPr></w:style>'
    + '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>'
    + '<w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="160" w:after="60" w:line="300" w:lineRule="auto"/><w:outlineLvl w:val="2"/></w:pPr>'
    + '<w:rPr><w:b/><w:bCs/><w:color w:val="' + T.ink + '"/><w:sz w:val="23"/><w:szCs w:val="23"/></w:rPr></w:style>'
    + '</w:styles>';
}

function buildFooterXml(T, options) {
  const brandPromo = !options || options.brandPromo !== false;
  const runs = [];
  if (brandPromo) {
    runs.push(run('WorkDaddy · 本地会话归档 · 开源、零依赖、零遥测', {
      color: T.muted,
      size: 16,
      letterSpacing: 6,
    }));
    runs.push('<w:r><w:tab/></w:r>');
  }
  runs.push(run('第 ', { color: T.muted, size: 18 }));
  runs.push(fieldXml('PAGE', '1', T, 18));
  runs.push(run(' / ', { color: T.muted, size: 18 }));
  runs.push(fieldXml('NUMPAGES', '1', T, 18));
  runs.push(run(' 页', { color: T.muted, size: 18 }));
  const tabsXml = brandPromo ? '<w:tabs><w:tab w:val="right" w:pos="9746"/></w:tabs>' : '';
  const alignXml = brandPromo ? '<w:jc w:val="left"/>' : '<w:jc w:val="center"/>';
  const paragraph = '<w:p><w:pPr><w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="' + T.hairline + '"/></w:pBdr>'
    + tabsXml + alignXml + '<w:spacing w:before="0" w:after="0"/></w:pPr>'
    + runs.join('') + '</w:p>';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + paragraph
    + '</w:ftr>';
}

function buildDocumentXml(data, options, meta, T, redact) {
  const opts = options || {};
  const includeThinking = opts.includeThinking !== false;
  const includeTools = opts.includeTools !== false;
  const turns = Array.isArray(data.turns) ? data.turns : [];
  const body = [];

  body.push(renderTitleBlock(data, meta, T, redact));
  body.push(renderMetaTable(data, T, redact, turns));

  if (!turns.length) {
    body.push(para(run('暂无会话内容。', { color: T.muted, size: 20, italic: true }), {
      spacing: 'w:before="120" w:after="160" w:line="300" w:lineRule="auto"',
    }));
  }

  for (const rawTurn of turns) {
    const turn = rawTurn && typeof rawTurn === 'object' ? rawTurn : {};
    body.push(renderTurnHeader(turn, T, redact));
    const textContent = String(turn.text == null ? '' : turn.text).trim();
    if (textContent) {
      body.push(renderMarkdown(redact(textContent), T, { size: T.bodySize, color: T.ink }));
    }
    if (includeThinking && turn.thinking && String(turn.thinking).trim()) {
      body.push(renderThinking(turn.thinking, T, redact));
    }
    if (includeTools && Array.isArray(turn.tools) && turn.tools.length) {
      body.push(renderTools(turn.tools, T, redact));
    }
    if (Array.isArray(turn.filesChanged) && turn.filesChanged.length) {
      body.push(renderFiles(turn.filesChanged, T, redact));
    }
    if (turn.usage) body.push(renderUsage(turn.usage, T));
  }

  const sectPr = '<w:sectPr>'
    + '<w:footerReference w:type="default" r:id="rId2"/>'
    + '<w:pgSz w:w="11906" w:h="16838"/>'
    + '<w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="600" w:footer="600" w:gutter="0"/>'
    + '<w:cols w:space="720"/>'
    + '<w:docGrid w:linePitch="312"/>'
    + '</w:sectPr>';

  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<w:body>' + body.join('') + sectPr + '</w:body>'
    + '</w:document>';
}

/* ------------------------------------------------------------------ */
/* Minimal zero-dependency ZIP writer (deflate + CRC32)                */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xFF] ^ (crc >>> 8);
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

function dosDateTime(now) {
  const d = now || new Date();
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  return {
    time: ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31),
    date: (((year - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31),
  };
}

function buildZip(entries) {
  const { time, date } = dosDateTime(new Date());
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);

    localParts.push(local, nameBuf, compressed);
    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const localBuf = Buffer.concat(localParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(localBuf.length, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localBuf, centralBuf, eocd]);
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

function buildSessionDocxBuffer(parsed, options) {
  const data = parsed && typeof parsed === 'object' ? parsed : {};
  const opts = options && typeof options === 'object' ? options : {};
  const { meta, style: T } = getTemplate(opts.template);
  activeTemplateStyle = T;
  const redact = makeRedactor(opts);

  const entries = [
    { name: '[Content_Types].xml', data: buildContentTypesXml() },
    { name: '_rels/.rels', data: buildRootRelsXml() },
    { name: 'word/document.xml', data: buildDocumentXml(data, opts, meta, T, redact) },
    { name: 'word/_rels/document.xml.rels', data: buildDocumentRelsXml() },
    { name: 'word/styles.xml', data: buildStylesXml(T) },
    { name: 'word/footer1.xml', data: buildFooterXml(T, opts) },
  ];

  return buildZip(entries);
}

module.exports = {
  DOCX_TEMPLATES,
  buildSessionDocxBuffer,
};
