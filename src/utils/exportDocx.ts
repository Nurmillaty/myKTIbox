/**
 * Native OpenXML (.docx) exporter for myKTIbox Studio.
 * ------------------------------------------------------------------
 * Matches `src/styles/paper.css` specifications:
 *  - A4 (11906 x 16838 twips) · Margins T40 L40 B30 R30 mm (2268 / 2268 / 1701 / 1701 twips)
 *  - 3 Word Sections:
 *      1. Cover (unnumbered, centered)
 *      2. FRONT_ROMAN (Kata Pengantar, Daftar Isi, Abstrak — lowercase Roman i, ii, iii… bottom-right 11pt)
 *      3. BODY_ARABIC (BAB I–V, Daftar Pustaka, Lampiran — Arabic 1, 2, 3… restarting at 1, bottom-right 11pt)
 *  - Rich HTML parsing: bold/italic/underline/sup/sub, <cite>, KaTeX formulas with right-aligned (X.Y),
 *    RTL Arabic blockquotes, P:/N: interview transcripts, styled Word tables, embedded ImageRun figures,
 *    and Indonesian APA Daftar Pustaka with 1.27 cm hanging indent.
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  HeadingLevel,
  ImageRun,
  LeaderType,
  LineRuleType,
  NumberFormat,
  Packer,
  PageNumber,
  Paragraph,
  SectionType,
  Table,
  TableCell,
  TableOfContents,
  TableRow,
  TabStopType,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
  type FileChild,
  type IParagraphOptions,
  type ISectionOptions,
  type IRunOptions,
} from 'docx';
import { saveAs } from 'file-saver';
import type { KtiProject, SectionNode } from '../types/kti';
import {
  buildTocEntries,
  collectCitedIds,
  extractFloatPlaceholders,
  formatFormalName,
  formatGreetingName,
  formatNipLabel,
  type FloatEntry,
  type PageMap,
} from '../compiler/compileDocument';
import type { CompileResult, PaginationResult } from '../compiler/paginate';
import { compileBibliography, formatDaftarPustakaHTML } from './citationEngine';
import { parseInert, sanitizeRoot, toTitleCase, unwrapMarks } from './html';
import { ID, rootOf, sectionKind, visibleSections } from './tree';

export type CompiledPageData =
  | CompileResult
  | PaginationResult
  | { toc?: PageMap; tables?: FloatEntry[]; figures?: FloatEntry[] };

/* ------------------------------------------------------------------ */
/* Page & typography constants (twips / half-points)                   */
/* ------------------------------------------------------------------ */

const A4_WIDTH = 11906; // 210 mm
const A4_HEIGHT = 16838; // 297 mm
const MARGIN_TOP = 2268; // 4 cm
const MARGIN_LEFT = 2268; // 4 cm
const MARGIN_BOTTOM = 1701; // 3 cm
const MARGIN_RIGHT = 1701; // 3 cm
const FOOTER_DIST = 850; // ~15 mm from bottom
const CONTENT_WIDTH = A4_WIDTH - MARGIN_LEFT - MARGIN_RIGHT; // 7937 twips (140 mm)
const FIRST_LINE_INDENT = 720; // 1.27 cm

const FONT_BODY = 'Times New Roman';
const FONT_ARABIC = 'Traditional Arabic';

const SIZE_BODY = 24; // 12pt
const SIZE_FOOTER = 22; // 11pt
const SIZE_TABLE = 21; // 10.5pt
const SIZE_ARABIC = 32; // 16pt

const LINE_1_0 = 240;
const LINE_1_15 = 276;
const LINE_1_5 = 360;
const LINE_2_0 = 480;

const BORDER_BLACK = { style: BorderStyle.SINGLE, size: 6, color: '000000' };
const BORDER_NONE = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

/* ------------------------------------------------------------------ */
/* Helpers: footer, images, emblem                                     */
/* ------------------------------------------------------------------ */

function makePageNumberFooter(): Footer {
  return new Footer({
    children: [
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { before: 0, after: 0, line: LINE_1_0, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: [
          new TextRun({
            children: [PageNumber.CURRENT],
            font: FONT_BODY,
            size: SIZE_FOOTER,
            color: '000000',
          }),
        ],
      }),
    ],
  });
}

function emptyFooter(): Footer {
  return new Footer({ children: [new Paragraph({ children: [] })] });
}

interface DecodedImage {
  data: Uint8Array;
  type: 'png' | 'jpg' | 'gif' | 'bmp';
  width: number;
  height: number;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = src;
  });
}

