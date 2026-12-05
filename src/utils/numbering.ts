/**
 * Automatic numbering of display equations (2.1), tables (Tabel 4.1) and figures (Gambar N).
 *  - Equations & tables are chapter-prefixed and restart per BAB (Lampiran use "L1.1").
 *  - Figures are numbered sequentially through the whole body.
 */
import type { KtiProject } from '../types/kti';
import { escapeHtml, parseInert } from './html';
import { babNumber, lampiranNumber, rootOf, visibleSections } from './tree';

export interface NumberingCounters {
  chapter: string;
  eq: number;
  tab: number;
  fig: number;
}

function ensureCapNum(container: HTMLElement, text: string, editable: boolean): void {
  let cap = container.querySelector<HTMLElement>(':scope > .cap-num');
  if (!cap) {
    cap = container.ownerDocument.createElement('span');
    cap.className = 'cap-num';
    container.insertBefore(container.ownerDocument.createTextNode(' '), container.firstChild);
    container.insertBefore(cap, container.firstChild);
  }
  if (editable) cap.setAttribute('contenteditable', 'false');
  if (cap.textContent !== text) cap.textContent = text;
}

/** Mutates `root` in place and returns the counters after it. */
export function applyNumbering(root: HTMLElement, start: NumberingCounters, editable = false): NumberingCounters {
  const c = { ...start };
  if (!c.chapter) return c;
  root.querySelectorAll<HTMLElement>('.katex-block, table, figure').forEach((el) => {
    if (el.classList.contains('katex-block')) {
      const label = `${c.chapter}.${++c.eq}`;
      if (el.getAttribute('data-eq-label') !== label) el.setAttribute('data-eq-label', label);
      let num = el.querySelector('.eq-num');
      if (!num && el.querySelector('.katex-eq')) {
        num = el.ownerDocument.createElement('span');
        num.className = 'eq-num';
        el.appendChild(num);
      }
      if (num && num.textContent !== `(${label})`) num.textContent = `(${label})`;
    } else if (el.tagName === 'TABLE') {
      const label = `${c.chapter}.${++c.tab}`;
      if (el.getAttribute('data-tab-num') !== label) el.setAttribute('data-tab-num', label);
      let cap = (el as HTMLTableElement).caption as HTMLElement | null;
      if (!cap) {
        cap = (el as HTMLTableElement).createCaption();
        cap.textContent = 'Judul tabel';
      }
      ensureCapNum(cap, `Tabel ${label}`, editable);
    } else if (el.tagName === 'FIGURE') {
      const num = String(++c.fig);
      if (el.getAttribute('data-fig-num') !== num) el.setAttribute('data-fig-num', num);
      let cap = el.querySelector<HTMLElement>(':scope > figcaption');
      if (!cap) {
        cap = el.ownerDocument.createElement('figcaption');
        cap.textContent = 'Keterangan gambar';
        el.appendChild(cap);
      }
      ensureCapNum(cap, `Gambar ${num}`, editable);
    }
  });
  return c;
}

function chapterKeyFor(project: KtiProject, sectionId: string): string {
  const s = project.sections.find((x) => x.id === sectionId);
  if (!s) return '';
  const root = rootOf(project.sections, s);
  const b = babNumber(root.id);
  if (b) return String(b);
  const l = lampiranNumber(root.id);
  if (l) return `L${l}`;
  return '';
}

const HAS_NUMBERED = /katex-block|<table|<figure/;

function countIn(html: string, counters: NumberingCounters): NumberingCounters {
  if (!HAS_NUMBERED.test(html)) return counters;
  return applyNumbering(parseInert(html), counters);
}

/** Counters in effect at the start of `sectionId` (used by the live editor). */
export function numberingStartFor(project: KtiProject, sectionId: string): NumberingCounters {
  const key = chapterKeyFor(project, sectionId);
  let c: NumberingCounters = { chapter: '', eq: 0, tab: 0, fig: 0 };
  for (const s of visibleSections(project)) {
    const k = chapterKeyFor(project, s.id);
    if (k !== c.chapter) c = { chapter: k, eq: 0, tab: 0, fig: c.fig };
    if (s.id === sectionId) return { ...c, chapter: key };
    c = countIn(s.contentHtml, c);
  }
  return { ...c, chapter: key, eq: 0, tab: 0 };
}

/** Re-numbers every visible section; returns the same project object if nothing changed. */
export function normalizeNumbering(project: KtiProject): KtiProject {
  let c: NumberingCounters = { chapter: '', eq: 0, tab: 0, fig: 0 };
  const updated = new Map<string, string>();
  for (const s of visibleSections(project)) {
    const k = chapterKeyFor(project, s.id);
    if (k !== c.chapter) c = { chapter: k, eq: 0, tab: 0, fig: c.fig };
    if (!k || !HAS_NUMBERED.test(s.contentHtml)) continue;
    const body = parseInert(s.contentHtml);
    c = applyNumbering(body, c);
    const html = body.innerHTML;
    if (html !== s.contentHtml) updated.set(s.id, html);
  }
  if (updated.size === 0) return project;
  return {
    ...project,
    sections: project.sections.map((s) => (updated.has(s.id) ? { ...s, contentHtml: updated.get(s.id)! } : s)),
  };
}

export function tableHtml(caption: string, rows: number, cols: number, header: boolean): string {
  const cell = (tag: string, text: string) => `<${tag}>${text}</${tag}>`;
  const head = header
    ? `<thead><tr>${Array.from({ length: cols }, (_, i) => cell('th', `Kolom ${i + 1}`)).join('')}</tr></thead>`
    : '';
  const body = Array.from({ length: rows }, () => `<tr>${Array.from({ length: cols }, () => cell('td', '&nbsp;')).join('')}</tr>`).join('');
  return `<table data-tab-num=""><caption><span class="cap-num">Tabel</span> ${escapeHtml(caption || 'Judul tabel')}</caption>${head}<tbody>${body}</tbody></table>`;
}

export function figureHtml(attId: string, caption: string): string {
  return `<figure data-att-id="${escapeHtml(attId)}" data-fig-num=""><figcaption><span class="cap-num">Gambar</span> ${escapeHtml(caption || 'Keterangan gambar')}</figcaption></figure>`;
}
