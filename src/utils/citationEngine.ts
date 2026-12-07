/**
 * Indonesian Citation Engine — myKTIbox Studio
 * ------------------------------------------------------------------
 * Ported from the original `reference-prototype.html` (Studio Sitasi):
 *  - BibTeX (.bib) and RIS (.ris) client-side parsers
 *  - Deduplication (normalized DOI + normalized title::year key)
 *  - Crossref DOI lookup  (https://api.crossref.org/works/{doi})
 *  - Zotero Web API v3 fetcher (groups/{id}/items | users/{id}/items, optional Zotero-API-Key)
 *  - Indonesian in-text formatting: "dan" (2 penulis), "dkk." (3+ penulis), ", hlm. "
 *  - Indonesian APA Daftar Pustaka formatter
 *
 * Everything here is pure TypeScript (no DOM access) so it can be unit-tested
 * or reused by a future server/Firestore function.
 */
import type { CslAuthor, CslReference, ReferenceSourceType } from '../types/kti';

export type CiteMode = 'narrative' | 'parenthetical';
export type CslType = CslReference['type'];

export const SOURCE_TYPE_LABELS: Record<ReferenceSourceType, string> = {
  book: 'Buku',
  journal: 'Artikel Jurnal',
  scripture: "Al-Qur'an / Hadis",
  regulation: 'Peraturan / Dokumen',
  web: 'Situs Web',
};

export function inferSourceType(ref: Pick<CslReference, 'type' | 'sourceType'>): ReferenceSourceType {
  if (ref.sourceType) return ref.sourceType;
  if (ref.type === 'article-journal' || ref.type === 'paper-conference') return 'journal';
  if (ref.type === 'webpage') return 'web';
  return 'book';
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export function escapeHTML(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

const ANON: CslAuthor = { family: 'Anonim', literal: 'Anonim' };

/* ------------------------------------------------------------------ */
/* In-text citation (Indonesian conventions)                           */
/* ------------------------------------------------------------------ */

function authorShort(a: CslAuthor): string {
  return (a.literal || a.family || 'Anonim').trim();
}

/** 1 penulis: Nama · 2 penulis: Nama1 dan Nama2 · 3+ penulis: Nama1 dkk. */
export function formatInTextAuthor(
  ref: Pick<CslReference, 'authors'> & Partial<Pick<CslReference, 'sourceType' | 'title' | 'containerTitle'>>,
): string {
  const authors = ref.authors || [];
  if (authors.length === 0) {
    if (ref.sourceType === 'scripture') {
      return (ref.containerTitle || ref.title || "Al-Qur'an").trim();
    }
    return 'Anonim';
  }
  if (authors.length === 1) return authorShort(authors[0]);
  if (authors.length === 2) return `${authorShort(authors[0])} dan ${authorShort(authors[1])}`;
  return `${authorShort(authors[0])} dkk.`;
}

/**
 * Naratif  → Frederick (2007)          / Frederick (2007, hlm. 12)
 * Kurung   → (Frederick, 2007)         / (Frederick, 2007, hlm. 12)
 */
export function formatInTextCitation(ref: CslReference, mode: CiteMode, page?: string): string {
  const loc = page !== undefined && page !== null ? `, hlm. ${page}` : '';
  const hasAuthors = (ref.authors || []).length > 0;
  const rawYear = (ref.year || '').trim();
  const hasYear = Boolean(rawYear && rawYear !== 't.t.');

  if (ref.sourceType === 'scripture') {
    if (!hasAuthors) {
      const label = (ref.containerTitle || ref.title || "Al-Qur'an").trim();
      if (hasYear) {
        return mode === 'parenthetical' ? `(${label}, ${rawYear}${loc})` : `${label} (${rawYear}${loc})`;
      }
      if (mode === 'parenthetical') return `(${label}${loc})`;
      return loc ? `${label} (${loc.replace(/^,\s*/, '')})` : label;
    }
    const authorPart = formatInTextAuthor(ref);
    if (!hasYear) {
      const detail = (ref.containerTitle || '').trim();
      if (mode === 'parenthetical') return `(${authorPart}${detail ? `, ${detail}` : ''}${loc})`;
      const inner = [detail, loc ? loc.replace(/^,\s*/, '') : ''].filter(Boolean).join(', ');
      return inner ? `${authorPart} (${inner})` : authorPart;
    }
  }

  const authorPart = formatInTextAuthor(ref);
  const year = rawYear || 't.t.';
  if (mode === 'parenthetical') return `(${authorPart}, ${year}${loc})`;
  return `${authorPart} (${year}${loc})`;
}

/** Extracts a page locator ("hlm. 23") from visible citation text, if present. */
export function extractPageLocator(text: string): string | undefined {
  const m = text.match(/hlm\.\s*([^)]*)\)?\s*$/);
  if (!m) return undefined;
  return m[1].trim();
}