async function decodeDataUrlImage(dataUrl: string, maxW = 500, maxH = 540): Promise<DecodedImage | null> {
  const m = dataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
  if (!m) return null;
  const rawMime = m[1].toLowerCase();
  let width = 400;
  let height = 280;
  let imgEl: HTMLImageElement | null = null;
  try {
    imgEl = await loadImageElement(dataUrl);
    if (imgEl.naturalWidth > 0 && imgEl.naturalHeight > 0) {
      width = imgEl.naturalWidth;
      height = imgEl.naturalHeight;
    }
  } catch {
    // Keep fallback dimensions if image decode fails
  }

  // Scale proportionally to fit A4 content width / height
  const scale = Math.min(1, maxW / width, maxH / height);
  const targetW = Math.max(40, Math.round(width * scale));
  const targetH = Math.max(40, Math.round(height * scale));

  // Word OpenXML supports png, jpg, gif, bmp — convert webp/svg via canvas to png
  if (rawMime === 'png' || rawMime === 'jpeg' || rawMime === 'jpg' || rawMime === 'gif' || rawMime === 'bmp') {
    const type: DecodedImage['type'] = rawMime === 'jpeg' ? 'jpg' : (rawMime as DecodedImage['type']);
    return { data: base64ToUint8Array(m[2]), type, width: targetW, height: targetH };
  }

  if (imgEl && typeof document !== 'undefined') {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = imgEl.naturalWidth || targetW;
      canvas.height = imgEl.naturalHeight || targetH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(imgEl, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        const pngB64 = pngUrl.split(',')[1];
        if (pngB64) {
          return { data: base64ToUint8Array(pngB64), type: 'png', width: targetW, height: targetH };
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Loads the bundled Madrasah logo (`/logo-madrasah.png`) as an ArrayBuffer for Cover embedding,
 * preserving aspect ratio within ~145 × 145 px. Falls back to the canvas placeholder if loading fails.
 */
async function loadCoverLogo(): Promise<DecodedImage | null> {
  const MAX_BOX = 145;
  try {
    const res = await fetch('/logo-madrasah.png');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buffer = await res.arrayBuffer();
    const data = new Uint8Array(buffer);
    let width = MAX_BOX;
    let height = MAX_BOX;

    if (typeof URL !== 'undefined' && typeof Blob !== 'undefined') {
      const blobUrl = URL.createObjectURL(new Blob([data], { type: 'image/png' }));
      try {
        const img = await loadImageElement(blobUrl);
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          const scale = Math.min(MAX_BOX / img.naturalWidth, MAX_BOX / img.naturalHeight);
          width = Math.max(40, Math.round(img.naturalWidth * scale));
          height = Math.max(40, Math.round(img.naturalHeight * scale));
        }
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    }

    return { data, type: 'png', width, height };
  } catch (err) {
    console.warn('[exportDocx] Gagal memuat /logo-madrasah.png, menggunakan lambang cadangan:', err);
    return renderEmblemFallbackPng();
  }
}

/** Graceful fallback placeholder if /logo-madrasah.png cannot be fetched. */
async function renderEmblemFallbackPng(): Promise<DecodedImage | null> {
  if (typeof document === 'undefined') return null;
  try {
    const size = 240;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);

    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(120, 120, 112, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(120, 120, 96, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#000000';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 28px "Times New Roman", serif';
    ctx.fillText('ALIF', 120, 96);
    ctx.font = 'bold 20px "Times New Roman", serif';
    ctx.fillText('LAAM MIIM', 120, 124);

    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(72, 142);
    ctx.lineTo(168, 142);
    ctx.stroke();

    ctx.font = '13px "Times New Roman", serif';
    ctx.fillText('LOGO MADRASAH', 120, 162);

    const pngUrl = canvas.toDataURL('image/png');
    const b64 = pngUrl.split(',')[1];
    if (!b64) return null;
    return { data: base64ToUint8Array(b64), type: 'png', width: 158, height: 158 };
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* LaTeX -> Unicode + super/sub TextRuns                               */
/* ------------------------------------------------------------------ */

const LATEX_SYMBOLS: Record<string, string> = {
  '\\times': '×',
  '\\cdot': '·',
  '\\div': '÷',
  '\\pm': '±',
  '\\mp': '∓',
  '\\leq': '≤',
  '\\le': '≤',
  '\\geq': '≥',
  '\\ge': '≥',
  '\\neq': '≠',
  '\\ne': '≠',
  '\\approx': '≈',
  '\\equiv': '≡',
  '\\sim': '∼',
  '\\propto': '∝',
  '\\infty': '∞',
  '\\sum': '∑',
  '\\prod': '∏',
  '\\int': '∫',
  '\\partial': '∂',
  '\\nabla': '∇',
  '\\rightarrow': '→',
  '\\to': '→',
  '\\leftarrow': '←',
  '\\Rightarrow': '⇒',
  '\\Leftarrow': '⇐',
  '\\Leftrightarrow': '⇔',
  '\\in': '∈',
  '\\notin': '∉',
  '\\subset': '⊂',
  '\\subseteq': '⊆',
  '\\cup': '∪',
  '\\cap': '∩',
  '\\emptyset': '∅',
  '\\forall': '∀',
  '\\exists': '∃',
  '\\degree': '°',
  '\\circ': '°',
  '\\alpha': 'α',
  '\\beta': 'β',
  '\\gamma': 'γ',
  '\\delta': 'δ',
  '\\epsilon': 'ε',
  '\\varepsilon': 'ε',
  '\\zeta': 'ζ',
  '\\eta': 'η',
  '\\theta': 'θ',
  '\\iota': 'ι',
  '\\kappa': 'κ',
  '\\lambda': 'λ',
  '\\mu': 'μ',
  '\\nu': 'ν',
  '\\xi': 'ξ',
  '\\pi': 'π',
  '\\rho': 'ρ',
  '\\sigma': 'σ',
  '\\tau': 'τ',
  '\\upsilon': 'υ',
  '\\phi': 'φ',
  '\\varphi': 'φ',
  '\\chi': 'χ',
  '\\psi': 'ψ',
  '\\omega': 'ω',
  '\\Gamma': 'Γ',
  '\\Delta': 'Δ',
  '\\Theta': 'Θ',
  '\\Lambda': 'Λ',
  '\\Xi': 'Ξ',
  '\\Pi': 'Π',
  '\\Sigma': 'Σ',
  '\\Phi': 'Φ',
  '\\Psi': 'Ψ',
  '\\Omega': 'Ω',
  '\\%': '%',
  '\\&': '&',
  '\\_': '_',
  '\\,': ' ',
  '\\;': ' ',
  '\\:': ' ',
  '\\quad': '  ',
  '\\qquad': '    ',
  '\\left': '',
  '\\right': '',
};

function readBraceGroup(str: string, start: number): { content: string; end: number } | null {
  if (str[start] !== '{') return null;
  let depth = 1;
  let i = start + 1;
  while (i < str.length && depth > 0) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}') depth--;
    i++;
  }
  return { content: str.slice(start + 1, i - 1), end: i };
}

function texToReadableString(tex: string): string {
  let s = tex.trim();
  // Expand \frac{a}{b} iteratively (handles simple nesting)
  for (let pass = 0; pass < 4; pass++) {
    const idx = s.indexOf('\\frac');
    if (idx === -1) break;
    let p = idx + 5;
    while (p < s.length && /\s/.test(s[p])) p++;
    const num = readBraceGroup(s, p);
    if (!num) break;
    let p2 = num.end;
    while (p2 < s.length && /\s/.test(s[p2])) p2++;
    const den = readBraceGroup(s, p2);
    if (!den) break;
    const nStr = num.content.trim().length > 2 && /[+\-\s]/.test(num.content.trim()) ? `(${num.content.trim()})` : num.content.trim();
    const dStr = den.content.trim().length > 2 && /[+\-\s]/.test(den.content.trim()) ? `(${den.content.trim()})` : den.content.trim();
    s = `${s.slice(0, idx)}${nStr}/${dStr}${s.slice(den.end)}`;
  }

  // \sqrt{x} -> √(x) or √x
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, (_m, g: string) => (g.length === 1 ? `√${g}` : `√(${g})`));
  // \bar{x} -> x̄, \hat{x} -> x̂, \vec{x} -> x⃗
  s = s.replace(/\\bar\{([^{}]+)\}/g, '$1\u0304');
  s = s.replace(/\\hat\{([^{}]+)\}/g, '$1\u0302');
  s = s.replace(/\\vec\{([^{}]+)\}/g, '$1\u20D7');
  // \text{...}, \mathrm{...}, \mathbf{...}
  s = s.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]*)\}/g, '$1');

  // Replace known LaTeX command tokens
  s = s.replace(/\\([a-zA-Z]+|[%&_ ,;:])/g, (full) => (full in LATEX_SYMBOLS ? LATEX_SYMBOLS[full] : full.slice(1)));
  return s.replace(/\s+/g, ' ').trim();
}

