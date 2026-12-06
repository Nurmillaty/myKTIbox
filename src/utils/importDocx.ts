/**
 * Smart `.docx` manuscript importer for myKTIbox Studio.
 * ------------------------------------------------------------------
 * Uses `mammoth` to convert a Word `.docx` file to semantic HTML, strips
 * Word inline styles, compresses embedded images via Canvas into
 * `CompressedAttachment` entries, and auto-maps chapters & subheadings
 * to the matching `SectionNode` entries in `project.sections`.
 */
import mammoth from 'mammoth';
import type { CompressedAttachment, KtiProject, SectionNode } from '../types/kti';
import { countHtmlStats, escapeHtml, parseInert, sanitizeRoot, stripTags, uid } from './html';
import { compressImageDataUrl, JPEG_QUALITY, MAX_WIDTH } from './image';
import { figureHtml } from './numbering';
import { descendantsOf, ID, isAutoSection, rootOf, sectionLabel, visibleSections } from './tree';

export type ImportMode = 'replace' | 'append';

export interface DocxImportItem {
  sectionId: string;
  chapterLabel: string;
  sectionTitle: string;
  html: string;
  wordCount: number;
  hasExistingContent: boolean;
  selected: boolean;
  mode: ImportMode;
}

export interface DocxImportResult {
  fileName: string;
  items: DocxImportItem[];
  unmatchedHtml: string;
  unmatchedWordCount: number;
  attachments: Record<string, CompressedAttachment>;
  warnings: string[];
}

/* ------------------------------------------------------------------ */
/* Normalization & heading detection                                   */
/* ------------------------------------------------------------------ */

const ROMAN_TO_NUM: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
};