/**
 * Port of the prototype's "+ hlm." button: inserts ", hlm. " before the closing
 * parenthesis. Returns the new text and the caret index right after "hlm. ".
 */
export function addPageLocator(text: string): { text: string; caret: number } {
  let txt = text;
  if (!txt.includes('hlm.')) {
    if (txt.trimEnd().endsWith(')')) {
      const t = txt.trimEnd();
      txt = `${t.slice(0, -1)}, hlm. )`;
    } else {
      txt = `${txt} (hlm. )`;
    }
  }
  const idx = txt.indexOf('hlm. ');
  return { text: txt, caret: idx === -1 ? txt.length : idx + 5 };
}

/** Flip Naratif ↔ Kurung while preserving any page locator the student typed. */
export function flipCitationText(ref: CslReference, currentText: string, nextMode: CiteMode): string {
  return formatInTextCitation(ref, nextMode, extractPageLocator(currentText));
}

/* ------------------------------------------------------------------ */
/* Daftar Pustaka (Indonesian APA)                                     */
/* ------------------------------------------------------------------ */

function initials(given?: string): string {
  return (given || '')
    .replace(/\./g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((part) =>
      part
        .split('-')
        .map((p) => (p ? `${p[0].toUpperCase()}.` : ''))
        .join('-'),
    )
    .join(' ');
}

export function formatBibAuthors(ref: Pick<CslReference, 'authors'>): string {
  const authors = ref.authors || [];
  if (authors.length === 0) return 'Anonim.';
  const formatted = authors.map((a) => {
    if (a.literal) return escapeHTML(a.literal);
    const ini = initials(a.given);
    const fam = escapeHTML(a.family || 'Anonim');
    return ini ? `${fam}, ${escapeHTML(ini)}` : fam;
  });
  let out: string;
  if (formatted.length === 1) out = formatted[0];
  else if (formatted.length === 2) out = `${formatted[0]}, dan ${formatted[1]}`;
  else out = `${formatted.slice(0, -1).join(', ')}, dan ${formatted[formatted.length - 1]}`;
  return /\.$/.test(out) ? out : `${out}.`;
}

export function cleanDoi(doi?: string): string {
  return (doi || '')
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');
}

function linkPart(ref: CslReference): string {
  const doi = cleanDoi(ref.doi);
  if (doi) {
    return ` <a href="https://doi.org/${escapeHTML(doi)}" target="_blank" rel="noopener noreferrer">https://doi.org/${escapeHTML(doi)}</a>`;
  }
  if (ref.url) {
    const accessed = ref.accessedDate ? ` Diakses pada ${escapeHTML(ref.accessedDate)}, dari` : '';
    return `${accessed} <a href="${escapeHTML(ref.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(ref.url)}</a>`;
  }
  return '';
}

function endDot(s: string): string {
  return /[.?!]$/.test(s.trim()) ? s : `${s}.`;
}

function publisherPart(ref: CslReference): string {
  if (ref.publisherPlace && ref.publisher) return ` ${escapeHTML(ref.publisherPlace)}: ${escapeHTML(ref.publisher)}.`;
  if (ref.publisher) return ` ${escapeHTML(ref.publisher)}.`;
  if (ref.publisherPlace) return ` ${escapeHTML(ref.publisherPlace)}.`;
  return '';
}

/** Indonesian APA (7th ed. adaptation) entry as safe HTML. */
export function formatDaftarPustakaHTML(ref: CslReference): string {
  const hasAuthors = (ref.authors || []).length > 0;
  const rawYear = (ref.year || '').trim();
  const hasYear = Boolean(rawYear && rawYear !== 't.t.');
  const authorStr = formatBibAuthors(ref);
  const year = escapeHTML(rawYear || 't.t.');
  const title = escapeHTML(ref.title || 'Tanpa Judul');
  const container = ref.containerTitle ? escapeHTML(ref.containerTitle) : '';
  const pages = ref.page ? escapeHTML(ref.page.replace(/-+/g, '–')) : '';
  const head = `${authorStr} (${year}).`;

  const st = ref.sourceType;
  if (st === 'scripture') {
    const authorPart = hasAuthors ? authorStr : '';
    const yearPart = hasYear ? `(${escapeHTML(rawYear)}).` : '';
    const prefix = [authorPart, yearPart].filter(Boolean).join(' ');
    if (container) {
      if (prefix) {
        return `${prefix} <em>${title}</em> (${container}).${publisherPart(ref)}${linkPart(ref)}`;
      }
      return `<em>${endDot(title)}</em> ${endDot(container)}${publisherPart(ref)}${linkPart(ref)}`;
    }
    return `${prefix ? `${prefix} ` : ''}<em>${endDot(title)}</em>${publisherPart(ref)}${linkPart(ref)}`;
  }

  if (st === 'regulation') {
    const docNum = container ? ` ${endDot(container)}` : '';
    return `${head} <em>${endDot(title)}</em>${docNum}${publisherPart(ref)}${linkPart(ref)}`;
  }

  const effectiveType: CslReference['type'] =
    st === 'journal'
      ? 'article-journal'
      : st === 'web'
        ? 'webpage'
        : st === 'book' && ref.type === 'article-journal'
          ? 'book'
          : ref.type;

  switch (effectiveType) {
    case 'article-journal': {
      if (!container) return `${head} <em>${endDot(title)}</em>${publisherPart(ref)}${linkPart(ref)}`;
      const vol = ref.volume
        ? ref.issue
          ? `, <em>${escapeHTML(ref.volume)}</em>(${escapeHTML(ref.issue)})`
          : `, <em>${escapeHTML(ref.volume)}</em>`
        : ref.issue
          ? `, (${escapeHTML(ref.issue)})`
          : '';
      const pg = pages ? `, ${pages}` : '';
      return `${head} ${endDot(title)} <em>${container}</em>${vol}${pg}.${linkPart(ref)}`;
    }
    case 'chapter':
    case 'paper-conference': {
      const pg = pages ? ` (hlm. ${pages})` : '';
      const inPart = container ? ` Dalam <em>${container}</em>${pg}.` : pg ? `${pg}.` : '';
      return `${head} ${endDot(title)}${inPart}${publisherPart(ref)}${linkPart(ref)}`;
    }
    case 'thesis': {
      const kind = container || 'Karya Tulis';
      return `${head} <em>${title}</em> [${kind}].${publisherPart(ref)}${linkPart(ref)}`;
    }
    case 'webpage': {
      const site = container ? ` ${endDot(container)}` : '';
      return `${head} <em>${endDot(title)}</em>${site}${linkPart(ref)}`;
    }
    case 'book':
    default: {
      const vol = ref.volume ? ` (Vol. ${escapeHTML(ref.volume)})` : '';
      return `${head} <em>${title}</em>${vol}.${publisherPart(ref)}${linkPart(ref)}`;
    }
  }
}

const ENTITY_MAP: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

export function formatDaftarPustakaPlainText(ref: CslReference): string {
  return formatDaftarPustakaHTML(ref)
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39);/g, (m) => ENTITY_MAP[m] || m)
    .replace(/\s+/g, ' ')
    .trim();
}