function texToRuns(tex: string, size = SIZE_BODY): TextRun[] {
  const readable = texToReadableString(tex);
  const runs: TextRun[] = [];
  let buf = '';

  const flush = () => {
    if (!buf) return;
    runs.push(new TextRun({ text: buf, font: FONT_BODY, size, italics: false, color: '000000' }));
    buf = '';
  };

  let i = 0;
  while (i < readable.length) {
    const ch = readable[i];
    if (ch === '^' || ch === '_') {
      flush();
      const isSup = ch === '^';
      i++;
      let script = '';
      if (readable[i] === '{') {
        const grp = readBraceGroup(readable, i);
        if (grp) {
          script = grp.content;
          i = grp.end;
        }
      } else if (i < readable.length) {
        script = readable[i++];
      }
      if (script) {
        runs.push(
          new TextRun({
            text: script,
            font: FONT_BODY,
            size,
            superScript: isSup,
            subScript: !isSup,
            color: '000000',
          }),
        );
      }
      continue;
    }
    if (ch === '{' || ch === '}') {
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  flush();
  return runs.length ? runs : [new TextRun({ text: tex, font: FONT_BODY, size })];
}

/* ------------------------------------------------------------------ */
/* Inline HTML -> TextRun[]                                            */
/* ------------------------------------------------------------------ */

interface InlineStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  superScript?: boolean;
  subScript?: boolean;
  font?: string;
  size?: number;
  rightToLeft?: boolean;
}

function nodeToRuns(node: Node, style: InlineStyle = {}): TextRun[] {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = (node.textContent || '').replace(/\u00a0/g, ' ');
    if (!text) return [];
    const opts: IRunOptions = {
      text,
      font: style.font || FONT_BODY,
      size: style.size ?? SIZE_BODY,
      bold: style.bold,
      italics: style.italics,
      underline: style.underline ? { type: UnderlineType.SINGLE } : undefined,
      superScript: style.superScript,
      subScript: style.subScript,
      rightToLeft: style.rightToLeft,
      color: '000000',
    };
    return [new TextRun(opts)];
  }

  if (node.nodeType !== Node.ELEMENT_NODE) return [];
  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();

  if (tag === 'BR') {
    return [new TextRun({ break: 1, font: style.font || FONT_BODY, size: style.size ?? SIZE_BODY })];
  }

  if (el.classList.contains('katex-inline')) {
    const tex = el.getAttribute('data-tex') || el.textContent || '';
    return texToRuns(tex, style.size ?? SIZE_BODY);
  }

  const next: InlineStyle = { ...style };
  if (tag === 'B' || tag === 'STRONG' || el.classList.contains('cap-num')) next.bold = true;
  if (tag === 'I' || tag === 'EM') next.italics = true;
  if (tag === 'U') next.underline = true;
  if (tag === 'SUP') next.superScript = true;
  if (tag === 'SUB') next.subScript = true;
  if (tag === 'CITE') next.italics = false; // KTI citations are upright

  const out: TextRun[] = [];
  for (const child of Array.from(el.childNodes)) {
    out.push(...nodeToRuns(child, next));
  }
  return out;
}

function htmlFragmentToRuns(html: string, style: InlineStyle = {}): TextRun[] {
  const body = parseInert(html);
  sanitizeRoot(body);
  unwrapMarks(body);
  const runs: TextRun[] = [];
  for (const child of Array.from(body.childNodes)) {
    runs.push(...nodeToRuns(child, style));
  }
  return runs;
}

/* ------------------------------------------------------------------ */
/* Block HTML -> Paragraph | Table                                     */
/* ------------------------------------------------------------------ */

function bodyParagraph(runs: TextRun[], extra?: Partial<IParagraphOptions>): Paragraph {
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
    indent: { firstLine: FIRST_LINE_INDENT },
    ...extra,
    children: runs,
  });
}

async function convertTable(tableEl: HTMLTableElement): Promise<FileChild[]> {
  const out: FileChild[] = [];
  const caption = tableEl.caption;
  if (caption) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        keepNext: true,
        spacing: { before: 120, after: 80, line: LINE_1_15, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: nodeToRuns(caption, { size: SIZE_BODY }),
      }),
    );
  }

  const rows: TableRow[] = [];
  const allTr = Array.from(tableEl.querySelectorAll('tr'));
  const spanOf = (el: Element, name: 'colspan' | 'rowspan') => {
    const raw = (el.getAttribute(name) || '').trim();
    return /^\d+$/.test(raw) && Number(raw) > 1 ? Number(raw) : 1;
  };
  const colCount = Math.max(
    1,
    ...allTr.map((tr) =>
      Array.from(tr.children)
        .filter((c) => c.tagName === 'TH' || c.tagName === 'TD')
        .reduce((n, c) => n + spanOf(c, 'colspan'), 0),
    ),
  );
  const colWidth = Math.floor(CONTENT_WIDTH / colCount);

  for (const tr of allTr) {
    const isHeaderRow = tr.parentElement?.tagName === 'THEAD' || Array.from(tr.children).every((c) => c.tagName === 'TH');
    const cells = Array.from(tr.children)
      .filter((c) => c.tagName === 'TH' || c.tagName === 'TD')
      .map((cellEl) => {
        const isTh = cellEl.tagName === 'TH';
        const runs = nodeToRuns(cellEl, { size: SIZE_TABLE, bold: isTh });
        const columnSpan = Math.min(spanOf(cellEl, 'colspan'), colCount);
        const rowSpan = Math.min(spanOf(cellEl, 'rowspan'), allTr.length - allTr.indexOf(tr));
        return new TableCell({
          width: { size: colWidth * columnSpan, type: WidthType.DXA },
          ...(columnSpan > 1 ? { columnSpan } : {}),
          ...(rowSpan > 1 ? { rowSpan } : {}),
          verticalAlign: VerticalAlign.TOP,
          margins: { top: 50, bottom: 50, left: 80, right: 80 },
          borders: { top: BORDER_BLACK, bottom: BORDER_BLACK, left: BORDER_BLACK, right: BORDER_BLACK },
          children: [
            new Paragraph({
              alignment: isTh ? AlignmentType.CENTER : AlignmentType.LEFT,
              spacing: { before: 0, after: 0, line: LINE_1_0, lineRule: LineRuleType.AUTO },
              indent: { firstLine: 0 },
              children: runs.length ? runs : [new TextRun({ text: '', font: FONT_BODY, size: SIZE_TABLE })],
            }),
          ],
        });
      });
    if (cells.length) {
      rows.push(new TableRow({ tableHeader: isHeaderRow, children: cells }));
    }
  }

  if (rows.length) {
    out.push(
      new Table({
        width: { size: CONTENT_WIDTH, type: WidthType.DXA },
        rows,
      }),
    );
    // Small spacing paragraph after table (matches 12pt bottom margin)
    out.push(
      new Paragraph({
        spacing: { before: 0, after: 120, line: LINE_1_0, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: [],
      }),
    );
  }
  return out;
}

