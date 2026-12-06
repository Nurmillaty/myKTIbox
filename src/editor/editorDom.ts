/**
 * Low-level contenteditable helpers for the section editor.
 */

export function closestIn(editor: HTMLElement, node: Node | null, selector: string): HTMLElement | null {
  if (!node) return null;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!el || !editor.contains(el)) return null;
  const found = el.closest(selector) as HTMLElement | null;
  return found && editor.contains(found) ? found : null;
}

export function findCiteFromNode(editor: HTMLElement, node: Node | null): HTMLElement | null {
  return closestIn(editor, node, 'cite[data-ref-id]');
}

export function selectionRangeIn(editor: HTMLElement): Range | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const r = sel.getRangeAt(0);
  return editor.contains(r.commonAncestorContainer) ? r : null;
}

export function restoreRange(editor: HTMLElement, range: Range | null): Range {
  editor.focus({ preventScroll: true });
  const sel = window.getSelection()!;
  let r = range && editor.contains(range.commonAncestorContainer) ? range : null;
  if (!r) {
    r = document.createRange();
    r.selectNodeContents(editor);
    r.collapse(false);
  }
  sel.removeAllRanges();
  sel.addRange(r);
  return r;
}

export function placeCaretAfter(node: Node): void {
  const r = document.createRange();
  r.setStartAfter(node);
  r.collapse(true);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(r);
}

export function placeCaretIn(textNode: Node, offset: number): void {
  const r = document.createRange();
  r.setStart(textNode, Math.min(offset, textNode.textContent?.length ?? 0));
  r.collapse(true);
  const sel = window.getSelection()!;
  sel.removeAllRanges();
  sel.addRange(r);
}

/** Port of the prototype: removes the "@" right before the caret (when the picker was opened via "@"). */
export function removeAtTrigger(range: Range): void {
  if (range.startContainer.nodeType === Node.TEXT_NODE && range.startOffset > 0) {
    const text = range.startContainer as Text;
    if (text.data[range.startOffset - 1] === '@') {
      range.setStart(text, range.startOffset - 1);
      range.deleteContents();
    }
  }
}

function htmlToNodes(html: string): Node[] {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return Array.from(tpl.content.childNodes);
}

/** Inserts an inline element at the range (replacing any selection) followed by a NBSP; caret goes after it. */
export function insertInline(editor: HTMLElement, range: Range, el: HTMLElement): void {
  // Never nest inside an existing citation or math island.
  const host = closestIn(editor, range.startContainer, 'cite, .katex-inline, .katex-block, figure');
  if (host) {
    range.setStartAfter(host);
    range.collapse(true);
  }
  const space = document.createTextNode('\u00A0');
  range.deleteContents();
  range.insertNode(space);
  range.insertNode(el);
  // If we inserted straight into the editor root (no paragraph yet), wrap in <p>.
  if (el.parentNode === editor) {
    const p = document.createElement('p');
    editor.insertBefore(p, el);
    p.appendChild(el);
    p.appendChild(space);
  }
  placeCaretAfter(space);
}

export function topLevelBlock(editor: HTMLElement, node: Node | null): HTMLElement | null {
  let cur: Node | null = node;
  while (cur && cur.parentNode !== editor) cur = cur.parentNode;
  return cur && cur.nodeType === Node.ELEMENT_NODE ? (cur as HTMLElement) : null;
}

function isEmptyParagraph(el: Element | null): boolean {
  return !!el && el.tagName === 'P' && !(el.textContent || '').replace(/\u00A0/g, ' ').trim() && !el.querySelector('img, .katex-inline, cite');
}

/** Inserts block HTML after the caret's top-level block (replacing it if it's an empty paragraph). */
export function insertBlocks(editor: HTMLElement, range: Range | null, html: string): HTMLElement[] {
  const nodes = htmlToNodes(html).filter((n) => n.nodeType === Node.ELEMENT_NODE) as HTMLElement[];
  const block = range ? topLevelBlock(editor, range.startContainer) : null;
  if (block) {
    let ref: Node | null = block.nextSibling;
    nodes.forEach((n) => editor.insertBefore(n, ref));
    if (isEmptyParagraph(block)) block.remove();
    ref = nodes[nodes.length - 1].nextSibling;
  } else {
    if (editor.childNodes.length === 1 && isEmptyParagraph(editor.firstElementChild)) editor.innerHTML = '';
    nodes.forEach((n) => editor.appendChild(n));
  }
  const last = nodes[nodes.length - 1];
  if (!last.nextElementSibling) {
    const p = document.createElement('p');
    p.innerHTML = '<br>';
    editor.appendChild(p);
  }
  const after = last.nextElementSibling;
  if (after) {
    const r = document.createRange();
    r.selectNodeContents(after);
    r.collapse(true);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(r);
  }
  return nodes;
}

/**
 * Wraps the selected text in <mark data-rev-id> segments (one per text node so
 * selections crossing paragraphs / citations still produce valid HTML).
 */