export function getSortKey(ref: CslReference): string {
  const authors = ref.authors || [];
  if (authors.length === 0) return (ref.title || ref.containerTitle || 'zzz').toLowerCase();
  return (authors[0].family || authors[0].literal || 'zzz').toLowerCase();
}

/** Alphabetical by first author, then year, then title (Indonesian collation). */
export function sortReferences(refs: CslReference[]): CslReference[] {
  return [...refs].sort(
    (a, b) =>
      getSortKey(a).localeCompare(getSortKey(b), 'id') ||
      (a.year || '').localeCompare(b.year || '') ||
      (a.title || '').localeCompare(b.title || '', 'id'),
  );
}

/** Builds the Daftar Pustaka list from cited ids only. */
export function compileBibliography(library: CslReference[], citedIds: Iterable<string>): CslReference[] {
  const set = new Set(citedIds);
  return sortReferences(library.filter((r) => set.has(r.id)));
}

/* ------------------------------------------------------------------ */
/* Deduplication                                                       */
/* ------------------------------------------------------------------ */

export function normalizeDoi(doi?: string): string {
  return cleanDoi(doi).toLowerCase();
}

export function normalizeTitleYearKey(ref: Pick<CslReference, 'title' | 'year'>): string {
  const t = (ref.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? `${t}::${(ref.year || '').trim()}` : '';
}

export interface MergeResult {
  merged: CslReference[];
  added: number;
  duplicates: number;
}

/** Adds `incoming` to the front of `existing`, skipping same-id / same-DOI / same title::year. */
export function mergeReferences(existing: CslReference[], incoming: CslReference[]): MergeResult {
  const ids = new Set(existing.map((r) => r.id));
  const dois = new Set(existing.map((r) => normalizeDoi(r.doi)).filter(Boolean));
  const keys = new Set(existing.map((r) => normalizeTitleYearKey(r)).filter(Boolean));
  const fresh: CslReference[] = [];
  let duplicates = 0;
  for (const item of incoming) {
    const d = normalizeDoi(item.doi);
    const k = normalizeTitleYearKey(item);
    if (ids.has(item.id) || (d && dois.has(d)) || (k && keys.has(k))) {
      duplicates++;
      continue;
    }
    ids.add(item.id);
    if (d) dois.add(d);
    if (k) keys.add(k);
    fresh.push(item);
  }
  return { merged: [...fresh, ...existing], added: fresh.length, duplicates };
}

/* ------------------------------------------------------------------ */
/* Name parsing                                                        */
/* ------------------------------------------------------------------ */

export function parsePersonName(rawName: string): CslAuthor | null {
  const cleaned = rawName.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  if (cleaned.includes(',')) {
    const parts = cleaned.split(',');
    return { family: parts[0].trim() || 'Anonim', given: parts.slice(1).join(' ').trim() };
  }
  const tokens = cleaned.split(' ');
  if (tokens.length === 1) return { family: tokens[0], given: '' };
  return { family: tokens[tokens.length - 1], given: tokens.slice(0, -1).join(' ') };
}

/** "Family, Given" per line, or "{Institution}" / "=Institution" for literal authors. */
export function parseAuthorLines(text: string): CslAuthor[] {
  return text
    .split(/\n|;/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      if (/^\{.+\}$/.test(l) || l.startsWith('=')) {
        const lit = l.replace(/^=/, '').replace(/[{}]/g, '').trim();
        return { family: lit, literal: lit };
      }
      return parsePersonName(l) || ANON;
    });
}