async function convertFigure(figEl: HTMLElement, project: KtiProject): Promise<FileChild[]> {
  const out: FileChild[] = [];
  const attId = figEl.getAttribute('data-att-id') || '';
  const att = project.attachments[attId];

  if (att?.dataUrl) {
    const decoded = await decodeDataUrlImage(att.dataUrl, 480, 520);
    if (decoded) {
      out.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          keepNext: true,
          spacing: { before: 120, after: 80, line: LINE_1_0, lineRule: LineRuleType.AUTO },
          indent: { firstLine: 0 },
          children: [
            new ImageRun({
              data: decoded.data,
              type: decoded.type,
              transformation: { width: decoded.width, height: decoded.height },
            }),
          ],
        }),
      );
    }
  } else {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        keepNext: true,
        spacing: { before: 120, after: 80, line: LINE_1_0, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: [new TextRun({ text: '[Gambar tidak tersedia]', font: FONT_BODY, size: SIZE_BODY, italics: true, color: '666666' })],
      }),
    );
  }

  const cap = figEl.querySelector('figcaption');
  if (cap) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 40, after: 240, line: LINE_1_15, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: nodeToRuns(cap, { size: SIZE_BODY }),
      }),
    );
  }
  return out;
}

function convertList(listEl: HTMLElement, depth = 0): Paragraph[] {
  const tag = listEl.tagName.toUpperCase();
  const start = Number(listEl.getAttribute('start') || '1');
  const items = Array.from(listEl.children).filter((c) => c.tagName === 'LI');
  const out: Paragraph[] = [];
  const left = 420 + depth * 360;

  items.forEach((li, idx) => {
    const marker = tag === 'OL' ? `${start + idx}.\t` : '•\t';
    const inlineRuns: TextRun[] = [];
    const nestedLists: HTMLElement[] = [];

    for (const child of Array.from(li.childNodes)) {
      if (child.nodeType === Node.ELEMENT_NODE) {
        const childEl = child as HTMLElement;
        const cTag = childEl.tagName.toUpperCase();
        if (cTag === 'OL' || cTag === 'UL') {
          nestedLists.push(childEl);
          continue;
        }
      }
      inlineRuns.push(...nodeToRuns(child, { size: SIZE_BODY }));
    }

    out.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
        indent: { left, hanging: 360 },
        tabStops: [{ type: TabStopType.LEFT, position: left }],
        children: [
          new TextRun({ text: marker, font: FONT_BODY, size: SIZE_BODY }),
          ...inlineRuns,
        ],
      }),
    );

    for (const nested of nestedLists) {
      out.push(...convertList(nested, depth + 1));
    }
  });

  return out;
}

const BLOCK_CHILD_TAGS = new Set(['P', 'DIV', 'OL', 'UL', 'TABLE', 'FIGURE', 'BLOCKQUOTE']);

async function convertChildNodes(parent: Node, project: KtiProject): Promise<FileChild[]> {
  const out: FileChild[] = [];

  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.textContent || '').trim();
      if (txt) out.push(bodyParagraph([new TextRun({ text: txt, font: FONT_BODY, size: SIZE_BODY })]));
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    // Display equation block (.katex-block)
    if (el.classList.contains('katex-block')) {
      const tex = el.getAttribute('data-tex') || '';
      const eqLabel = el.getAttribute('data-eq-label') || '';
      const runs: TextRun[] = [
        new TextRun({ text: '\t', font: FONT_BODY, size: SIZE_BODY }),
        ...texToRuns(tex, SIZE_BODY),
      ];
      if (eqLabel) {
        runs.push(new TextRun({ text: `\t(${eqLabel})`, font: FONT_BODY, size: SIZE_BODY }));
      }
      out.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { before: 120, after: 120, line: LINE_1_5, lineRule: LineRuleType.AUTO },
          indent: { firstLine: 0 },
          tabStops: [
            { type: TabStopType.CENTER, position: Math.round(CONTENT_WIDTH / 2) },
            { type: TabStopType.RIGHT, position: CONTENT_WIDTH },
          ],
          children: runs,
        }),
      );
      continue;
    }

    // Arabic RTL blockquote
    if (tag === 'BLOCKQUOTE' && el.getAttribute('dir') === 'rtl') {
      const runs = nodeToRuns(el, { font: FONT_ARABIC, size: SIZE_ARABIC, rightToLeft: true });
      out.push(
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          bidirectional: true,
          spacing: { before: 120, after: 120, line: LINE_2_0, lineRule: LineRuleType.AUTO },
          indent: { firstLine: 0 },
          children: runs,
        }),
      );
      continue;
    }

    // Interview transcript line (P: / N:)
    if (el.classList.contains('transcript-line')) {
      const speaker = el.getAttribute('data-speaker') || 'P';
      const runs: TextRun[] = [
        new TextRun({ text: `${speaker}:\t`, font: FONT_BODY, size: SIZE_BODY, bold: true }),
        ...nodeToRuns(el, { size: SIZE_BODY }),
      ];
      out.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
          indent: { left: 510, hanging: 510 }, // ~9mm hanging indent
          tabStops: [{ type: TabStopType.LEFT, position: 510 }],
          children: runs,
        }),
      );
      continue;
    }

    // Table
    if (tag === 'TABLE') {
      out.push(...(await convertTable(el as HTMLTableElement)));
      continue;
    }

    // Figure
    if (tag === 'FIGURE') {
      out.push(...(await convertFigure(el, project)));
      continue;
    }

    // Ordered / Unordered lists
    if (tag === 'OL' || tag === 'UL') {
      out.push(...convertList(el));
      continue;
    }

    // Generic container div wrapping nested blocks (e.g. contenteditable wrapper around <ol>/<ul>/<p>)
    if (tag === 'DIV' && Array.from(el.children).some((c) => BLOCK_CHILD_TAGS.has(c.tagName.toUpperCase()))) {
      out.push(...(await convertChildNodes(el, project)));
      continue;
    }

    // Regular paragraph or generic div/blockquote
    if (tag === 'P' || tag === 'DIV' || tag === 'BLOCKQUOTE') {
      const runs = nodeToRuns(el, { size: SIZE_BODY });
      if (runs.length) out.push(bodyParagraph(runs));
    }
  }

  return out;
}

