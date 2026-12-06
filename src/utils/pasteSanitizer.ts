/**
 * Structured paste sanitizer for tables and lists copied from Microsoft Word, Excel and Google Sheets/Docs.
 *
 * Output is schema-clean block HTML using only:
 *   <p>, <br>, <strong>, <em>, <u>, <sup>, <sub>, <ol>/<ul>/<li>,
 *   <table data-tab-num=""><caption><span class="cap-num">Tabel</span> …</caption><thead>/<tbody>/<tr>/<th>/<td>
 * (cells keep only valid integer colspan / rowspan). Every style, class (MsoNormal, MsoTableGrid, xl65 …),
 * width / height / bgcolor, <colgroup>/<col>, <o:p> and Word conditional comments are dropped.
 *
 * Tables use the exact canonical markup produced by `tableHtml()` in numbering.ts, so `applyNumbering()`
 * assigns the chapter-prefixed "Tabel X.Y" label, the paginator lists them in DAFTAR TABEL, and
 * exportDocx.ts converts them like dialog-inserted tables.
 */
import { escapeHtml, parseInert, sanitizeRoot, stripTags } from './html';

export interface StructuredPaste {
  /** Block HTML ready for insertBlocks(). */
  html: string;
  tableCount: number;
  listCount: number;
}

export const PASTED_TABLE_CAPTION = 'Judul Tabel';

/** Line separator sentinel used while serializing (never appears in escaped output). */
const SEP = '\u2029';

const JUNK_TAGS = 'title,head,meta,link,xml,colgroup,col,img,svg,video,audio,canvas,map,area';

const INLINE_MAP: Record<string, string> = {
  STRONG: 'strong',
  B: 'strong',
  EM: 'em',
  I: 'em',
  U: 'u',
  INS: 'u',
  SUP: 'sup',
  SUB: 'sub',
};

/** Elements that start a new line / paragraph when flattened to inline content. */
const LINE_TAGS = new Set([
  'P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'TR', 'HR',
  'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'ASIDE', 'MAIN', 'DT', 'DD', 'CAPTION', 'FIGCAPTION',
  'TABLE', 'OL', 'UL', 'DL', 'ADDRESS', 'CENTER',
]);

const MSO_LIST_RE = /mso-list\s*:\s*(l\d+)\s+level(\d+)/i;
const MSO_IGNORE_RE = /mso-list\s*:\s*ignore/i;

function styleOf(el: Element): string {
  return el.getAttribute('style') || '';
}

function isMsoIgnore(el: Element): boolean {
  return MSO_IGNORE_RE.test(styleOf(el));
}

/** Inline formatting expressed via CSS (Google Sheets / Docs spans, Word run styles). */
function styleMarks(el: Element): string[] {
  const s = styleOf(el).toLowerCase();
  if (!s) return [];
  const marks: string[] = [];
  const fw = s.match(/font-weight\s*:\s*([a-z0-9]+)/);
  if (fw && (fw[1] === 'bold' || fw[1] === 'bolder' || (/^\d+$/.test(fw[1]) && Number(fw[1]) >= 600))) marks.push('strong');
  if (/font-style\s*:\s*italic/.test(s)) marks.push('em');
  if (/text-decoration[a-z-]*\s*:[^;]*underline/.test(s)) marks.push('u');
  const va = s.match(/vertical-align\s*:\s*(super|sub)/);
  if (va) marks.push(va[1] === 'super' ? 'sup' : 'sub');
  return marks;
}

function wrapMarks(inner: string, marks: string[]): string {
  if (!marks.length || !stripTags(inner).trim()) return inner;
  return marks.reduceRight((acc, m) => `<${m}>${acc}</${m}>`, inner);
}

function collapseText(raw: string): string {
  return escapeHtml(raw.replace(new RegExp(SEP, 'g'), ' ').replace(/[\s\u00a0]+/g, ' '));
}

/**
 * Serializes a node into whitelisted inline HTML. Block-level descendants are separated by SEP
 * so callers can turn them into paragraphs (body) or <br> joins (table cells / list items).
 */
function inlineHtml(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return collapseText(node.textContent || '');
  if (node.nodeType !== Node.ELEMENT_NODE) return '';
  const el = node as HTMLElement;
  const tag = el.tagName.toUpperCase();
  if (tag === 'O:P' || isMsoIgnore(el)) return '';
  if (tag === 'BR') return '<br>';

  let inner = '';
  for (const child of Array.from(el.childNodes)) inner += inlineHtml(child);

  if (tag === 'TD' || tag === 'TH') return `${inner} `;
  if (LINE_TAGS.has(tag)) return `${SEP}${wrapMarks(inner, styleMarks(el))}${SEP}`;
  let mapped = INLINE_MAP[tag];
  // Google Docs wraps the whole clipboard in <b style="font-weight:normal">.
  if (mapped === 'strong' && /font-weight\s*:\s*(normal|[1-5]00)\b/i.test(styleOf(el))) mapped = '';
  if (mapped) return stripTags(inner).trim() ? `<${mapped}>${inner}</${mapped}>` : inner;
  return wrapMarks(inner, styleMarks(el));
}