export function authorsToLines(authors: CslAuthor[]): string {
  return authors
    .map((a) => (a.literal ? `{${a.literal}}` : a.given ? `${a.family}, ${a.given}` : a.family))
    .join('\n');
}

/* ------------------------------------------------------------------ */
/* BibTeX parser (ported verbatim in behaviour, typed)                 */
/* ------------------------------------------------------------------ */

function bibType(raw: string, fields: Record<string, string>): CslType {
  switch (raw) {
    case 'article':
      return 'article-journal';
    case 'book':
    case 'booklet':
    case 'manual':
    case 'techreport':
      return 'book';
    case 'inbook':
    case 'incollection':
      return 'chapter';
    case 'inproceedings':
    case 'conference':
    case 'proceedings':
      return 'paper-conference';
    case 'phdthesis':
    case 'mastersthesis':
    case 'thesis':
      return 'thesis';
    case 'online':
    case 'electronic':
    case 'webpage':
      return 'webpage';
    default:
      return fields.journal ? 'article-journal' : fields.url ? 'webpage' : 'book';
  }
}

export function parseBibTeXContent(text: string): CslReference[] {
  const entries: CslReference[] = [];
  let i = 0;
  const len = text.length;

  while (i < len) {
    const atIdx = text.indexOf('@', i);
    if (atIdx === -1) break;

    let cursor = atIdx + 1;
    while (cursor < len && /[a-zA-Z]/.test(text[cursor])) cursor++;
    const rawType = text.slice(atIdx + 1, cursor).toLowerCase();

    while (cursor < len && /\s/.test(text[cursor])) cursor++;
    const openChar = text[cursor];
    if (openChar !== '{' && openChar !== '(') {
      i = cursor + 1;
      continue;
    }
    const closeChar = openChar === '{' ? '}' : ')';
    if (rawType === 'comment' || rawType === 'preamble' || rawType === 'string') {
      i = cursor + 1;
      continue;
    }

    let depth = 1;
    const bodyStart = cursor + 1;
    let pos = bodyStart;
    while (pos < len && depth > 0) {
      if (text[pos] === openChar) depth++;
      else if (text[pos] === closeChar) depth--;
      pos++;
    }
    const entryBody = text.slice(bodyStart, pos - 1);
    i = pos;

    const firstComma = entryBody.indexOf(',');
    if (firstComma === -1) continue;
    const citeKey = entryBody.slice(0, firstComma).trim();
    const fieldsStr = entryBody.slice(firstComma + 1);

    const fields: Record<string, string> = {};
    let fPos = 0;
    const fLen = fieldsStr.length;
    while (fPos < fLen) {
      while (fPos < fLen && /[\s,]/.test(fieldsStr[fPos])) fPos++;
      if (fPos >= fLen) break;
      const keyStart = fPos;
      while (fPos < fLen && /[a-zA-Z0-9_-]/.test(fieldsStr[fPos])) fPos++;
      const fieldName = fieldsStr.slice(keyStart, fPos).toLowerCase();
      while (fPos < fLen && /\s/.test(fieldsStr[fPos])) fPos++;
      if (fieldsStr[fPos] !== '=') {
        fPos++;
        continue;
      }
      fPos++;
      while (fPos < fLen && /\s/.test(fieldsStr[fPos])) fPos++;

      let val = '';
      if (fieldsStr[fPos] === '{') {
        let bDepth = 1;
        fPos++;
        const vStart = fPos;
        while (fPos < fLen && bDepth > 0) {
          if (fieldsStr[fPos] === '{') bDepth++;
          else if (fieldsStr[fPos] === '}') bDepth--;
          fPos++;
        }
        val = fieldsStr.slice(vStart, fPos - 1);
      } else if (fieldsStr[fPos] === '"') {
        fPos++;
        const vStart = fPos;
        while (fPos < fLen) {
          if (fieldsStr[fPos] === '"' && fieldsStr[fPos - 1] !== '\\') break;
          fPos++;
        }
        val = fieldsStr.slice(vStart, fPos);
        fPos++;
      } else {
        const vStart = fPos;
        while (fPos < fLen && fieldsStr[fPos] !== ',') fPos++;
        val = fieldsStr.slice(vStart, fPos);
      }
      if (fieldName) fields[fieldName] = val.replace(/\s+/g, ' ').trim();
    }

    const rawAuthorField = fields.author || fields.editor || '';
    const authors: CslAuthor[] = [];
    if (rawAuthorField) {
      if (/^\{.+\}$/.test(rawAuthorField.trim()) && !/\}\s+and\s+\{/i.test(rawAuthorField)) {
        const lit = rawAuthorField.replace(/[{}]/g, '').trim();
        authors.push({ family: lit, literal: lit });
      } else {
        rawAuthorField.split(/\s+and\s+/i).forEach((chunk) => {
          const trimmed = chunk.trim();
          if (/^\{.+\}$/.test(trimmed)) {
            const lit = trimmed.replace(/[{}]/g, '').trim();
            authors.push({ family: lit, literal: lit });
          } else {
            const parsed = parsePersonName(trimmed);
            if (parsed) authors.push(parsed);
          }
        });
      }
    }

    const cb = (s?: string) => (s || '').replace(/[{}]/g, '').trim();
    const yearMatch = cb(fields.year || fields.date).match(/\d{4}/);
    const title = cb(fields.title);
    if (!title && authors.length === 0) continue;
    const type = bibType(rawType, fields);

    entries.push({
      id: `bib_${(citeKey || 'x').replace(/[^\w-]/g, '')}_${Math.random().toString(36).slice(2, 6)}`,
      type,
      authors: authors.length ? authors : [ANON],
      year: yearMatch ? yearMatch[0] : 't.t.',
      title: title || 'Tanpa Judul',
      containerTitle:
        cb(fields.journal || fields.journaltitle || fields.booktitle) ||
        (type === 'thesis' ? (rawType === 'phdthesis' ? 'Disertasi' : rawType === 'mastersthesis' ? 'Tesis' : '') : '') ||
        undefined,
      volume: cb(fields.volume) || undefined,
      issue: cb(fields.number || fields.issue) || undefined,
      page: cb(fields.pages).replace(/--+/g, '-') || undefined,
      publisher: cb(fields.publisher || fields.school || fields.institution || fields.organization) || undefined,
      publisherPlace: cb(fields.address || fields.location) || undefined,
      doi: normalizeDoi(cb(fields.doi)) || undefined,
      url: cb(fields.url) || undefined,
      accessedDate: cb(fields.urldate) || undefined,
    });
  }
  return entries;
}