async function convertHtmlBlocks(html: string, project: KtiProject): Promise<FileChild[]> {
  if (!html || !html.trim()) return [];
  const body = parseInert(html);
  sanitizeRoot(body);
  unwrapMarks(body);
  return convertChildNodes(body, project);
}

/* ------------------------------------------------------------------ */
/* Heading & Front/Back matter builders                                */
/* ------------------------------------------------------------------ */

function makeChapterHeading(s: SectionNode, pageBreakBefore: boolean): Paragraph {
  const kind = sectionKind(s);
  const runs: TextRun[] = [];
  if (kind === 'chapter' || kind === 'lampiran') {
    const titleText = kind === 'chapter' ? s.title.toUpperCase() : s.title;
    runs.push(
      new TextRun({ text: s.prefix, font: FONT_BODY, size: SIZE_BODY, bold: true, color: '000000' }),
      new TextRun({ text: titleText, break: 1, font: FONT_BODY, size: SIZE_BODY, bold: true, color: '000000' }),
    );
  } else {
    runs.push(new TextRun({ text: s.title.toUpperCase(), font: FONT_BODY, size: SIZE_BODY, bold: true, color: '000000' }));
  }

  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    alignment: AlignmentType.CENTER,
    pageBreakBefore,
    keepNext: true,
    spacing: { before: 0, after: 480, line: LINE_1_15, lineRule: LineRuleType.AUTO }, // 24pt after
    indent: { firstLine: 0 },
    children: runs,
  });
}

function makeSubHeading(s: SectionNode): Paragraph {
  const heading = s.level === 2 ? HeadingLevel.HEADING_2 : s.level === 3 ? HeadingLevel.HEADING_3 : undefined;
  const label = s.prefix ? `${s.prefix} ${toTitleCase(s.title)}` : toTitleCase(s.title);
  return new Paragraph({
    heading,
    alignment: AlignmentType.LEFT,
    keepNext: true,
    spacing: { before: 120, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
    indent: { firstLine: 0 },
    children: [new TextRun({ text: label, font: FONT_BODY, size: SIZE_BODY, bold: true, color: '000000' })],
  });
}

async function buildCoverChildren(project: KtiProject): Promise<FileChild[]> {
  const m = project.metadata;
  const header = m.docKind === 'PROPOSAL' ? 'PROPOSAL' : 'LAPORAN HASIL';
  const authors = m.authors.length ? m.authors : [{ id: 'x', name: 'Nama Siswa', nisn: 'NISN' }];
  const emblem = await loadCoverLogo();

  const out: FileChild[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 200, line: LINE_1_15, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: header, font: FONT_BODY, size: 28, bold: true, color: '000000' })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 200, line: 312, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [
        new TextRun({
          text: (m.title || 'JUDUL KARYA TULIS ILMIAH').toUpperCase(),
          font: FONT_BODY,
          size: 28,
          bold: true,
          color: '000000',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 720, line: LINE_1_15, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: 'KARYA TULIS ILMIAH', font: FONT_BODY, size: SIZE_BODY, bold: true, color: '000000' })],
    }),
  ];

  if (emblem) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 240, after: 720, line: LINE_1_0, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: [
          new ImageRun({
            data: emblem.data,
            type: emblem.type,
            transformation: { width: emblem.width, height: emblem.height },
          }),
        ],
      }),
    );
  }

  out.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 240, after: 80, line: LINE_1_5, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: 'Oleh:', font: FONT_BODY, size: SIZE_BODY, color: '000000' })],
    }),
  );

  for (const a of authors) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: [
          new TextRun({
            text: `${a.name || 'Nama Siswa'} (${a.nisn || 'NISN'})`,
            font: FONT_BODY,
            size: SIZE_BODY,
            bold: true,
            color: '000000',
          }),
        ],
      }),
    );
  }

  out.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 1440, after: 60, line: 336, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [
        new TextRun({
          text: (m.institution || 'MADRASAH ALIYAH ALIF LAAM MIIM SURABAYA').toUpperCase(),
          font: FONT_BODY,
          size: 26,
          bold: true,
          color: '000000',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 0, line: 336, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: m.year || String(new Date().getFullYear()), font: FONT_BODY, size: 26, bold: true, color: '000000' })],
    }),
  );

  return out;
}

function makeFrontHeading(title: string, pageBreakBefore: boolean): Paragraph {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    alignment: AlignmentType.CENTER,
    pageBreakBefore,
    keepNext: true,
    spacing: { before: 0, after: 480, line: LINE_1_15, lineRule: LineRuleType.AUTO },
    indent: { firstLine: 0 },
    children: [new TextRun({ text: title.toUpperCase(), font: FONT_BODY, size: SIZE_BODY, bold: true, color: '000000' })],
  });
}