function normText(s: string): string {
  return s
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normKey(s: string): string {
  return normText(s)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHeadingPrefix(s: string): string {
  return normText(s)
    .replace(/^(?:[A-Z]\.|[a-z]\.|\d+(?:\.\d+)*\.?)\s+/, '')
    .trim();
}

const IGNORED_SECTION_RE =
  /^(?:halaman\s+sampul|halaman\s+judul|cover|sampul|lembar\s+pengesahan|halaman\s+pengesahan|lembar\s+persetujuan|halaman\s+persetujuan|kata\s+pengantar|daftar\s+isi|daftar\s+tabel|daftar\s+gambar|daftar\s+lampiran|daftar\s+pustaka|referensi|bibliography)$/i;

type ChapterSignal =
  | { kind: 'ignore' }
  | { kind: 'section'; sectionId: string; chapterId: string; expectTitleLine?: boolean };

function detectTopLevelSignal(text: string, sections: SectionNode[]): ChapterSignal | null {
  const clean = normText(text);
  if (!clean || clean.length > 140) return null;

  if (IGNORED_SECTION_RE.test(clean)) {
    return { kind: 'ignore' };
  }

  if (/^abstrak$/i.test(clean)) {
    const ab = sections.find((s) => s.id === ID.abstrak);
    if (ab) return { kind: 'section', sectionId: ab.id, chapterId: ab.id };
  }

  // BAB I .. BAB V (or BAB 1 .. BAB 5), with optional inline title e.g. "BAB I PENDAHULUAN"
  const babMatch = clean.match(/^bab\s+([ivx]+|[1-5])(?:\s*[:.\-–]?\s*(.*))?$/i);
  if (babMatch) {
    const rawNum = babMatch[1].toUpperCase();
    const num = ROMAN_TO_NUM[rawNum] ?? Number(rawNum);
    if (num >= 1 && num <= 5) {
      const target = sections.find((s) => s.id === ID.bab(num));
      if (target) {
        const hasInlineTitle = Boolean((babMatch[2] || '').trim());
        return { kind: 'section', sectionId: target.id, chapterId: target.id, expectTitleLine: !hasInlineTitle };
      }
      // BAB IV / V in a PROPOSAL project → ignore so it doesn't leak into BAB III
      return { kind: 'ignore' };
    }
  }

  // LAMPIRAN I .. LAMPIRAN V (or LAMPIRAN 1 .. 5)
  const lampMatch = clean.match(/^lampiran\s+([ivx]+|[1-5])(?:\s*[:.\-–]?\s*(.*))?$/i);
  if (lampMatch) {
    const rawNum = lampMatch[1].toUpperCase();
    const num = ROMAN_TO_NUM[rawNum] ?? Number(rawNum);
    if (num >= 1 && num <= 5) {
      const target = sections.find((s) => s.id === ID.lampiran(num));
      if (target) {
        const hasInlineTitle = Boolean((lampMatch[2] || '').trim());
        return { kind: 'section', sectionId: target.id, chapterId: target.id, expectTitleLine: !hasInlineTitle };
      }
    }
  }

  return null;
}

function isLikelyHeadingElement(el: HTMLElement, text: string): boolean {
  const tag = el.tagName.toUpperCase();
  if (/^H[1-6]$/.test(tag)) return true;
  if (tag !== 'P') return false;
  if (!text || text.length > 130) return false;
  // Numbered/lettered subheading like "A. Latar Belakang" or "1. Manfaat Teoretis" or "1.1 Latar Belakang"
  if (/^(?:[A-Z]\.|\d+\.\d*)\s+\S/.test(text) && !/[.!?]$/.test(text)) return true;
  // Entire paragraph is bold and short (no sentence-ending punctuation)
  const boldText = Array.from(el.querySelectorAll('strong, b'))
    .map((b) => b.textContent || '')
    .join('');
  if (boldText && normText(boldText) === text && !/[.!?]$/.test(text)) return true;
  return false;
}

function tokenOverlapScore(a: string, b: string): number {
  const ta = new Set(a.split(' ').filter((w) => w.length > 2));
  const tb = new Set(b.split(' ').filter((w) => w.length > 2));
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  ta.forEach((w) => {
    if (tb.has(w)) shared++;
  });
  return shared / Math.min(ta.size, tb.size);
}

function matchSubheading(
  text: string,
  sections: SectionNode[],
  activeChapterId: string | null,
  activeSectionId: string | null,
): SectionNode | null {
  const clean = normText(text);
  if (!clean || clean.length > 140) return null;

  const stripped = stripHeadingPrefix(clean);
  const key = normKey(stripped);
  const letterPrefix = clean.match(/^([A-Z])\.\s+/)?.[1];
  const numPrefix = clean.match(/^(\d+)\.\s+/)?.[1];
  const decimalPrefix = clean.match(/^(\d+)\.(\d+)\.?\s+/);

  const matchInPool = (pool: SectionNode[], allowPrefixFallback: boolean): SectionNode | null => {
    if (!pool.length) return null;

    // 1. Exact normalized title match
    if (key) {
      const exact = pool.find((s) => normKey(s.title) === key);
      if (exact) return exact;
    }

    // 2. Strong substring / fuzzy title match (e.g. "Latar Belakang" -> "Latar Belakang Masalah")
    if (key && key.length >= 4) {
      let best: { node: SectionNode; score: number } | null = null;
      for (const s of pool) {
        const sk = normKey(s.title);
        if (!sk) continue;
        let score = 0;
        if (sk.includes(key) || key.includes(sk)) {
          score = 0.9;
        } else {
          score = tokenOverlapScore(key, sk);
        }
        if (score >= 0.7 && (!best || score > best.score)) {
          best = { node: s, score };
        }
      }
      if (best) return best.node;
    }

    if (!allowPrefixFallback) return null;

    // 3. Prefix match ("A.", "B.", "1.", "2.", or "1.2" -> 2nd level-2 sub)
    if (letterPrefix) {
      const targetPrefix = `${letterPrefix}.`;
      const byLetter = pool.find((s) => s.level === 2 && s.prefix.toUpperCase() === targetPrefix);
      if (byLetter) return byLetter;
    }
    if (decimalPrefix) {
      const subIdx = Number(decimalPrefix[2]) - 1;
      const l2s = pool.filter((s) => s.level === 2);
      if (subIdx >= 0 && subIdx < l2s.length) return l2s[subIdx];
    }
    if (numPrefix) {
      const targetPrefix = `${numPrefix}.`;
      const activeNode = activeSectionId ? sections.find((s) => s.id === activeSectionId) : null;
      const parentL2Id = activeNode ? (activeNode.level === 2 ? activeNode.id : activeNode.parentId) : null;
      if (parentL2Id) {
        const childL3 = pool.find((s) => s.level === 3 && s.parentId === parentL2Id && s.prefix === targetPrefix);
        if (childL3) return childL3;
      }
      const anyL3 = pool.find((s) => s.level === 3 && s.prefix === targetPrefix);
      if (anyL3) return anyL3;
    }

    return null;
  };

  if (activeChapterId) {
    const chapterSubs = descendantsOf(sections, activeChapterId).filter((s) => !isAutoSection(s));
    const found = matchInPool(chapterSubs, true);
    if (found) return found;
  }

  // Fallback when student uploaded a chapter excerpt without typing "BAB I" at the top
  const allEditableSubs = sections.filter((s) => !isAutoSection(s) && s.level >= 2);
  return matchInPool(allEditableSubs, false);
}

/* ------------------------------------------------------------------ */
/* Semantic HTML cleaner (preserves inline tags, lists, tables, imgs)  */
/* ------------------------------------------------------------------ */

const INLINE_TAG_MAP: Record<string, string> = {
  STRONG: 'strong',
  B: 'strong',
  EM: 'em',
  I: 'em',
  U: 'u',
  SUP: 'sup',
  SUB: 'sub',
};

function cleanInlineNodes(parent: Node): string {
  let out = '';
  for (const child of Array.from(parent.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const txt = (child.textContent || '').replace(/\u00a0/g, ' ').replace(/\r?\n/g, ' ');
      out += escapeHtml(txt);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (tag === 'BR') {
      out += ' ';
      continue;
    }
    if (tag === 'IMG') {
      // Inline images are extracted separately into <figure> blocks.
      continue;
    }
    const mapped = INLINE_TAG_MAP[tag];
    const inner = cleanInlineNodes(el);
    if (!inner) continue;
    out += mapped ? `<${mapped}>${inner}</${mapped}>` : inner;
  }
  return out;
}

function cleanListItem(li: Element): string {
  let out = '';
  for (const child of Array.from(li.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      out += escapeHtml((child.textContent || '').replace(/\u00a0/g, ' ').replace(/\r?\n/g, ' '));
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const cEl = child as HTMLElement;
      const cTag = cEl.tagName.toUpperCase();
      if (cTag === 'OL' || cTag === 'UL') {
        out += cleanList(cEl);
      } else if (cTag === 'P') {
        const inner = cleanInlineNodes(cEl).trim();
        if (inner) out += (out ? ' ' : '') + inner;
      } else {
        const mapped = INLINE_TAG_MAP[cTag];
        const inner = cleanInlineNodes(cEl);
        if (inner) out += mapped ? `<${mapped}>${inner}</${mapped}>` : inner;
      }
    }
  }
  return out.replace(/[ \t]+/g, ' ').trim();
}

function cleanList(listEl: HTMLElement): string {
  const tag = listEl.tagName.toUpperCase() === 'OL' ? 'ol' : 'ul';
  const items: string[] = [];
  for (const child of Array.from(listEl.children)) {
    if (child.tagName.toUpperCase() !== 'LI') continue;
    const html = cleanListItem(child);
    if (html && stripTags(html).trim()) items.push(`<li>${html}</li>`);
  }
  return items.length ? `<${tag}>${items.join('')}</${tag}>` : '';
}

function cleanTable(tableEl: HTMLElement): string {
  const trs = Array.from(tableEl.querySelectorAll('tr'));
  if (!trs.length) return '';

  const buildRow = (tr: Element, cellTag: 'th' | 'td'): string => {
    const cells = Array.from(tr.children)
      .filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
      .map((cell) => {
        const parts: string[] = [];
        for (const ch of Array.from(cell.childNodes)) {
          if (ch.nodeType === Node.TEXT_NODE) {
            const t = escapeHtml((ch.textContent || '').replace(/\u00a0/g, ' ').trim());
            if (t) parts.push(t);
          } else if (ch.nodeType === Node.ELEMENT_NODE) {
            const t = cleanInlineNodes(ch).trim();
            if (t) parts.push(t);
          }
        }
        const content = parts.join(' ').replace(/\s+/g, ' ').trim() || '&nbsp;';
        const cs = cell.getAttribute('colspan');
        const rs = cell.getAttribute('rowspan');
        const attrs =
          (cs && Number(cs) > 1 ? ` colspan="${escapeHtml(cs)}"` : '') +
          (rs && Number(rs) > 1 ? ` rowspan="${escapeHtml(rs)}"` : '');
        return `<${cellTag}${attrs}>${content}</${cellTag}>`;
      });
    return cells.length ? `<tr>${cells.join('')}</tr>` : '';
  };

  const firstTr = trs[0];
  const restTrs = trs.slice(1);
  const theadHtml = restTrs.length ? `<thead>${buildRow(firstTr, 'th')}</thead>` : '';
  const bodyRows = (restTrs.length ? restTrs : [firstTr]).map((tr) => buildRow(tr, 'td')).filter(Boolean).join('');
  if (!bodyRows && !theadHtml) return '';

  return `<table data-tab-num=""><caption><span class="cap-num">Tabel</span> Judul tabel</caption>${theadHtml}<tbody>${bodyRows}</tbody></table>`;
}

/* ------------------------------------------------------------------ */
/* Main parser                                                         */
/* ------------------------------------------------------------------ */

function formatAbstractHtml(blocks: string[]): string {
  const bodyParts: string[] = [];
  let keywords = '';
  for (const b of blocks) {
    const txt = normText(stripTags(b));
    if (!txt) continue;
    const kwMatch = txt.match(/^kata\s+kunci\s*:\s*(.*)$/i);
    if (kwMatch) {
      keywords = kwMatch[1].trim();
    } else {
      bodyParts.push(txt);
    }
  }
  const combined = bodyParts.join(' ').replace(/\s+/g, ' ').trim();
  if (!combined && !keywords) return '';
  return `<p class="abstrak-text">${escapeHtml(combined)}</p><p class="kata-kunci"><strong>Kata Kunci:</strong> ${escapeHtml(keywords)}</p>`;
}

export async function parseDocxForKti(file: File, project: KtiProject): Promise<DocxImportResult> {
  const arrayBuffer = await file.arrayBuffer();
  const { value: rawHtml, messages } = await mammoth.convertToHtml({ arrayBuffer });

  const docBody = parseInert(rawHtml || '');
  sanitizeRoot(docBody);

  const attachments: Record<string, CompressedAttachment> = {};
  const warnings: string[] = messages
    .filter((m) => m.type === 'warning')
    .map((m) => m.message)
    .slice(0, 5);

  // Extract & compress any embedded images into CompressedAttachment entries
  const imgAttMap = new Map<Element, string>();
  const imgs = Array.from(docBody.querySelectorAll('img'));
  for (let i = 0; i < imgs.length; i++) {
    const img = imgs[i];
    const src = img.getAttribute('src') || '';
    if (!src.startsWith('data:image/')) continue;
    try {
      const compressed = await compressImageDataUrl(src, MAX_WIDTH, JPEG_QUALITY);
      const id = uid('att');
      const caption = normText(img.getAttribute('alt') || '') || `Gambar impor ${i + 1}`;
      attachments[id] = { id, dataUrl: compressed.dataUrl, caption };
      imgAttMap.set(img, id);
    } catch {
      warnings.push(`Satu gambar tidak dapat dikompresi dan dilewati.`);
    }
  }

  const sections = visibleSections(project);
  const buckets = new Map<string, string[]>();
  const unmatched: string[] = [];

  let activeChapterId: string | null = null;
  let activeSectionId: string | null = null;
  let ignoring = false;
  let expectChapterTitleLine = false;

  const pushBlock = (html: string) => {
    if (!html || !html.trim()) return;
    if (ignoring) return;
    if (activeSectionId) {
      const list = buckets.get(activeSectionId) ?? [];
      list.push(html);
      buckets.set(activeSectionId, list);
    } else {
      unmatched.push(html);
    }
  };

  for (const node of Array.from(docBody.childNodes)) {
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();

    // Check for embedded images inside this block
    const blockImgs = Array.from(el.querySelectorAll('img')).filter((im) => imgAttMap.has(im));

    if (tag === 'TABLE') {
      const tableMarkup = cleanTable(el);
      if (tableMarkup) pushBlock(tableMarkup);
      expectChapterTitleLine = false;
      continue;
    }

    if (tag === 'OL' || tag === 'UL') {
      const listMarkup = cleanList(el);
      if (listMarkup) pushBlock(listMarkup);
      expectChapterTitleLine = false;
      continue;
    }

    const text = normText(el.textContent || '');

    // If previous line was bare "BAB I" and this line is the chapter title ("PENDAHULUAN"), skip it.
    if (expectChapterTitleLine && activeChapterId && text) {
      const chap = sections.find((s) => s.id === activeChapterId);
      expectChapterTitleLine = false;
      if (chap && (normKey(text) === normKey(chap.title) || tokenOverlapScore(normKey(text), normKey(chap.title)) >= 0.8)) {
        continue;
      }
    }

    // Check top-level chapter / front-matter / back-matter signals
    if (text) {
      const signal = detectTopLevelSignal(text, sections);
      if (signal) {
        if (signal.kind === 'ignore') {
          ignoring = true;
          activeSectionId = null;
          activeChapterId = null;
          expectChapterTitleLine = false;
        } else {
          ignoring = false;
          activeChapterId = signal.chapterId;
          activeSectionId = signal.sectionId;
          expectChapterTitleLine = Boolean(signal.expectTitleLine);
        }
        continue;
      }

      // Check subheading matches (e.g., "A. Latar Belakang Masalah", "1. Manfaat Teoretis", or fuzzy title)
      if (!ignoring && isLikelyHeadingElement(el, text)) {
        const sub = matchSubheading(text, sections, activeChapterId, activeSectionId);
        if (sub) {
          activeSectionId = sub.id;
          activeChapterId = rootOf(sections, sub).id;
          expectChapterTitleLine = false;
          continue;
        }
      }
    }

    // Regular paragraph / heading fallback content
    if (text) {
      const inlineHtml = cleanInlineNodes(el).replace(/[ \t]+/g, ' ').trim();
      if (inlineHtml && stripTags(inlineHtml).trim()) {
        pushBlock(`<p>${inlineHtml}</p>`);
      }
    }

    // Emit any compressed images found in this block as canonical <figure> blocks
    for (const im of blockImgs) {
      const attId = imgAttMap.get(im)!;
      const att = attachments[attId];
      if (att) {
        pushBlock(figureHtml(attId, att.caption));
      }
    }
  }

  // Build ordered DocxImportItem list matching project.sections order
  const items: DocxImportItem[] = [];
  for (const s of sections) {
    const rawBlocks = buckets.get(s.id);
    if (!rawBlocks || !rawBlocks.length) continue;
    const html = s.id === ID.abstrak ? formatAbstractHtml(rawBlocks) : rawBlocks.join('');
    const wordCount = countHtmlStats(html).words;
    const hasMedia = /<table|<figure/.test(html);
    if (!wordCount && !hasMedia) continue;

    const root = rootOf(sections, s);
    const hasExistingContent =
      countHtmlStats(s.contentHtml).words > 0 || /<table|<figure/.test(s.contentHtml || '');

    items.push({
      sectionId: s.id,
      chapterLabel: root.id === s.id ? sectionLabel(s) : sectionLabel(root),
      sectionTitle: sectionLabel(s),
      html,
      wordCount,
      hasExistingContent,
      selected: true,
      mode: hasExistingContent ? 'append' : 'replace',
    });
  }

  const unmatchedHtml = unmatched.join('');
  const unmatchedWordCount = countHtmlStats(unmatchedHtml).words;

  return {
    fileName: file.name,
    items,
    unmatchedHtml,
    unmatchedWordCount,
    attachments,
    warnings,
  };
}
