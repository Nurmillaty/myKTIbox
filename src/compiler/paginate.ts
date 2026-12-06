/**
 * Two-Pass A4 Pagination Engine
 * ------------------------------------------------------------------
 * PASS 1 — flows every compiled unit into real, off-screen A4 page boxes
 *          (210×297mm, content box 140×227mm at margins 40/40/30/30) using the
 *          browser's own layout engine, splitting paragraphs at word boundaries,
 *          tables at row boundaries, and keeping headings with their next block.
 *          It then records the true page label of every `data-toc-id` heading,
 *          `Tabel X.Y` and `Gambar N`.
 * PASS 2 — injects those labels into DAFTAR ISI, re-flows, and verifies the
 *          page map is stable (repeats up to 3× if the TOC itself grew).
 */
import type { KtiProject, PaginationZone } from '../types/kti';
import { toRoman } from '../utils/html';
import { compileDocument, type CompileUnit, type FloatEntry, type PageMap } from './compileDocument';

export type { FloatEntry };

export interface CompiledPage {
  index: number;
  zone: PaginationZone;
  unitKey: string;
  /** Printed page label ("i", "ii", "1", …) or null for the cover. */
  label: string | null;
  html: string;
}

export interface PaginationResult {
  pages: CompiledPage[];
  toc: PageMap;
  tables: FloatEntry[];
  figures: FloatEntry[];
}

export interface CompileResult extends PaginationResult {
  passes: number;
  stable: boolean;
  durationMs: number;
  compiledAt: string;
}

const TOLERANCE = 0.5; // px
const ATOMIC = 'figure, .katex-block, .signature, .no-split, .toc-row, img, svg, hr, .cover-page';
const SPLITTABLE_TEXT = 'p, li, ol, ul, blockquote, .transcript-line, div';
const SKIP_IN_SPLIT = '.katex, .katex-inline, .katex-block, figure, table, .eq-num, .cap-num';
const FLATTEN = '.toc, .dp-list';

/* ------------------------------------------------------------------ */
/* Page boxes                                                          */
/* ------------------------------------------------------------------ */

interface LivePage {
  zone: PaginationZone;
  unitKey: string;
  page: HTMLElement;
  box: HTMLElement;
}

function createPage(host: HTMLElement, unit: CompileUnit): LivePage {
  const page = document.createElement('div');
  page.className = 'kti-page';
  const box = document.createElement('div');
  box.className = 'kti-page-content kti-doc';
  page.appendChild(box);
  host.appendChild(page);
  return { zone: unit.zone, unitKey: unit.key, page, box };
}

function fits(box: HTMLElement): boolean {
  const last = box.lastElementChild as HTMLElement | null;
  if (!last) return true;
  const limit = box.getBoundingClientRect().bottom + TOLERANCE;
  return last.getBoundingClientRect().bottom <= limit;
}

function isHeading(el: Element): boolean {
  return /^H[1-4]$/.test(el.tagName);
}

function lineHeightPx(box: HTMLElement): number {
  const cs = getComputedStyle(box);
  const fs = parseFloat(cs.fontSize) || 16;
  const lh = parseFloat(cs.lineHeight);
  return Number.isFinite(lh) ? lh : fs * 1.5;
}

/* ------------------------------------------------------------------ */
/* Normalization: explode lists so every <li> can flow independently   */
/* ------------------------------------------------------------------ */