function buildLembarPengesahanChildren(project: KtiProject, pageBreakBefore: boolean): FileChild[] {
  const m = project.metadata;
  const inst = toTitleCase((m.institution || 'Madrasah Aliyah Alif Laam Miim Surabaya').toLowerCase());
  const titleUpper = (m.title || 'JUDUL KARYA TULIS ILMIAH').toUpperCase();
  const authors = m.authors.length ? m.authors : [{ id: 'x', name: 'Nama Siswa', nisn: 'NISN' }];
  const adv1Nip = formatNipLabel(m.advisor1Nip);
  const adv2Nip = formatNipLabel(m.advisor2Nip);
  const principalNip = formatNipLabel(m.principalNip);
  const halfWidth = Math.floor(CONTENT_WIDTH / 2);

  const makeAdvisorCell = (roleLabel: string, name: string, nip: string) =>
    new TableCell({
      width: { size: halfWidth, type: WidthType.DXA },
      borders: { top: BORDER_NONE, bottom: BORDER_NONE, left: BORDER_NONE, right: BORDER_NONE },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
          indent: { firstLine: 0 },
          children: [new TextRun({ text: roleLabel, font: FONT_BODY, size: SIZE_BODY, color: '000000' })],
        }),
        new Paragraph({
          spacing: { before: 900, after: 0, line: LINE_1_0, lineRule: LineRuleType.AUTO },
          indent: { firstLine: 0 },
          children: [],
        }),
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 0, line: LINE_1_15, lineRule: LineRuleType.AUTO },
          indent: { firstLine: 0 },
          children: [
            new TextRun({
              text: name || '…',
              font: FONT_BODY,
              size: SIZE_BODY,
              bold: true,
              underline: { type: UnderlineType.SINGLE },
              color: '000000',
            }),
          ],
        }),
        ...(nip
          ? [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 0, line: LINE_1_15, lineRule: LineRuleType.AUTO },
                indent: { firstLine: 0 },
                children: [new TextRun({ text: nip, font: FONT_BODY, size: SIZE_FOOTER, color: '000000' })],
              }),
            ]
          : []),
      ],
    });

  const out: FileChild[] = [
    makeFrontHeading('LEMBAR PENGESAHAN', pageBreakBefore),
    new Paragraph({
      alignment: AlignmentType.JUSTIFIED,
      spacing: { before: 0, after: 120, line: LINE_1_5, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [
        new TextRun({ text: 'Karya tulis ilmiah berjudul “', font: FONT_BODY, size: SIZE_BODY, color: '000000' }),
        new TextRun({ text: titleUpper, font: FONT_BODY, size: SIZE_BODY, bold: true, color: '000000' }),
        new TextRun({ text: '” yang disusun oleh:', font: FONT_BODY, size: SIZE_BODY, color: '000000' }),
      ],
    }),
    ...authors.map(
      (a) =>
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
          indent: { firstLine: 0 },
          children: [
            new TextRun({
              text: `${a.name || 'Nama Siswa'} (NISN ${a.nisn || '…'})`,
              font: FONT_BODY,
              size: SIZE_BODY,
              bold: true,
              color: '000000',
            }),
          ],
        }),
    ),
    new Paragraph({
      alignment: AlignmentType.JUSTIFIED,
      spacing: { before: 120, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [
        new TextRun({
          text: `telah diperiksa, disetujui, dan disahkan sebagai karya tulis ilmiah pada ${inst}.`,
          font: FONT_BODY,
          size: SIZE_BODY,
          color: '000000',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 360, after: 160, line: LINE_1_5, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: `${m.city || 'Surabaya'}, ${m.dateString || ''}`, font: FONT_BODY, size: SIZE_BODY, color: '000000' })],
    }),
    new Table({
      width: { size: CONTENT_WIDTH, type: WidthType.DXA },
      rows: [
        new TableRow({
          children: [
            makeAdvisorCell('Pembimbing I,', formatFormalName(m.advisor1Name) || '…', adv1Nip),
            makeAdvisorCell('Pembimbing II,', formatFormalName(m.advisor2Name) || '…', adv2Nip),
          ],
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 400, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: 'Mengetahui,', font: FONT_BODY, size: SIZE_BODY, color: '000000' })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: `Kepala ${inst},`, font: FONT_BODY, size: SIZE_BODY, color: '000000' })],
    }),
    new Paragraph({
      spacing: { before: 900, after: 0, line: LINE_1_0, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 0, after: 0, line: LINE_1_15, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [
        new TextRun({
          text: formatFormalName(m.principalName) || '…',
          font: FONT_BODY,
          size: SIZE_BODY,
          bold: true,
          underline: { type: UnderlineType.SINGLE },
          color: '000000',
        }),
      ],
    }),
  ];

  if (principalNip) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 0, line: LINE_1_15, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: [new TextRun({ text: principalNip, font: FONT_BODY, size: SIZE_FOOTER, color: '000000' })],
      }),
    );
  }

  return out;
}

function buildKataPengantarChildren(project: KtiProject, kpSection: SectionNode, pageBreakBefore: boolean): FileChild[] {
  const m = project.metadata;
  const inst = toTitleCase((m.institution || 'Madrasah Aliyah Alif Laam Miim Surabaya').toLowerCase());
  const thanks = [
    `${formatGreetingName(m.principalHonorific, m.principalName)}, selaku Kepala ${inst} yang telah memberikan izin dan dukungan selama penelitian berlangsung.`,
    `${formatGreetingName(m.advisor1Honorific, m.advisor1Name)}, selaku Pembimbing I yang telah memberikan arahan, bimbingan, dan masukan dengan penuh kesabaran.`,
    `${formatGreetingName(m.advisor2Honorific, m.advisor2Name)}, selaku Pembimbing II yang telah meluangkan waktu untuk mengoreksi dan menyempurnakan karya tulis ini.`,
    ...m.customAcknowledgments.filter((t) => t.trim()).map((t) => `${t.trim().replace(/[.;]$/, '')}.`),
  ];
  const authors = m.authors.length ? m.authors : [{ id: 'x', name: 'Nama Siswa', nisn: '' }];

  const out: FileChild[] = [
    makeChapterHeading(kpSection, pageBreakBefore),
    bodyParagraph([
      new TextRun({
        text: `Puji syukur penulis panjatkan ke hadirat Allah SWT atas limpahan rahmat, taufik, dan hidayah-Nya sehingga penulis dapat menyelesaikan karya tulis ilmiah yang berjudul “${m.title || '…'}”. Shalawat serta salam semoga senantiasa tercurahkan kepada junjungan kita Nabi Muhammad SAW. Karya tulis ilmiah ini disusun untuk mengikuti ${m.competitionOrContext || '…'}.`,
        font: FONT_BODY,
        size: SIZE_BODY,
      }),
    ]),
    bodyParagraph([
      new TextRun({
        text: 'Penyusunan karya tulis ilmiah ini tidak lepas dari bantuan berbagai pihak. Oleh karena itu, penulis menyampaikan terima kasih kepada:',
        font: FONT_BODY,
        size: SIZE_BODY,
      }),
    ]),
  ];

  thanks.forEach((t, i) => {
    out.push(
      new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
        indent: { left: 420, hanging: 360 },
        tabStops: [{ type: TabStopType.LEFT, position: 420 }],
        children: [new TextRun({ text: `${i + 1}.\t${t}`, font: FONT_BODY, size: SIZE_BODY })],
      }),
    );
  });

  out.push(
    bodyParagraph([
      new TextRun({
        text: 'Penulis menyadari bahwa karya tulis ilmiah ini masih jauh dari sempurna. Oleh karena itu, kritik dan saran yang membangun sangat penulis harapkan. Semoga karya tulis ilmiah ini bermanfaat bagi pembaca dan perkembangan ilmu pengetahuan.',
        font: FONT_BODY,
        size: SIZE_BODY,
      }),
    ]),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 360, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: `${m.city || 'Surabaya'}, ${m.dateString || ''}`, font: FONT_BODY, size: SIZE_BODY })],
    }),
    new Paragraph({
      alignment: AlignmentType.RIGHT,
      spacing: { before: 0, after: 120, line: LINE_1_5, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [new TextRun({ text: 'Penulis,', font: FONT_BODY, size: SIZE_BODY })],
    }),
  );

  // Signature grid (borderless right-aligned table)
  const cellW = Math.min(2800, Math.floor(CONTENT_WIDTH / Math.max(1, authors.length)));
  const sigCells = authors.map(
    (a) =>
      new TableCell({
        width: { size: cellW, type: WidthType.DXA },
        borders: { top: BORDER_NONE, bottom: BORDER_NONE, left: BORDER_NONE, right: BORDER_NONE },
        children: [
          new Paragraph({ spacing: { before: 720, after: 0, line: LINE_1_0 }, indent: { firstLine: 0 }, children: [] }),
          new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 0, line: LINE_1_15 },
            indent: { firstLine: 0 },
            children: [
              new TextRun({
                text: a.name || 'Nama Siswa',
                font: FONT_BODY,
                size: SIZE_BODY,
                bold: true,
                underline: { type: UnderlineType.SINGLE },
              }),
            ],
          }),
          ...(a.nisn
            ? [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { before: 0, after: 0, line: LINE_1_15 },
                  indent: { firstLine: 0 },
                  children: [new TextRun({ text: `NISN ${a.nisn}`, font: FONT_BODY, size: SIZE_FOOTER })],
                }),
              ]
            : []),
        ],
      }),
  );

  out.push(
    new Table({
      alignment: AlignmentType.RIGHT,
      width: { size: cellW * authors.length, type: WidthType.DXA },
      rows: [new TableRow({ children: sigCells })],
    }),
  );

  return out;
}