/* ------------------------------------------------------------------ */
/* RIS parser                                                          */
/* ------------------------------------------------------------------ */

function risType(ty: string): CslType {
  switch ((ty || '').toUpperCase()) {
    case 'BOOK':
    case 'EBOOK':
    case 'RPRT':
    case 'GOVDOC':
    case 'STAND':
      return 'book';
    case 'CHAP':
    case 'ECHAP':
      return 'chapter';
    case 'CONF':
    case 'CPAPER':
      return 'paper-conference';
    case 'THES':
      return 'thesis';
    case 'ELEC':
    case 'WEB':
    case 'BLOG':
      return 'webpage';
    default:
      return 'article-journal';
  }
}

type RisRecord = Record<string, string>;

export function parseRISContent(text: string): CslReference[] {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const entries: CslReference[] = [];
  let current: { tags: RisRecord; authors: string[] } | null = null;
  let lastTag: string | null = null;

  const finalize = (rec: { tags: RisRecord; authors: string[] } | null) => {
    if (!rec) return;
    const t = rec.tags;
    const yearMatch = (t.PY || t.Y1 || t.DA || '').match(/\d{4}/);
    const sp = (t.SP || '').trim();
    const ep = (t.EP || '').trim();
    const page = sp && ep ? `${sp}-${ep}` : sp || ep || '';
    const authors = rec.authors.map((n) => parsePersonName(n)).filter((a): a is CslAuthor => !!a);
    const title = (t.TI || t.T1 || t.CT || '').trim();
    if (!title && authors.length === 0) return;
    entries.push({
      id: uid('ris'),
      type: risType(t.TY),
      authors: authors.length ? authors : [ANON],
      year: yearMatch ? yearMatch[0] : 't.t.',
      title: title || 'Tanpa Judul',
      containerTitle: (t.JO || t.JF || t.T2 || t.BT || '').trim() || undefined,
      volume: (t.VL || '').trim() || undefined,
      issue: (t.IS || '').trim() || undefined,
      page: page || undefined,
      publisher: (t.PB || '').trim() || undefined,
      publisherPlace: (t.CY || t.PP || '').trim() || undefined,
      doi: normalizeDoi(t.DO || '') || undefined,
      url: (t.UR || '').trim() || undefined,
      accessedDate: (t.Y2 || '').trim() || undefined,
    });
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const tagMatch = line.match(/^([A-Z][A-Z0-9])\s{1,2}-\s?(.*)$/);
    if (tagMatch) {
      const tag = tagMatch[1];
      const val = tagMatch[2].trim();
      lastTag = tag;
      if (tag === 'TY') {
        if (current) finalize(current);
        current = { tags: { TY: val } as RisRecord, authors: [] };
      } else if (tag === 'ER') {
        finalize(current);
        current = null;
        lastTag = null;
      } else {
        if (!current) current = { tags: { TY: 'JOUR' } as RisRecord, authors: [] };
        if (tag === 'AU' || tag === 'A1' || tag === 'A2') {
          if (val) current.authors.push(val);
        } else if (!current.tags[tag]) {
          (current.tags as Record<string, string>)[tag] = val;
        }
      }
    } else if (current && lastTag && line.trim()) {
      const cont = line.trim();
      if (lastTag === 'AU' || lastTag === 'A1' || lastTag === 'A2') {
        if (current.authors.length > 0) current.authors[current.authors.length - 1] += ` ${cont}`;
      } else if (current.tags[lastTag]) {
        (current.tags as Record<string, string>)[lastTag] += ` ${cont}`;
      }
    }
  }
  if (current) finalize(current);
  return entries;
}

