/**
 * DOM / HTML helpers shared by the editor and the A4 compiler.
 *
 * Stored `contentHtml` is kept *dehydrated* (matches the schema comment in kti.ts):
 *   <span class="katex-inline" data-tex="..."></span>
 *   <div class="katex-block" data-tex="..." data-eq-label="2.1"></div>
 *   <figure data-att-id="..." data-fig-num="1"><figcaption>...</figcaption></figure>
 * `hydrate()` renders KaTeX + images for display; `dehydrate()` strips them again.
 */
import katex from 'katex';
import type { CompressedAttachment, RevisionComment } from '../types/kti';

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function escapeHtml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const ROMAN: [number, string][] = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
  [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
];

/** 1 → "i", 4 → "iv" (lowercase, for FRONT_ROMAN page numbers). */
export function toRoman(n: number): string {
  let out = '';
  let rest = Math.max(1, Math.floor(n));
  for (const [v, s] of ROMAN) {
    while (rest >= v) {
      out += s;
      rest -= v;
    }
  }
  return out;
}

export const toRomanUpper = (n: number) => toRoman(n).toUpperCase();

const MINOR_WORDS = new Set([
  'dan', 'di', 'ke', 'dari', 'yang', 'untuk', 'pada', 'dengan', 'atau', 'dalam', 'terhadap', 'sebagai',
  'oleh', 'bagi', 'serta', 'secara', 'tentang', 'antara', 'kepada', 'akan', 'para', 'si', 'per',
  'of', 'the', 'and', 'in', 'on', 'for', 'to', 'a', 'an',
]);

/** Indonesian Title Case: capitalizes words except conjunctions/prepositions; keeps acronyms. */
export function toTitleCase(text: string): string {
  const words = text.trim().split(/(\s+)/);
  let wordIndex = 0;
  return words
    .map((w) => {
      if (/^\s+$/.test(w) || !w) return w;
      const idx = wordIndex++;
      if (w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w)) return w; // acronym (KTI, SMA)
      const lower = w.toLowerCase();
      if (idx > 0 && MINOR_WORDS.has(lower)) return lower;
      return lower.replace(/(^|[-'’(/"])(\p{L})/gu, (_m, p: string, c: string) => p + c.toUpperCase());
    })
    .join('');
}

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

export function formatIndonesianDate(d = new Date()): string {
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/* ------------------------------------------------------------------ */
/* Inert parsing + sanitizing                                          */
/* ------------------------------------------------------------------ */

/** Parses HTML into an inert document body (no script execution, no image loading). */
export function parseInert(html: string): HTMLElement {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html');
  return doc.body;
}

const BLOCKED_TAGS = 'script,style,iframe,object,embed,link,meta,base,form,input,button,textarea,select,svg';

/** Removes active content (imported JSON / pasted HTML may be untrusted). */
export function sanitizeRoot(root: Element): void {
  root.querySelectorAll(BLOCKED_TAGS).forEach((n) => n.remove());
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) el.removeAttribute(attr.name);
      else if ((name === 'href' || name === 'src') && val.startsWith('javascript:')) el.removeAttribute(attr.name);
      else if (name === 'style' && /expression|url\(/i.test(val)) el.removeAttribute(attr.name);
    }
  });
}

export function sanitizeHtml(html: string): string {
  const body = parseInert(html);
  sanitizeRoot(body);
  return body.innerHTML;
}

/* ------------------------------------------------------------------ */
/* KaTeX                                                               */
/* ------------------------------------------------------------------ */

export function renderTex(tex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(tex || '\\square', { displayMode, throwOnError: false, strict: 'ignore', output: 'html' });
  } catch (err) {
    return `<span class="katex-error">${escapeHtml(tex)}</span>`;
  }
}

export function inlineMathHtml(tex: string): string {
  return `<span class="katex-inline" data-tex="${escapeHtml(tex)}"></span>`;
}

export function blockMathHtml(tex: string, label = ''): string {
  return `<div class="katex-block" data-tex="${escapeHtml(tex)}" data-eq-label="${escapeHtml(label)}"></div>`;
}

/* ------------------------------------------------------------------ */
/* Hydrate / dehydrate                                                 */
/* ------------------------------------------------------------------ */

export interface HydrateContext {
  attachments: Record<string, CompressedAttachment>;
  revisions?: RevisionComment[];
  editable?: boolean;
}