function buildDaftarIsiChildren(
  project: KtiProject,
  diSection: SectionNode,
  pageMap: PageMap | null,
  hasTables: boolean,
  hasFigures: boolean,
  pageBreakBefore: boolean,
): FileChild[] {
  const out: FileChild[] = [makeChapterHeading(diSection, pageBreakBefore)];
  const entries = buildTocEntries(project, { hasTables, hasFigures });

  if (pageMap && Object.keys(pageMap).length > 0) {
    for (const e of entries) {
      const page = pageMap[e.id] ?? (e.zone === 'FRONT_ROMAN' ? 'i' : '1');
      const isTitled = e.level === 1 && e.prefix;
      const title = e.level === 1 ? (/^LAMPIRAN/.test(e.prefix) ? e.title : e.title.toUpperCase()) : toTitleCase(e.title);
      const label = isTitled || e.level > 1 ? `${e.prefix} ${title}`.trim() : title;
      const leftIndent = e.level === 1 ? 0 : e.level === 2 ? 397 : 737; // 0 / ~7mm / ~13mm

      out.push(
        new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
          indent: { left: leftIndent, firstLine: 0 },
          tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_WIDTH, leader: LeaderType.DOT }],
          children: [
            new TextRun({ text: `${label}\t${page}`, font: FONT_BODY, size: SIZE_BODY, bold: e.level === 1 }),
          ],
        }),
      );
    }
  } else {
    // Native Word TableOfContents field fallback when two-pass pageMap is not supplied.
    out.push(
      new TableOfContents('Daftar Isi', {
        hyperlink: true,
        headingStyleRange: '1-3',
      }),
    );
  }

  return out;
}

function buildFloatListChildren(
  heading: string,
  kind: 'Tabel' | 'Gambar',
  entries: FloatEntry[],
  pageBreakBefore: boolean,
): FileChild[] {
  const out: FileChild[] = [makeFrontHeading(heading, pageBreakBefore)];
  for (const e of entries) {
    const label = `${kind} ${e.num}${e.caption ? ` ${e.caption}` : ''}`;
    out.push(
      new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
        indent: { left: 0, firstLine: 0 },
        tabStops: [{ type: TabStopType.RIGHT, position: CONTENT_WIDTH, leader: LeaderType.DOT }],
        children: [new TextRun({ text: `${label}\t${e.page || '1'}`, font: FONT_BODY, size: SIZE_BODY, color: '000000' })],
      }),
    );
  }
  return out;
}

function buildAbstrakChildren(abSection: SectionNode, pageBreakBefore: boolean): FileChild[] {
  const body = parseInert(abSection.contentHtml || '');
  sanitizeRoot(body);
  unwrapMarks(body);
  const textEl = body.querySelector('.abstrak-text');
  const kwEl = body.querySelector('.kata-kunci');
  const textRuns = textEl ? nodeToRuns(textEl, { size: SIZE_BODY }) : nodeToRuns(body, { size: SIZE_BODY });
  const kwText = kwEl ? (kwEl.textContent || '').replace(/^\s*Kata Kunci\s*:\s*/i, '').trim() : '';

  return [
    makeChapterHeading(abSection, pageBreakBefore),
    new Paragraph({
      alignment: AlignmentType.JUSTIFIED,
      spacing: { before: 0, after: 0, line: LINE_1_0, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: textRuns.length
        ? textRuns
        : [new TextRun({ text: 'Abstrak belum diisi.', font: FONT_BODY, size: SIZE_BODY, italics: true, color: '666666' })],
    }),
    new Paragraph({
      alignment: AlignmentType.LEFT,
      spacing: { before: 240, after: 0, line: LINE_1_0, lineRule: LineRuleType.AUTO },
      indent: { firstLine: 0 },
      children: [
        new TextRun({ text: 'Kata Kunci: ', font: FONT_BODY, size: SIZE_BODY, bold: true }),
        new TextRun({ text: kwText, font: FONT_BODY, size: SIZE_BODY }),
      ],
    }),
  ];
}

function buildDaftarPustakaChildren(project: KtiProject, dpSection: SectionNode, pageBreakBefore: boolean): FileChild[] {
  const out: FileChild[] = [makeChapterHeading(dpSection, pageBreakBefore)];
  const refs = compileBibliography(project.references, collectCitedIds(project));
  if (!refs.length) {
    out.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 120, line: LINE_1_0, lineRule: LineRuleType.AUTO },
        indent: { firstLine: 0 },
        children: [new TextRun({ text: 'Belum ada sumber yang dikutip di dalam naskah.', font: FONT_BODY, size: SIZE_BODY, italics: true, color: '666666' })],
      }),
    );
    return out;
  }

  for (const ref of refs) {
    const html = formatDaftarPustakaHTML(ref);
    const runs = htmlFragmentToRuns(html, { size: SIZE_BODY });
    out.push(
      new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { before: 0, after: 120, line: LINE_1_0, lineRule: LineRuleType.AUTO }, // 1.0 spacing, 6pt after
        indent: { left: FIRST_LINE_INDENT, hanging: FIRST_LINE_INDENT }, // 1.27 cm hanging indent
        children: runs,
      }),
    );
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Main export function                                                */
/* ------------------------------------------------------------------ */