export function wrapRangeInMarks(editor: HTMLElement, range: Range, revId: string): string {
  const text = range.toString().replace(/\s+/g, ' ').trim();
  const nodes: Text[] = [];
  const walker = document.createTreeWalker(range.commonAncestorContainer, NodeFilter.SHOW_TEXT);
  let n: Node | null = walker.currentNode.nodeType === Node.TEXT_NODE ? walker.currentNode : walker.nextNode();
  while (n) {
    const t = n as Text;
    if (range.intersectsNode(t) && t.data.trim() && editor.contains(t) && !t.parentElement?.closest('.katex, .cap-num, mark[data-rev-id]')) {
      nodes.push(t);
    }
    n = walker.nextNode();
  }
  for (const t of nodes) {
    let node = t;
    let start = 0;
    let end = t.data.length;
    if (t === range.startContainer) start = range.startOffset;
    if (t === range.endContainer) end = range.endOffset;
    if (start >= end) continue;
    if (end < node.data.length) node.splitText(end);
    if (start > 0) node = node.splitText(start);
    const mark = document.createElement('mark');
    mark.setAttribute('data-rev-id', revId);
    node.parentNode!.insertBefore(mark, node);
    mark.appendChild(node);
  }
  window.getSelection()?.removeAllRanges();
  return text;
}

/**
 * Inserts sanitized pasted paragraphs into the contenteditable editor while preserving
 * clean <p> structure and caret placement.
 */
export function insertSanitizedPaste(editor: HTMLElement, range: Range, paragraphs: string[]): void {
  if (!paragraphs.length) return;

  // Never paste inside a citation or math island.
  const host = closestIn(editor, range.startContainer, 'cite, .katex-inline, .katex-block, figure');
  if (host) {
    range.setStartAfter(host);
    range.collapse(true);
  }

  range.deleteContents();

  if (paragraphs.length === 1) {
    const nodes = htmlToNodes(paragraphs[0]);
    if (!nodes.length) return;
    let lastNode: Node | null = null;
    const targetBlock = topLevelBlock(editor, range.startContainer);
    if (!targetBlock) {
      const p = document.createElement('p');
      nodes.forEach((n) => {
        p.appendChild(n);
        lastNode = n;
      });
      editor.appendChild(p);
    } else {
      const frag = document.createDocumentFragment();
      nodes.forEach((n) => {
        frag.appendChild(n);
        lastNode = n;
      });
      range.insertNode(frag);
    }
    if (lastNode) placeCaretAfter(lastNode);
    return;
  }

  // Multi-paragraph paste
  const block = topLevelBlock(editor, range.startContainer);
  if (block && block.tagName === 'P') {
    const tailRange = document.createRange();
    tailRange.setStart(range.endContainer, range.endOffset);
    tailRange.setEnd(block, block.childNodes.length);
    const tailFrag = tailRange.extractContents();

    const firstNodes = htmlToNodes(paragraphs[0]);
    if (isEmptyParagraph(block)) {
      block.innerHTML = '';
    }
    firstNodes.forEach((n) => block.appendChild(n));

    let anchor: HTMLElement = block;
    let lastInsertedNode: Node | null = block.lastChild;
    for (let i = 1; i < paragraphs.length; i++) {
      const p = document.createElement('p');
      p.innerHTML = paragraphs[i];
      anchor.after(p);
      anchor = p;
      lastInsertedNode = p.lastChild;
    }

    const tailText = (tailFrag.textContent || '').replace(/\u00a0/g, ' ').trim();
    if (tailText || tailFrag.querySelector?.('cite, .katex-inline')) {
      anchor.appendChild(tailFrag);
    }

    if (lastInsertedNode) {
      placeCaretAfter(lastInsertedNode);
    } else {
      const r = document.createRange();
      r.selectNodeContents(anchor);
      r.collapse(false);
      const sel = window.getSelection()!;
      sel.removeAllRanges();
      sel.addRange(r);
    }
    return;
  }

  insertBlocks(editor, range, paragraphs.map((p) => `<p>${p}</p>`).join(''));
}

export function tableAddRow(cell: HTMLElement): void {
  const row = cell.closest('tr');
  if (!row) return;
  const clone = row.cloneNode(true) as HTMLTableRowElement;
  clone.querySelectorAll('th, td').forEach((c) => {
    const td = document.createElement('td');
    td.innerHTML = '&nbsp;';
    c.replaceWith(td);
  });
  if (row.parentElement?.tagName === 'THEAD') {
    const table = row.closest('table')!;
    const tbody = table.tBodies[0] || table.createTBody();
    tbody.insertBefore(clone, tbody.firstChild);
  } else row.after(clone);
}

export function tableAddCol(cell: HTMLElement): void {
  const table = cell.closest('table');
  const idx = (cell as HTMLTableCellElement).cellIndex;
  if (!table || idx < 0) return;
  Array.from(table.rows).forEach((r) => {
    const ref = r.cells[idx];
    const isHead = r.parentElement?.tagName === 'THEAD';
    const c = document.createElement(isHead ? 'th' : 'td');
    c.innerHTML = isHead ? 'Kolom' : '&nbsp;';
    if (ref) ref.after(c);
    else r.appendChild(c);
  });
}

export function tableDeleteRow(cell: HTMLElement): void {
  const row = cell.closest('tr');
  const table = cell.closest('table');
  if (!row || !table) return;
  const bodyRows = Array.from(table.tBodies).reduce((n, tb) => n + tb.rows.length, 0);
  if (row.parentElement?.tagName === 'TBODY' && bodyRows <= 1) return;
  row.remove();
}