export function hydrateMathElement(el: HTMLElement, editable: boolean): void {
  const tex = el.getAttribute('data-tex') || '';
  if (el.classList.contains('katex-block')) {
    const label = el.getAttribute('data-eq-label') || '';
    el.innerHTML = `<span class="katex-eq">${renderTex(tex, true)}</span>${label ? `<span class="eq-num">(${escapeHtml(label)})</span>` : ''}`;
  } else {
    el.innerHTML = renderTex(tex, false);
  }
  if (editable) el.setAttribute('contenteditable', 'false');
}

export function hydrate(root: HTMLElement, ctx: HydrateContext): void {
  const editable = !!ctx.editable;
  root.querySelectorAll<HTMLElement>('.katex-inline[data-tex], .katex-block[data-tex]').forEach((el) => hydrateMathElement(el, editable));

  root.querySelectorAll<HTMLElement>('figure[data-att-id]').forEach((fig) => {
    const att = ctx.attachments[fig.getAttribute('data-att-id') || ''];
    fig.querySelectorAll('img').forEach((i) => i.remove());
    const img = fig.ownerDocument.createElement('img');
    if (att) {
      img.src = att.dataUrl;
      img.alt = att.caption || 'Gambar';
    } else {
      img.alt = 'Gambar tidak ditemukan';
      img.className = 'img-missing';
    }
    fig.insertBefore(img, fig.firstChild);
    if (editable) {
      fig.setAttribute('contenteditable', 'false');
      fig.querySelector('figcaption')?.setAttribute('contenteditable', 'true');
    }
  });

  if (editable) {
    root.querySelectorAll('.cap-num').forEach((c) => c.setAttribute('contenteditable', 'false'));
  }

  const resolved = new Set((ctx.revisions || []).filter((r) => r.resolved).map((r) => r.id));
  root.querySelectorAll<HTMLElement>('mark[data-rev-id]').forEach((m) => {
    m.classList.toggle('rev-resolved', resolved.has(m.getAttribute('data-rev-id') || ''));
  });
}

const EDITOR_ONLY_CLASSES = ['active-cite', 'rev-resolved', 'rev-flash', 'block-selected', 'cite-missing'];

/** Converts a live (hydrated) editor root back into schema-clean contentHtml. */
export function dehydrate(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  clone.querySelectorAll<HTMLElement>('.katex-inline, .katex-block').forEach((el) => {
    el.innerHTML = '';
  });
  clone.querySelectorAll('figure[data-att-id] img').forEach((img) => img.remove());
  clone.querySelectorAll('[contenteditable]').forEach((el) => el.removeAttribute('contenteditable'));
  clone.querySelectorAll('*').forEach((el) => {
    EDITOR_ONLY_CLASSES.forEach((c) => el.classList.remove(c));
    if (el.getAttribute('class') === '') el.removeAttribute('class');
    if (el.getAttribute('style') === '') el.removeAttribute('style');
  });
  // Drop empty citations (student deleted the visible text).
  clone.querySelectorAll('cite[data-ref-id]').forEach((c) => {
    if (!c.textContent?.trim()) c.remove();
  });
  const html = clone.innerHTML.trim();
  return html === '<p><br></p>' || html === '<br>' ? '' : html;
}

/** Hydrates an HTML string (inert) and returns the rendered string — used by the compiler. */
export function hydrateHtmlString(html: string, ctx: HydrateContext): string {
  const body = parseInert(html);
  sanitizeRoot(body);
  hydrate(body, { ...ctx, editable: false });
  return body.innerHTML;
}

/** Unwraps every <mark data-rev-id> (keeps text). Optionally only for one revision id. */
export function unwrapMarks(root: Element, revId?: string): void {
  const sel = revId ? `mark[data-rev-id="${CSS.escape(revId)}"]` : 'mark[data-rev-id]';
  root.querySelectorAll(sel).forEach((m) => {
    const parent = m.parentNode;
    if (!parent) return;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    parent.removeChild(m);
  });
}

export function citedRefIdsFromHtml(html: string): string[] {
  const ids: string[] = [];
  const re = /<cite\b[^>]*data-ref-id="([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) ids.push(m[1]);
  return ids;
}

export function stripTags(html: string): string {
  return parseInert(html).textContent || '';
}

export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Clipboard copy with Android WebView textarea fallback (ported from the prototype). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '0';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, ta.value.length);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(ta);
  }
}