export async function buildProjectDocxBlob(project: KtiProject, compiledPages?: CompiledPageData): Promise<Blob> {
  const sections = visibleSections(project);
  const get = (id: string) => sections.find((s) => s.id === id);
  const pageMap: PageMap | null = compiledPages?.toc ?? null;

  const basePageProps = {
    size: { width: A4_WIDTH, height: A4_HEIGHT },
    margin: {
      top: MARGIN_TOP,
      left: MARGIN_LEFT,
      bottom: MARGIN_BOTTOM,
      right: MARGIN_RIGHT,
      footer: FOOTER_DIST,
      header: 720,
    },
  };

  // SECTION 1: Cover (unnumbered)
  const coverChildren = await buildCoverChildren(project);
  const section1: ISectionOptions = {
    properties: {
      page: basePageProps,
    },
    footers: { default: emptyFooter() },
    children: coverChildren,
  };

  // SECTION 2: FRONT_ROMAN (Lembar Pengesahan, Kata Pengantar, Daftar Isi, Daftar Tabel, Daftar Gambar, Abstrak — lowercase Roman starting at 1)
  const fallbackFloats =
    !compiledPages || !('tables' in compiledPages) || !compiledPages.tables || !compiledPages.figures
      ? extractFloatPlaceholders(project)
      : null;
  const tables: FloatEntry[] = (compiledPages && 'tables' in compiledPages && compiledPages.tables) || fallbackFloats!.tables;
  const figures: FloatEntry[] = (compiledPages && 'figures' in compiledPages && compiledPages.figures) || fallbackFloats!.figures;

  const frontChildren: FileChild[] = [];
  let isFirstFrontUnit = true;

  if (project.metadata.includeApprovalPage) {
    frontChildren.push(...buildLembarPengesahanChildren(project, !isFirstFrontUnit));
    isFirstFrontUnit = false;
  }

  const kp = get(ID.kataPengantar);
  if (kp) {
    frontChildren.push(...buildKataPengantarChildren(project, kp, !isFirstFrontUnit));
    isFirstFrontUnit = false;
  }

  const di = get(ID.daftarIsi);
  if (di) {
    frontChildren.push(...buildDaftarIsiChildren(project, di, pageMap, tables.length > 0, figures.length > 0, !isFirstFrontUnit));
    isFirstFrontUnit = false;
  }

  if (tables.length > 0) {
    frontChildren.push(...buildFloatListChildren('DAFTAR TABEL', 'Tabel', tables, !isFirstFrontUnit));
    isFirstFrontUnit = false;
  }

  if (figures.length > 0) {
    frontChildren.push(...buildFloatListChildren('DAFTAR GAMBAR', 'Gambar', figures, !isFirstFrontUnit));
    isFirstFrontUnit = false;
  }

  const ab = get(ID.abstrak);
  if (ab) {
    frontChildren.push(...buildAbstrakChildren(ab, !isFirstFrontUnit));
    isFirstFrontUnit = false;
  }

  const section2: ISectionOptions = {
    properties: {
      type: SectionType.NEXT_PAGE,
      page: {
        ...basePageProps,
        pageNumbers: { start: 1, formatType: NumberFormat.LOWER_ROMAN },
      },
    },
    footers: { default: makePageNumberFooter() },
    children: frontChildren.length ? frontChildren : [new Paragraph({ children: [] })],
  };

  // SECTION 3: BODY_ARABIC (BAB I–V, Daftar Pustaka, Lampiran — Arabic restarting at 1)
  const bodyChildren: FileChild[] = [];
  let isFirstBodyUnit = true;

  for (const s of sections) {
    const kind = sectionKind(s);
    if (kind === 'chapter' || kind === 'lampiran') {
      bodyChildren.push(makeChapterHeading(s, !isFirstBodyUnit));
      isFirstBodyUnit = false;
      bodyChildren.push(...(await convertHtmlBlocks(s.contentHtml, project)));

      for (const d of sections) {
        if (d.id !== s.id && sectionKind(d) === 'sub' && rootOf(sections, d).id === s.id) {
          bodyChildren.push(makeSubHeading(d));
          bodyChildren.push(...(await convertHtmlBlocks(d.contentHtml, project)));
        }
      }
    } else if (kind === 'daftar-pustaka') {
      bodyChildren.push(...buildDaftarPustakaChildren(project, s, !isFirstBodyUnit));
      isFirstBodyUnit = false;
    }
  }

  const section3: ISectionOptions = {
    properties: {
      type: SectionType.NEXT_PAGE,
      page: {
        ...basePageProps,
        pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL },
      },
    },
    footers: { default: makePageNumberFooter() },
    children: bodyChildren.length ? bodyChildren : [new Paragraph({ children: [] })],
  };

  const doc = new Document({
    features: { updateFields: !pageMap },
    styles: {
      default: {
        document: {
          run: {
            font: FONT_BODY,
            size: SIZE_BODY,
            color: '000000',
          },
          paragraph: {
            alignment: AlignmentType.JUSTIFIED,
            spacing: { before: 0, after: 0, line: LINE_1_5, lineRule: LineRuleType.AUTO },
            indent: { firstLine: FIRST_LINE_INDENT },
          },
        },
      },
    },
    sections: [section1, section2, section3],
  });

  return Packer.toBlob(doc);
}

function sanitizeDocxFilename(title: string): string {
  const clean = (title || 'Karya_Tulis_Ilmiah')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 80);
  return `${clean || 'Karya_Tulis_Ilmiah'}.docx`;
}

export async function exportProjectToDocx(project: KtiProject, compiledPages?: CompiledPageData): Promise<string> {
  const blob = await buildProjectDocxBlob(project, compiledPages);
  const filename = sanitizeDocxFilename(project.metadata.title);
  saveAs(blob, filename);
  return filename;
}