function normalizeBlocks(html: string): HTMLElement[] {
  const tpl = document.createElement('template'); // inert until adopted
  tpl.innerHTML = html;
  const out: HTMLElement[] = [];
  const pushText = (text: string) => {
    if (!text.trim()) return;
    const p = document.createElement('p');
    p.textContent = text;
    out.push(p);
  };
  // Flow containers (DAFTAR ISI rows, DAFTAR PUSTAKA entries) are flattened so each row flows on its own.
  tpl.content.querySelectorAll(FLATTEN).forEach((c) => c.replaceWith(...Array.from(c.childNodes)));
  for (const node of Array.from(tpl.content.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText(node.textContent || '');
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as HTMLElement;
    if (el.tagName === 'OL' || el.tagName === 'UL') {
      const startAttr = Number(el.getAttribute('start') || '1');
      const items = Array.from(el.children).filter((c) => c.tagName === 'LI');
      items.forEach((li, i) => {
        const list = el.cloneNode(false) as HTMLElement;
        if (el.tagName === 'OL') list.setAttribute('start', String(startAttr + i));
        list.appendChild(li);
        out.push(list);
      });
      continue;
    }
    if (el.tagName === 'BR') continue;
    out.push(el);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Splitting                                                           */
/* ------------------------------------------------------------------ */

interface Point {
  node: Text;
  offset: number;
}

function collectPoints(el: HTMLElement): Point[] {
  const points: Point[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = walker.nextNode())) {
    const text = n as Text;
    if (text.parentElement?.closest(SKIP_IN_SPLIT)) continue;
    const s = text.data;
    for (let i = 0; i < s.length - 1; i++) {
      if (/\s/.test(s[i]) && !/\s/.test(s[i + 1])) points.push({ node: text, offset: i + 1 });
    }
  }
  return points;
}

function makePart(el: HTMLElement, from: Point | null, to: Point | null): HTMLElement {
  const range = document.createRange();
  if (from) range.setStart(from.node, from.offset);
  else range.setStart(el, 0);
  if (to) range.setEnd(to.node, to.offset);
  else range.setEnd(el, el.childNodes.length);
  const shell = el.cloneNode(false) as HTMLElement;
  shell.appendChild(range.cloneContents());
  return shell;
}

function splitText(el: HTMLElement, box: HTMLElement, minLines: number): { head: HTMLElement; tail: HTMLElement } | null {
  const points = collectPoints(el);
  if (!points.length) return null;
  let lo = 0;
  let hi = points.length - 1;
  let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const head = makePart(el, null, points[mid]);
    head.classList.add('split-head');
    box.appendChild(head);
    const ok = fits(box);
    box.removeChild(head);
    if (ok) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best < 0) return null;
  const head = makePart(el, null, points[best]);
  const tail = makePart(el, points[best], null);
  head.classList.add('split-head');
  tail.classList.add('split-tail');
  if (!(tail.textContent || '').trim()) return null;
  // Orphan control: refuse a head shorter than `minLines` lines.
  if (minLines > 1) {
    box.appendChild(head);
    const h = head.getBoundingClientRect().height;
    box.removeChild(head);
    if (h < lineHeightPx(box) * minLines - 1) return null;
  }
  return { head, tail };
}

function splitTable(table: HTMLTableElement, box: HTMLElement): { head: HTMLElement; tail: HTMLElement } | null {
  const rows = Array.from(table.tBodies).flatMap((tb) => Array.from(tb.rows));
  if (rows.length < 2) return null;
  const build = (from: number, to: number, withCaption: boolean) => {
    const t = table.cloneNode(false) as HTMLTableElement;
    if (withCaption && table.caption) t.appendChild(table.caption.cloneNode(true));
    if (!withCaption) {
      const cap = document.createElement('caption');
      cap.className = 'cont-caption';
      cap.textContent = `Lanjutan Tabel ${table.getAttribute('data-tab-num') || ''}`.trim();
      t.appendChild(cap);
    }
    if (table.tHead) t.appendChild(table.tHead.cloneNode(true));
    const tb = document.createElement('tbody');
    rows.slice(from, to).forEach((r) => tb.appendChild(r.cloneNode(true)));
    t.appendChild(tb);
    return t;
  };
  const isTail = table.classList.contains('split-tail');
  let best = 0;
  let lo = 1;
  let hi = rows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const head = build(0, mid, !isTail);
    box.appendChild(head);
    const ok = fits(box);
    box.removeChild(head);
    if (ok) {
      best = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (best < 1) return null;
  const head = build(0, best, !isTail);
  const tail = build(best, rows.length, false);
  tail.classList.add('split-tail');
  return { head, tail };
}

function trySplit(el: HTMLElement, box: HTMLElement, freshPage: boolean): { head: HTMLElement; tail: HTMLElement } | null {
  if (el.matches(ATOMIC) || isHeading(el)) return null;
  if (el.tagName === 'TABLE') return splitTable(el as HTMLTableElement, box);
  if (el.matches(SPLITTABLE_TEXT)) return splitText(el, box, freshPage ? 1 : 2);
  return null;
}

/* ------------------------------------------------------------------ */
/* Pass engine                                                         */
/* ------------------------------------------------------------------ */

export function paginate(units: CompileUnit[], host: HTMLElement): PaginationResult {
  host.innerHTML = '';
  const pages: LivePage[] = [];

  for (const unit of units) {
    let cur = createPage(host, unit);
    pages.push(cur);
    if (unit.fixed) {
      cur.box.innerHTML = unit.html;
      continue;
    }
    const queue = normalizeBlocks(unit.html);
    const contentCount = () => Array.from(cur.box.children).filter((c) => !isHeading(c)).length;
    let guard = 0;

    while (queue.length && guard++ < 20000) {
      const el = queue.shift()!;
      cur.box.appendChild(el);

      if (fits(cur.box)) {
        // Keep-with-next: a heading needs room for ≥ 2 body lines after it.
        if (isHeading(el) && queue.length && contentCount() > 0) {
          const boxBottom = cur.box.getBoundingClientRect().bottom;
          const room = boxBottom - el.getBoundingClientRect().bottom;
          if (room < lineHeightPx(cur.box) * 2) {
            cur.box.removeChild(el);
            const carried: HTMLElement[] = [el];
            while (cur.box.lastElementChild && isHeading(cur.box.lastElementChild) && contentCount() > 0) {
              carried.unshift(cur.box.removeChild(cur.box.lastElementChild) as HTMLElement);
            }
            cur = createPage(host, unit);
            pages.push(cur);
            queue.unshift(...carried);
          }
        }
        continue;
      }

      // Overflow.
      cur.box.removeChild(el);
      const fresh = contentCount() === 0;
      const parts = trySplit(el, cur.box, fresh);
      if (parts) {
        cur.box.appendChild(parts.head);
        queue.unshift(parts.tail);
        cur = createPage(host, unit);
        pages.push(cur);
        continue;
      }
      if (fresh) {
        // Taller than a full page and unsplittable: place it anyway (clipped) to guarantee progress.
        cur.box.appendChild(el);
        if (queue.length) {
          cur = createPage(host, unit);
          pages.push(cur);
        }
        continue;
      }
      // Move to next page, carrying any trailing headings along (keep-with-next).
      const carried: HTMLElement[] = [el];
      while (cur.box.lastElementChild && isHeading(cur.box.lastElementChild) && contentCount() > 0) {
        carried.unshift(cur.box.removeChild(cur.box.lastElementChild) as HTMLElement);
      }
      cur = createPage(host, unit);
      pages.push(cur);
      queue.unshift(...carried);
    }
  }

  // Page labels: none on cover · i, ii, iii… front · 1, 2, 3… from BAB I to the end.
  let roman = 0;
  let arabic = 0;
  const toc: PageMap = {};
  const tables: FloatEntry[] = [];
  const figures: FloatEntry[] = [];
  const seenTab = new Set<string>();
  const seenFig = new Set<string>();

  const compiled: CompiledPage[] = pages.map((p, index) => {
    const label = p.zone === 'COVER' ? null : p.zone === 'FRONT_ROMAN' ? toRoman(++roman) : String(++arabic);
    if (label) {
      p.box.querySelectorAll<HTMLElement>('[data-toc-id]').forEach((h) => {
        const id = h.getAttribute('data-toc-id')!;
        if (!(id in toc)) toc[id] = label;
      });
      p.box.querySelectorAll<HTMLElement>('table[data-tab-num]').forEach((t) => {
        const num = t.getAttribute('data-tab-num')!;
        if (!num || seenTab.has(num)) return;
        seenTab.add(num);
        const cap = (t as HTMLTableElement).caption;
        const capText = (cap?.textContent || '').replace(/^\s*Tabel\s+\S+\s*/, '').trim();
        tables.push({ num, caption: capText, page: label });
      });
      p.box.querySelectorAll<HTMLElement>('figure[data-fig-num]').forEach((f) => {
        const num = f.getAttribute('data-fig-num')!;
        if (!num || seenFig.has(num)) return;
        seenFig.add(num);
        const capText = (f.querySelector('figcaption')?.textContent || '').replace(/^\s*Gambar\s+\S+\s*/, '').trim();
        figures.push({ num, caption: capText, page: label });
      });
    }
    return { index, zone: p.zone, unitKey: p.unitKey, label, html: p.box.innerHTML };
  });

  host.innerHTML = '';
  return { pages: compiled, toc, tables, figures };
}

function sameMap(a: PageMap, b: PageMap): boolean {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => a[k] === b[k]);
}

function sameFloats(a: FloatEntry[], b: FloatEntry[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((e, i) => e.num === b[i].num && e.page === b[i].page && e.caption === b[i].caption);
}

let fontsPrimed: Promise<unknown> | null = null;

/** Make sure Times New Roman / Tinos, Amiri and KaTeX fonts are loaded before measuring. */
export function primeFonts(): Promise<unknown> {
  if (!fontsPrimed) {
    const f = document.fonts;
    const loads = [
      '12pt "Times New Roman"',
      'bold 12pt "Times New Roman"',
      'italic 12pt "Times New Roman"',
      '12pt Tinos',
      'bold 12pt Tinos',
      'italic 12pt Tinos',
      '16pt Amiri',
      '12pt KaTeX_Main',
      'italic 12pt KaTeX_Math',
      '12pt KaTeX_Size1',
      '12pt KaTeX_Size2',
    ].map((spec) => f.load(spec).catch(() => null));
    fontsPrimed = Promise.all(loads).then(() => f.ready);
  }
  return fontsPrimed;
}

/**
 * Runs Pass 1 (measure with placeholder TOC numbers) and Pass 2 (inject real
 * numbers into DAFTAR ISI and re-flow), iterating until the page map is stable.
 */
export async function compileTwoPass(project: KtiProject, host: HTMLElement): Promise<CompileResult> {
  await primeFonts();
  const t0 = performance.now();

  // PASS 1 — measurement with placeholder page numbers in DAFTAR ISI.
  let result = paginate(compileDocument(project, null), host);
  let passes = 1;
  let stable = false;

  // PASS 2 — inject the measured page numbers into DAFTAR ISI, DAFTAR TABEL, and DAFTAR GAMBAR (repeat if front-matter length shifted).
  for (let i = 0; i < 3; i++) {
    const next = paginate(
      compileDocument(project, { toc: result.toc, tables: result.tables, figures: result.figures }),
      host,
    );
    passes++;
    stable = sameMap(next.toc, result.toc) && sameFloats(next.tables, result.tables) && sameFloats(next.figures, result.figures);
    result = next;
    if (stable) break;
  }

  return {
    ...result,
    passes,
    stable,
    durationMs: Math.round(performance.now() - t0),
    compiledAt: new Date().toISOString(),
  };
}