/** Auto-detects .bib / .ris content (port of `handleRisBibFiles` detection). */
export function parseReferenceFile(fileName: string, content: string): { refs: CslReference[]; format: string } {
  const ext = (fileName.split('.').pop() || '').toLowerCase();
  if (ext === 'bib' || (!ext && content.trim().startsWith('@'))) return { refs: parseBibTeXContent(content), format: '.bib' };
  if (ext === 'ris' || /^TY\s+-/m.test(content)) return { refs: parseRISContent(content), format: '.ris' };
  return { refs: [...parseRISContent(content), ...parseBibTeXContent(content)], format: `.${ext || 'pustaka'}` };
}

/* ------------------------------------------------------------------ */
/* Crossref DOI lookup                                                 */
/* ------------------------------------------------------------------ */

function crossrefType(t?: string): CslType {
  switch (t) {
    case 'book':
    case 'monograph':
    case 'edited-book':
    case 'reference-book':
    case 'report':
      return 'book';
    case 'book-chapter':
    case 'book-section':
    case 'book-part':
      return 'chapter';
    case 'proceedings-article':
      return 'paper-conference';
    case 'dissertation':
      return 'thesis';
    case 'posted-content':
      return 'webpage';
    default:
      return 'article-journal';
  }
}

interface CrossrefMessage {
  type?: string;
  title?: string[] | string;
  author?: { family?: string; given?: string; name?: string }[];
  issued?: { 'date-parts'?: number[][] };
  published?: { 'date-parts'?: number[][] };
  'container-title'?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  publisher?: string;
  'publisher-location'?: string;
  URL?: string;
}