/** Splits serialized inline HTML into clean, non-empty lines. */
function toLines(html: string): string[] {
  return html
    .split(SEP)
    .map((line) =>
      line
        .replace(/ {2,}/g, ' ')
        .replace(/^(\s|<br>)+|(\s|<br>)+$/g, '')
        .replace(/\s*<br>\s*/g, '<br>')
        .replace(/(<br>){3,}/g, '<br><br>'),
    )
    .filter((line) => stripTags(line).replace(/\u00a0/g, ' ').trim());
}

function cellContent(cell: Element): string {
  return wrapMarks(toLines(inlineHtml(cell).replace(/ $/, '')).join('<br>'), styleMarks(cell));
}

function spanAttr(cell: Element, name: 'colspan' | 'rowspan', max: number): string {
  const raw = (cell.getAttribute(name) || '').trim();
  if (!/^\d+$/.test(raw)) return '';
  const n = Math.min(Number(raw), max);
  return n > 1 ? ` ${name}="${n}"` : '';
}

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

interface CleanCell {
  html: string;
  attrs: string;
  rowspan: number;
}

/** Returns canonical myKTIbox table HTML, '' for an empty table, or null for a single cell (paste as text). */
function cleanTable(table: HTMLTableElement): string | null {
  const rows = Array.from(table.rows).filter((r) => r.closest('table') === table);
  const parsed = rows
    .map((tr) => ({
      inHead: tr.parentElement?.tagName === 'THEAD',
      allTh: tr.cells.length > 0 && Array.from(tr.cells).every((c) => c.tagName === 'TH'),
      cells: Array.from(tr.cells).map<CleanCell>((c) => ({
        html: cellContent(c),
        attrs: spanAttr(c, 'colspan', 100) + spanAttr(c, 'rowspan', 1000),
        rowspan: Number(spanAttr(c, 'rowspan', 1000).replace(/\D/g, '')) || 1,
      })),
    }))
    .filter((r) => r.cells.length > 0);

  const totalCells = parsed.reduce((n, r) => n + r.cells.length, 0);
  if (totalCells === 0) return '';
  if (totalCells === 1) return null;
  if (!parsed.some((r) => r.cells.some((c) => stripTags(c.html).trim()))) return '';

  let headCount = 0;
  while (headCount < parsed.length && parsed[headCount].inHead) headCount++;
  if (headCount === 0 && parsed.length > 1) {
    // Excel / Sheets / most Word tables have no <thead>: promote the first row (same convention as DOCX import),
    // unless a rowspan would straddle the header/body boundary.
    const first = parsed[0];
    if (first.cells.every((c) => c.rowspan === 1) || first.allTh) headCount = 1;
  }
  if (headCount >= parsed.length) headCount = 0; // keep at least one body row

  const cellHtml = (tag: 'th' | 'td', c: CleanCell) => `<${tag}${c.attrs}>${c.html || '&nbsp;'}</${tag}>`;
  const head = parsed
    .slice(0, headCount)
    .map((r) => `<tr>${r.cells.map((c) => cellHtml('th', c)).join('')}</tr>`)
    .join('');
  const body = parsed
    .slice(headCount)
    .map((r) => `<tr>${r.cells.map((c) => cellHtml('td', c)).join('')}</tr>`)
    .join('');

  const capText = table.caption ? (table.caption.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim() : '';
  const caption = escapeHtml(capText.replace(/^tabel\s+[\w.]+\s*[:.\-–—]?\s*/i, '').trim() || PASTED_TABLE_CAPTION);
  return `<table data-tab-num=""><caption><span class="cap-num">Tabel</span> ${caption}</caption>${head ? `<thead>${head}</thead>` : ''}<tbody>${body}</tbody></table>`;
}

/* ------------------------------------------------------------------ */
/* Lists                                                               */
/* ------------------------------------------------------------------ */

function cleanList(list: HTMLElement): string {
  const tag = list.tagName.toUpperCase() === 'OL' ? 'ol' : 'ul';
  const items: string[] = [];
  for (const child of Array.from(list.children)) {
    const cTag = child.tagName.toUpperCase();
    if (cTag === 'OL' || cTag === 'UL') {
      // Nested list placed directly in the list (Google Docs / some browsers): attach to previous item.
      const nested = cleanList(child as HTMLElement);
      if (!nested) continue;
      if (items.length) items[items.length - 1] = items[items.length - 1].replace(/<\/li>$/, `${nested}</li>`);
      else items.push(`<li>${nested}</li>`);
      continue;
    }
    const ownContent = Array.from(child.childNodes)
      .filter((n) => !(n.nodeType === Node.ELEMENT_NODE && /^(OL|UL)$/i.test((n as Element).tagName)))
      .map((n) => inlineHtml(n))
      .join('');
    const text = wrapMarks(toLines(ownContent).join('<br>'), styleMarks(child));
    const nested = Array.from(child.querySelectorAll(':scope > ol, :scope > ul'))
      .map((n) => cleanList(n as HTMLElement))
      .join('');
    if (text || nested) items.push(`<li>${text}${nested}</li>`);
  }
  if (!items.length) return '';
  const startRaw = (list.getAttribute('start') || '').trim();
  const start = tag === 'ol' && /^\d+$/.test(startRaw) && Number(startRaw) > 1 ? ` start="${Number(startRaw)}"` : '';
  return `<${tag}${start}>${items.join('')}</${tag}>`;
}

/** Converts Word "MsoListParagraph" runs (styled <p> with mso-list) into real nested <ol>/<ul>. */
function convertWordLists(root: HTMLElement): void {
  const doc = root.ownerDocument;
  const isListPara = (n: Node | null): n is HTMLElement =>
    !!n && n.nodeType === Node.ELEMENT_NODE && MSO_LIST_RE.test(styleOf(n as Element)) && !isMsoIgnore(n as Element);

  const candidates = Array.from(root.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, h6, div')).filter(isListPara);
  const done = new Set<HTMLElement>();
  for (const firstPara of candidates) {
    if (done.has(firstPara) || !firstPara.isConnected) continue;
    // Gather the run of consecutive list paragraphs (skipping whitespace text / comments).
    const group: HTMLElement[] = [];
    let cur: Node | null = firstPara;
    while (cur) {
      if (isListPara(cur)) {
        group.push(cur);
        done.add(cur);
      } else if (!(cur.nodeType === Node.TEXT_NODE && !(cur.textContent || '').trim()) && cur.nodeType !== Node.COMMENT_NODE) break;
      cur = cur.nextSibling;
    }

    const stack: { level: number; list: HTMLElement }[] = [];
    let topList: HTMLElement | null = null;
    for (const para of group) {
      const level = Number(styleOf(para).match(MSO_LIST_RE)?.[2] || '1');
      const marker = (Array.from(para.querySelectorAll('*')).find((e) => isMsoIgnore(e))?.textContent || '').replace(/\u00a0/g, ' ').trim();
      const ordered = /^(\(?[0-9]+|\(?[a-z]{1,4}|\(?[ivxlcdm]+)[.)]/i.test(marker);
      while (stack.length > 1 && stack[stack.length - 1].level > level) stack.pop();
      let top = stack[stack.length - 1];
      if (!top || top.level < level) {
        const list = doc.createElement(ordered ? 'ol' : 'ul');
        if (top) {
          const lastLi = top.list.lastElementChild || top.list.appendChild(doc.createElement('li'));
          lastLi.appendChild(list);
        } else topList = list;
        stack.push({ level, list });
        top = stack[stack.length - 1];
      }
      const li = doc.createElement('li');
      while (para.firstChild) li.appendChild(para.firstChild);
      top.list.appendChild(li);
    }
    if (topList) group[0].before(topList);
    group.forEach((p) => p.remove());
  }
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

/**
 * Returns structured block HTML when the clipboard HTML contains tables or lists; null when the paste is
 * plain prose (caller should then use `sanitizePastedParagraphs`).
 */
export function sanitizePastedStructured(htmlData: string): StructuredPaste | null {
  if (!htmlData || !/<(table|ol|ul|li)\b|mso-list/i.test(htmlData)) return null;

  // Word conditional comments: drop downlevel-hidden blocks entirely, unwrap downlevel-revealed markers.
  const pre = htmlData
    .replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, '')
    .replace(/<!\[if[^\]]*\]>|<!\[endif\]>/gi, '');
  const body = parseInert(pre);
  sanitizeRoot(body);
  body.querySelectorAll(JUNK_TAGS).forEach((n) => n.remove());
  const comments: Node[] = [];
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_COMMENT);
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((c) => c.parentNode?.removeChild(c));

  convertWordLists(body);
  if (!body.querySelector('table, ol, ul')) return null;

  const blocks: string[] = [];
  let buffer = '';
  let tableCount = 0;
  let listCount = 0;
  const flush = () => {
    toLines(buffer).forEach((line) => blocks.push(`<p>${line}</p>`));
    buffer = '';
  };

  const walk = (parent: Node) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType !== Node.ELEMENT_NODE) {
        buffer += inlineHtml(node);
        continue;
      }
      const el = node as HTMLElement;
      const tag = el.tagName.toUpperCase();
      if (tag === 'TABLE') {
        const table = cleanTable(el as HTMLTableElement);
        if (table === null) {
          buffer += inlineHtml(el);
        } else if (table) {
          flush();
          blocks.push(table);
          tableCount++;
        }
      } else if (tag === 'OL' || tag === 'UL') {
        const list = cleanList(el);
        if (list) {
          flush();
          blocks.push(list);
          listCount++;
        }
      } else if (el.querySelector('table, ol, ul')) {
        const isLine = LINE_TAGS.has(tag);
        if (isLine) buffer += SEP;
        walk(el);
        if (isLine) buffer += SEP;
      } else {
        buffer += inlineHtml(el);
      }
    }
  };
  walk(body);
  flush();

  if (!tableCount && !listCount) return null;
  return { html: blocks.join(''), tableCount, listCount };
}
