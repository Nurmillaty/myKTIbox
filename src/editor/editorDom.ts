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

/* ------------------------------------------------------------------ */
/* Table row / column editing (colspan- and rowspan-aware)             */
/* ------------------------------------------------------------------ */

interface CellPos {
  row: number;
  col: number;
  rs: number;
  cs: number;
}

interface TableGrid {
  rows: HTMLTableRowElement[];
  grid: (HTMLTableCellElement | undefined)[][];
  pos: Map<HTMLTableCellElement, CellPos>;
  width: number;
}

function buildGrid(table: HTMLTableElement): TableGrid {
  const rows = Array.from(table.rows).filter((r) => r.closest('table') === table);
  const grid: (HTMLTableCellElement | undefined)[][] = rows.map(() => []);
  const pos = new Map<HTMLTableCellElement, CellPos>();
  rows.forEach((tr, r) => {
    // Row spans never cross <thead>/<tbody> boundaries.
    let sectionEnd = r;
    while (sectionEnd + 1 < rows.length && rows[sectionEnd + 1].parentElement === tr.parentElement) sectionEnd++;
    let c = 0;
    for (const cell of Array.from(tr.cells)) {
      while (grid[r][c]) c++;
      const cs = Math.max(1, cell.colSpan || 1);
      const rs = Math.max(1, Math.min(cell.rowSpan || 1, sectionEnd - r + 1));
      for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) grid[r + dr][c + dc] = cell;
      pos.set(cell, { row: r, col: c, rs, cs });
      c += cs;
    }
  });
  const width = Math.max(0, ...grid.map((g) => g.length));
  return { rows, grid, pos, width };
}

function setSpan(cell: HTMLTableCellElement, name: 'colspan' | 'rowspan', n: number): void {
  if (n > 1) cell.setAttribute(name, String(n));
  else cell.removeAttribute(name);
}

function newCell(row: HTMLTableRowElement, header = row.parentElement?.tagName === 'THEAD'): HTMLTableCellElement {
  const c = row.ownerDocument.createElement(header ? 'th' : 'td');
  c.innerHTML = header ? 'Kolom' : '&nbsp;';
  return c;
}

/** Inserts `cell` into `row` at the slot after logical column `col` (cells covering it from above are skipped). */
function insertAtCol(row: HTMLTableRowElement, cell: HTMLTableCellElement, col: number, pos: Map<HTMLTableCellElement, CellPos>): void {
  const ref = Array.from(row.cells).find((c) => c !== cell && (pos.get(c)?.col ?? Infinity) > col);
  row.insertBefore(cell, ref ?? null);
}

export interface TableInfo {
  bodyRows: number;
  cols: number;
  inBody: boolean;
}

export function tableInfo(cell: HTMLElement): TableInfo | null {
  const table = cell.closest('table');
  const row = cell.closest('tr');
  if (!table || !row) return null;
  const { width } = buildGrid(table);
  const bodyRows = Array.from(table.tBodies).reduce((n, tb) => n + tb.rows.length, 0);
  return { bodyRows, cols: width, inBody: row.parentElement?.tagName === 'TBODY' };
}

/** Inserts a row below the active row matching its column structure; returns a cell to place the caret in. */
export function tableAddRow(cell: HTMLElement): HTMLTableCellElement | null {
  const table = cell.closest('table');
  const row = cell.closest('tr');
  if (!table || !row) return null;
  const { rows, grid, pos, width } = buildGrid(table);
  const r = rows.indexOf(row);
  if (r < 0) return null;
  const tr = row.ownerDocument.createElement('tr');

  if (row.parentElement?.tagName === 'THEAD') {
    const tbody = table.tBodies[0] || table.createTBody();
    for (let c = 0; c < Math.max(1, width); c++) tr.appendChild(newCell(tr, false));
    tbody.insertBefore(tr, tbody.firstChild);
    return tr.cells[0] ?? null;
  }

  const grown = new Set<HTMLTableCellElement>();
  for (let c = 0; c < width; ) {
    const slot = grid[r][c];
    if (!slot) {
      tr.appendChild(newCell(tr, false));
      c++;
      continue;
    }
    const p = pos.get(slot)!;
    if (p.row + p.rs - 1 > r) {
      // A rowspan continues past the active row: extend it over the new row instead of adding a cell.
      if (!grown.has(slot)) {
        setSpan(slot, 'rowspan', p.rs + 1);
        grown.add(slot);
      }
    } else {
      const td = newCell(tr, false);
      setSpan(td, 'colspan', p.cs);
      tr.appendChild(td);
    }
    c = p.col + p.cs;
  }
  row.after(tr);
  return tr.cells[0] ?? null;
}