export async function fetchCrossrefByDoi(rawDoi: string, signal?: AbortSignal): Promise<CslReference> {
  const doi = normalizeDoi(rawDoi);
  if (!doi) throw new Error('DOI kosong.');
  let res: Response;
  try {
    res = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, { signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new Error('Tidak dapat terhubung ke layanan Crossref. Periksa koneksi internet Anda lalu coba lagi.');
  }
  if (!res.ok) throw new Error(res.status === 404 ? 'DOI tidak ditemukan di Crossref.' : `HTTP ${res.status}`);
  const payload = (await res.json()) as { message: CrossrefMessage };
  const msg = payload.message;
  const authors: CslAuthor[] = (msg.author || []).map((a) =>
    a.name && !a.family ? { family: a.name, literal: a.name } : { family: a.family || 'Anonim', given: a.given || '' },
  );
  const parts = msg.issued?.['date-parts']?.[0] || msg.published?.['date-parts']?.[0];
  const title = Array.isArray(msg.title) ? msg.title[0] : msg.title;
  const type = crossrefType(msg.type);
  return {
    id: uid('doi'),
    type,
    sourceType: inferSourceType({ type }),
    authors: authors.length ? authors : [ANON],
    year: parts && parts[0] ? String(parts[0]) : 't.t.',
    title: (title || 'Tanpa Judul').replace(/<[^>]+>/g, ''),
    containerTitle: (Array.isArray(msg['container-title']) ? msg['container-title'][0] : '') || undefined,
    volume: msg.volume || undefined,
    issue: msg.issue || undefined,
    page: msg.page || undefined,
    publisher: type === 'article-journal' ? undefined : msg.publisher || undefined,
    publisherPlace: type === 'article-journal' ? undefined : msg['publisher-location'] || undefined,
    doi,
    url: msg.URL || undefined,
  };
}

/* ------------------------------------------------------------------ */
/* Zotero Web API v3                                                   */
/* ------------------------------------------------------------------ */

interface ZoteroCreator {
  creatorType: string;
  firstName?: string;
  lastName?: string;
  name?: string;
}
interface ZoteroData {
  key: string;
  itemType: string;
  title?: string;
  creators?: ZoteroCreator[];
  date?: string;
  publicationTitle?: string;
  bookTitle?: string;
  proceedingsTitle?: string;
  websiteTitle?: string;
  university?: string;
  thesisType?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  place?: string;
  institution?: string;
  DOI?: string;
  url?: string;
  accessDate?: string;
}

function zoteroType(t: string): CslType {
  switch (t) {
    case 'journalArticle':
    case 'magazineArticle':
    case 'newspaperArticle':
      return 'article-journal';
    case 'bookSection':
    case 'encyclopediaArticle':
    case 'dictionaryEntry':
      return 'chapter';
    case 'conferencePaper':
      return 'paper-conference';
    case 'thesis':
      return 'thesis';
    case 'webpage':
    case 'blogPost':
    case 'forumPost':
      return 'webpage';
    default:
      return 'book';
  }
}

export function mapZoteroItem(d: ZoteroData): CslReference {
  const creators = (d.creators || []).filter((c) => c.creatorType === 'author' || c.creatorType === 'editor');
  const authors: CslAuthor[] = creators.map((c) =>
    c.name ? { family: c.name, literal: c.name } : { family: c.lastName || 'Anonim', given: c.firstName || '' },
  );
  const yearMatch = (d.date || '').match(/\d{4}/);
  const type = zoteroType(d.itemType);
  return {
    id: `zot_${d.key}`,
    type,
    authors: authors.length ? authors : [ANON],
    year: yearMatch ? yearMatch[0] : 't.t.',
    title: d.title || 'Tanpa Judul',
    containerTitle:
      d.publicationTitle || d.bookTitle || d.proceedingsTitle || d.websiteTitle || (type === 'thesis' ? d.thesisType : '') || undefined,
    volume: d.volume || undefined,
    issue: d.issue || undefined,
    page: d.pages || undefined,
    publisher: d.publisher || d.university || d.institution || undefined,
    publisherPlace: d.place || undefined,
    doi: normalizeDoi(d.DOI) || undefined,
    url: d.url || undefined,
    accessedDate: d.accessDate ? d.accessDate.slice(0, 10) : undefined,
  };
}

/**
 * Fetches every non-attachment, non-note item from a Zotero library.
 * GET https://api.zotero.org/{groups|users}/{id}/items?format=json
 */
export async function fetchZoteroLibrary(
  cfg: { libraryType: 'group' | 'user'; libraryId: string; apiKey?: string },
  opts: { maxItems?: number; signal?: AbortSignal } = {},
): Promise<CslReference[]> {
  const id = cfg.libraryId.trim();
  if (!id) throw new Error('Masukkan Zotero Group ID atau User ID terlebih dahulu.');
  const headers: Record<string, string> = { 'Zotero-API-Version': '3' };
  if (cfg.apiKey?.trim()) headers['Zotero-API-Key'] = cfg.apiKey.trim();
  const base = `https://api.zotero.org/${cfg.libraryType === 'group' ? 'groups' : 'users'}/${encodeURIComponent(id)}/items`;
  const max = opts.maxItems ?? 500;
  const out: CslReference[] = [];
  let start = 0;
  const limit = 100;
  for (;;) {
    const res = await fetch(`${base}?format=json&limit=${limit}&start=${start}`, { headers, signal: opts.signal });
    if (!res.ok) {
      throw new Error(
        res.status === 403
          ? 'HTTP 403 — koleksi privat. Isi API Key Zotero.'
          : `HTTP ${res.status} — Pastikan ID benar atau koleksi bersifat publik.`,
      );
    }
    const items = (await res.json()) as { data: ZoteroData }[];
    items
      .map((it) => it.data)
      .filter((d) => d && d.itemType !== 'attachment' && d.itemType !== 'note' && d.itemType !== 'annotation')
      .forEach((d) => out.push(mapZoteroItem(d)));
    const total = Number(res.headers.get('Total-Results') || items.length);
    start += limit;
    if (items.length < limit || start >= total || start >= max) break;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Sample library (Indonesian KTI context)                             */
/* ------------------------------------------------------------------ */

export const SAMPLE_REFERENCES: CslReference[] = [
  {
    id: 'ref_frederick2007',
    type: 'article-journal',
    authors: [{ family: 'Frederick', given: 'J. M.' }],
    year: '2007',
    title: 'Synthesis and colloidal stability of Fe3O4 ferrofluids using plant-derived bio-surfactants',
    containerTitle: 'Journal of Magnetism and Magnetic Materials',
    volume: '310',
    issue: '2',
    page: '2814-2816',
    doi: '10.1016/j.jmmm.2006.10.112',
  },
  {
    id: 'ref_carvalho2022',
    type: 'article-journal',
    authors: [
      { family: 'Carvalho', given: 'A.' },
      { family: 'Mendes', given: 'R.' },
      { family: 'Silva', given: 'T.' },
    ],
    year: '2022',
    title: 'Green supply chain resilience and sustainable raw material sourcing in manufacturing',
    containerTitle: 'Journal of Cleaner Production',
    volume: '342',
    page: '130945',
    doi: '10.1016/j.jclepro.2022.130945',
  },
  {
    id: 'ref_rahmawati2023',
    type: 'article-journal',
    authors: [
      { family: 'Rahmawati', given: 'D.' },
      { family: 'Santoso', given: 'B.' },
    ],
    year: '2023',
    title: 'Pemanfaatan ekstrak daun ketapang sebagai agen penstabil alami nanopartikel oksida besi',
    containerTitle: 'Jurnal Kimia dan Pendidikan Kimia Indonesia',
    volume: '8',
    issue: '2',
    page: '112-120',
  },
  {
    id: 'ref_sugiyono2019',
    type: 'book',
    authors: [{ family: 'Sugiyono', given: '' }],
    year: '2019',
    title: 'Metode Penelitian Kuantitatif, Kualitatif, dan R&D',
    publisher: 'Alfabeta',
    publisherPlace: 'Bandung',
  },
  {
    id: 'ref_kemenag2019',
    type: 'book',
    sourceType: 'scripture',
    authors: [{ family: 'Kementerian Agama RI', literal: 'Kementerian Agama RI' }],
    year: '2019',
    title: "Al-Qur'an dan Terjemahannya",
    publisher: "Lajnah Pentashihan Mushaf Al-Qur'an",
    publisherPlace: 'Jakarta',
  },
];
