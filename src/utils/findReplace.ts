/**
 * DOM-safe Find & Replace utilities.
 *
 * Parses HTML in an inert detached DOM container and traverses ONLY eligible
 * Text nodes (via TreeWalker with NodeFilter.SHOW_TEXT), skipping `.katex`,
 * `[data-cite-id]`, `cite[data-ref-id]`, `<style>`, and `<script>` subtrees so
 * base64 `<img>` data URLs, KaTeX attributes, and citation tags are never corrupted.
 */
import { parseInert } from './html';

export interface FindOptions {
  matchCase: boolean;
  wholeWord: boolean;
}

export interface FindHighlightTarget {
  sectionId: string;
  query: string;
  matchIndex: number;
  options: FindOptions;
  nonce: number;
}

export interface TextMatchInfo {
  indexInSection: number;
  text: string;
  snippet: string;
}

export interface StringMatchRange {
  start: number;
  end: number;
  text: string;
}

const SKIP_SELECTOR = '.katex, .katex-inline, .katex-block, [data-cite-id], cite[data-ref-id], style, script';
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;
const FIND_HIGHLIGHT_NAME = 'kti-find-active';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && WORD_CHAR_RE.test(ch));
}

/** Find all match ranges in a plain text string respecting matchCase and wholeWord. */
export function findMatchesInString(text: string, query: string, options: FindOptions): StringMatchRange[] {
  if (!query) return [];
  const flags = options.matchCase ? 'gu' : 'giu';
  const re = new RegExp(escapeRegex(query), flags);
  const out: StringMatchRange[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (options.wholeWord) {
      const before = start > 0 ? text[start - 1] : undefined;
      const after = end < text.length ? text[end] : undefined;
      if (isWordChar(before) || isWordChar(after)) {
        if (m[0].length === 0) re.lastIndex++;
        continue;
      }
    }
    out.push({ start, end, text: m[0] });
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

function isSkippedTextNode(node: Node): boolean {
  const parent = node.parentElement;
  if (!parent) return false;
  return Boolean(parent.closest(SKIP_SELECTOR));
}

function collectEligibleTextNodes(root: Node): Text[] {
  const doc = root.ownerDocument || document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      if (isSkippedTextNode(node)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  let cur: Node | null;
  while ((cur = walker.nextNode()) !== null) {
    nodes.push(cur as Text);
  }
  return nodes;
}

function makeSnippet(fullText: string, start: number, end: number): string {
  const pad = 28;
  const s = Math.max(0, start - pad);
  const e = Math.min(fullText.length, end + pad);
  const prefix = s > 0 ? '…' : '';
  const suffix = e < fullText.length ? '…' : '';
  return `${prefix}${fullText.slice(s, e).replace(/\s+/g, ' ')}${suffix}`;
}

/** Find all safe text-node matches in an HTML string. */
export function findMatchesInHtml(html: string, query: string, options: FindOptions): TextMatchInfo[] {
  if (!query || !html) return [];
  const root = parseInert(html);
  const nodes = collectEligibleTextNodes(root);
  const out: TextMatchInfo[] = [];
  let idx = 0;
  for (const node of nodes) {
    const val = node.nodeValue || '';
    const ranges = findMatchesInString(val, query, options);
    for (const r of ranges) {
      out.push({
        indexInSection: idx++,
        text: r.text,
        snippet: makeSnippet(val, r.start, r.end),
      });
    }
  }
  return out;
}

/** Replace a single match (by 0-based index within the section) safely in text nodes. */
export function replaceMatchInHtml(
  html: string,
  query: string,
  replacement: string,
  matchIndexInSection: number,
  options: FindOptions,
): { html: string; replaced: boolean } {
  if (!query || !html || matchIndexInSection < 0) return { html, replaced: false };
  const root = parseInert(html);
  const nodes = collectEligibleTextNodes(root);
  let idx = 0;
  for (const node of nodes) {
    const val = node.nodeValue || '';
    const ranges = findMatchesInString(val, query, options);
    for (const r of ranges) {
      if (idx === matchIndexInSection) {
        node.nodeValue = `${val.slice(0, r.start)}${replacement}${val.slice(r.end)}`;
        return { html: root.innerHTML, replaced: true };
      }
      idx++;
    }
  }
  return { html, replaced: false };
}

/** Replace all eligible text-node matches in an HTML string. */
export function replaceAllInHtml(
  html: string,
  query: string,
  replacement: string,
  options: FindOptions,
): { html: string; count: number } {
  if (!query || !html) return { html, count: 0 };
  const root = parseInert(html);
  const nodes = collectEligibleTextNodes(root);
  let count = 0;
  for (const node of nodes) {
    const val = node.nodeValue || '';
    const ranges = findMatchesInString(val, query, options);
    if (!ranges.length) continue;
    let next = '';
    let cursor = 0;
    for (const r of ranges) {
      next += val.slice(cursor, r.start) + replacement;
      cursor = r.end;
      count++;
    }
    next += val.slice(cursor);
    node.nodeValue = next;
  }
  return { html: count > 0 ? root.innerHTML : html, count };
}

/* ---------------- Live DOM highlight & scroll (non-invasive) ---------------- */

function getCssHighlights(): Map<string, unknown> | null {
  const cssObj = globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined;
  return cssObj?.highlights ?? null;
}

export function clearFindHighlight(): void {
  const highlights = getCssHighlights();
  highlights?.delete(FIND_HIGHLIGHT_NAME);
}

function findScrollableAncestor(el: HTMLElement | null): HTMLElement | null {
  let cur = el?.parentElement ?? null;
  while (cur) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && cur.scrollHeight > cur.clientHeight + 4) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

function scrollRangeIntoView(range: Range): void {
  const rect = range.getBoundingClientRect();
  const parentEl =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as HTMLElement)
      : range.startContainer.parentElement;
  if (!parentEl) return;

  if (rect.width === 0 && rect.height === 0) {
    parentEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  const scroller = findScrollableAncestor(parentEl);
  if (scroller) {
    const sRect = scroller.getBoundingClientRect();
    const targetTop = scroller.scrollTop + (rect.top - sRect.top) - scroller.clientHeight / 2 + rect.height / 2;
    scroller.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  } else {
    const targetTop = window.scrollY + rect.top - window.innerHeight / 2 + rect.height / 2;
    window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }
}

/**
 * Highlight and scroll to the Nth match inside a live DOM container without
 * mutating the container's HTML (uses CSS Custom Highlight API when available,
 * falling back to selection range + smooth scroll).
 */
export function highlightMatchInElement(
  container: HTMLElement,
  query: string,
  matchIndexInSection: number,
  options: FindOptions,
): boolean {
  clearFindHighlight();
  if (!query || matchIndexInSection < 0) return false;
  const nodes = collectEligibleTextNodes(container);
  let idx = 0;
  for (const node of nodes) {
    const val = node.nodeValue || '';
    const ranges = findMatchesInString(val, query, options);
    for (const r of ranges) {
      if (idx === matchIndexInSection) {
        const range = document.createRange();
        range.setStart(node, r.start);
        range.setEnd(node, r.end);
        scrollRangeIntoView(range);

        const highlights = getCssHighlights();
        const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight;
        if (highlights && HighlightCtor) {
          highlights.set(FIND_HIGHLIGHT_NAME, new HighlightCtor(range));
        } else {
          const sel = window.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
        return true;
      }
      idx++;
    }
  }
  return false;
}