/** Removes the active row (keeps at least one body row); returns a neighbouring cell for the caret. */
export function tableDeleteRow(cell: HTMLElement): HTMLTableCellElement | null {
  const table = cell.closest('table');
  const row = cell.closest('tr');
  if (!table || !row) return null;
  const info = tableInfo(cell);
  if (!info || (info.inBody && info.bodyRows <= 1)) return null;
  const { rows, grid, pos, width } = buildGrid(table);
  const r = rows.indexOf(row);
  if (r < 0) return null;
  const activeCol = pos.get(cell as HTMLTableCellElement)?.col ?? 0;

  const handled = new Set<HTMLTableCellElement>();
  for (let c = 0; c < width; ) {
    const slot = grid[r][c];
    if (!slot) {
      c++;
      continue;
    }
    const p = pos.get(slot)!;
    if (!handled.has(slot) && p.rs > 1) {
      handled.add(slot);
      setSpan(slot, 'rowspan', p.rs - 1);
      if (p.row === r) {
        const next = rows[r + 1];
        if (next) insertAtCol(next, slot, p.col, pos);
      }
    }
    c = p.col + p.cs;
  }
  const section = row.parentElement;
  row.remove();
  if (section && section.tagName === 'THEAD' && !(section as HTMLTableSectionElement).rows.length) section.remove();

  const after = buildGrid(table);
  const target = after.grid[Math.min(r, after.rows.length - 1)]?.[activeCol] ?? after.rows[0]?.cells[0];
  return target ?? null;
}

/** Inserts a column to the right of the active cell across <thead> and <tbody>; returns the new cell in the active row. */
export function tableAddCol(cell: HTMLElement): HTMLTableCellElement | null {
  const table = cell.closest('table');
  const row = cell.closest('tr');
  if (!table || !row) return null;
  const { rows, grid, pos } = buildGrid(table);
  const p0 = pos.get(cell as HTMLTableCellElement);
  if (!p0) return null;
  const x = p0.col + p0.cs - 1;
  const grown = new Set<HTMLTableCellElement>();
  let created: HTMLTableCellElement | null = null;

  rows.forEach((tr, r) => {
    const slot = grid[r][x];
    if (slot) {
      const p = pos.get(slot)!;
      if (p.col + p.cs - 1 > x) {
        // A colspan straddles the insertion point: widen it once.
        if (!grown.has(slot)) {
          setSpan(slot, 'colspan', p.cs + 1);
          grown.add(slot);
        }
        return;
      }
    }
    const c = newCell(tr);
    if (slot && pos.get(slot)!.row === r) slot.after(c);
    else insertAtCol(tr, c, x, pos);
    if (tr === row) created = c;
  });
  return created;
}

/** Removes the active column (keeps at least one column); returns a neighbouring cell for the caret. */
export function tableDeleteCol(cell: HTMLElement): HTMLTableCellElement | null {
  const table = cell.closest('table');
  const row = cell.closest('tr');
  if (!table || !row) return null;
  const { rows, grid, pos, width } = buildGrid(table);
  if (width <= 1) return null;
  const p0 = pos.get(cell as HTMLTableCellElement);
  if (!p0) return null;
  const x = p0.col;
  const r0 = rows.indexOf(row);
  const handled = new Set<HTMLTableCellElement>();
  rows.forEach((_tr, r) => {
    const slot = grid[r][x];
    if (!slot || handled.has(slot)) return;
    handled.add(slot);
    const p = pos.get(slot)!;
    if (p.cs > 1) setSpan(slot, 'colspan', p.cs - 1);
    else slot.remove();
  });

  const after = buildGrid(table);
  const g = after.grid[r0] || [];
  return g[Math.min(x, g.length - 1)] ?? after.rows[0]?.cells[0] ?? null;
}
