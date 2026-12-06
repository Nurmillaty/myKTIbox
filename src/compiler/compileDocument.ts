/**
 * Document compiler — turns a KtiProject into an ordered list of "units".
 * Every unit begins on a new A4 page (Cover, Kata Pengantar, Daftar Isi, Abstrak,
 * each BAB, Daftar Pustaka, each Lampiran). The paginator then flows each unit
 * into virtual A4 pages.
 *
 * `pageMap` carries the page labels measured in Pass 1; it is injected into
 * DAFTAR ISI in Pass 2. Without it, placeholder numbers are used.
 */
import type { KtiProject, PaginationZone, SectionNode } from '../types/kti';
import { compileBibliography, formatDaftarPustakaHTML } from '../utils/citationEngine';
import { citedRefIdsFromHtml, escapeHtml, hydrate, parseInert, sanitizeRoot, toTitleCase, unwrapMarks } from '../utils/html';
import { ID, isAutoSection, rootOf, sectionKind, visibleSections } from '../utils/tree';

export interface CompileUnit {
  key: string;
  zone: PaginationZone;
  html: string;
  /** Fixed single-page unit (cover) — not flowed. */
  fixed?: boolean;
}

export type PageMap = Record<string, string>;

export interface FloatEntry {
  num: string;
  caption: string;
  page: string;
}

export interface CompiledFrontData {
  toc?: PageMap | null;
  tables?: FloatEntry[];
  figures?: FloatEntry[];
}

export interface TocEntry {
  id: string;
  level: 1 | 2 | 3;
  prefix: string;
  title: string;
  zone: PaginationZone;
}

const PLACEHOLDER_FRONT = 'iii';
const PLACEHOLDER_BODY = '00';

const LEADING_HONORIFIC_RE = /^(?:(?:bapak\/ibu|bapak|bpk\.?|ibu|ustadzah|ustadz|ustdz\.?|ust\.?)\s+)+/i;

/** Strips any leading honorific so Lembar Pengesahan stays strictly formal (name + academic degree). */
export function formatFormalName(name?: string): string {
  return (name || '').trim().replace(LEADING_HONORIFIC_RE, '').trim();
}

/** Combines honorific + formal name cleanly without duplicating prefixes (used in Kata Pengantar). */
export function formatGreetingName(honorific?: string, name?: string): string {
  const formal = formatFormalName(name);
  if (!formal) return '…';
  const h = (honorific || '').trim();
  return h ? `${h} ${formal}` : formal;
}

export function formatNipLabel(nip?: string): string {
  const clean = (nip || '').trim();
  if (!clean) return '';
  return /^(NIP|NUPTK)\b/i.test(clean) ? clean : `NIP/NUPTK. ${clean}`;
}

/**
 * Scans visible sections for tables (`Tabel X.Y`) and figures (`Gambar N`) so Pass 1
 * and fallback exports know which auto-generated list pages to include.
 */
export function extractFloatPlaceholders(project: KtiProject): { tables: FloatEntry[]; figures: FloatEntry[] } {
  const tables: FloatEntry[] = [];
  const figures: FloatEntry[] = [];
  const seenTab = new Set<string>();
  const seenFig = new Set<string>();

  for (const s of visibleSections(project)) {
    const html = s.contentHtml || '';
    if (!html.includes('data-tab-num') && !html.includes('data-fig-num')) continue;
    const body = parseInert(html);
    body.querySelectorAll<HTMLElement>('table[data-tab-num]').forEach((t) => {
      const num = t.getAttribute('data-tab-num') || '';
      if (!num || seenTab.has(num)) return;
      seenTab.add(num);
      const cap = (t as HTMLTableElement).caption;
      const capText = (cap?.textContent || '').replace(/^\s*Tabel\s+\S+\s*/, '').trim();
      tables.push({ num, caption: capText, page: PLACEHOLDER_BODY });
    });
    body.querySelectorAll<HTMLElement>('figure[data-fig-num]').forEach((f) => {
      const num = f.getAttribute('data-fig-num') || '';
      if (!num || seenFig.has(num)) return;
      seenFig.add(num);
      const capText = (f.querySelector('figcaption')?.textContent || '').replace(/^\s*Gambar\s+\S+\s*/, '').trim();
      figures.push({ num, caption: capText, page: PLACEHOLDER_BODY });
    });
  }

  return { tables, figures };
}

function coverLogoHtml(): string {
  return `<img class="cover-emblem" src="/logo-madrasah.png" alt="Logo MA Alif Laam Miim Surabaya" />`;
}

export function buildTocEntries(
  project: KtiProject,
  opts?: { hasTables?: boolean; hasFigures?: boolean },
): TocEntry[] {
  const detected = opts?.hasTables === undefined || opts?.hasFigures === undefined ? extractFloatPlaceholders(project) : null;
  const hasTables = opts?.hasTables ?? (detected ? detected.tables.length > 0 : false);
  const hasFigures = opts?.hasFigures ?? (detected ? detected.figures.length > 0 : false);

  const out: TocEntry[] = [];
  if (project.metadata.includeApprovalPage) {
    out.push({
      id: ID.lembarPengesahan,
      level: 1,
      prefix: '',
      title: 'LEMBAR PENGESAHAN',
      zone: 'FRONT_ROMAN',
    });
  }

  for (const s of visibleSections(project)) {
    if (!s.indexedInToc || s.level > 3) continue;
    out.push({ id: s.id, level: s.level as 1 | 2 | 3, prefix: s.prefix, title: s.title, zone: s.zone });
    if (s.id === ID.daftarIsi) {
      if (hasTables) {
        out.push({ id: ID.daftarTabel, level: 1, prefix: '', title: 'DAFTAR TABEL', zone: 'FRONT_ROMAN' });
      }
      if (hasFigures) {
        out.push({ id: ID.daftarGambar, level: 1, prefix: '', title: 'DAFTAR GAMBAR', zone: 'FRONT_ROMAN' });
      }
    }
  }
  return out;
}

function coverHtml(project: KtiProject): string {
  const m = project.metadata;
  const header = m.docKind === 'PROPOSAL' ? 'PROPOSAL' : 'LAPORAN HASIL';
  const authors = m.authors.length
    ? m.authors.map((a) => `<div class="cover-author">${escapeHtml(a.name || 'Nama Siswa')} (${escapeHtml(a.nisn || 'NISN')})</div>`).join('')
    : '<div class="cover-author">Nama Siswa (NISN)</div>';
  return `<div class="cover-page">
  <div class="cover-top">
    <div class="cover-kind">${header}</div>
    <div class="cover-title">${escapeHtml((m.title || 'JUDUL KARYA TULIS ILMIAH').toUpperCase())}</div>
    <div class="cover-genre">KARYA TULIS ILMIAH</div>
  </div>
  <div class="cover-emblem-wrap">${coverLogoHtml()}</div>
  <div class="cover-by"><div class="cover-oleh">Oleh:</div>${authors}</div>
  <div class="cover-bottom">
    <div class="cover-inst">${escapeHtml((m.institution || 'MADRASAH ALIYAH ALIF LAAM MIIM SURABAYA').toUpperCase())}</div>
    <div class="cover-year">${escapeHtml(m.year)}</div>
  </div>
</div>`;
}

function chapterHeading(s: SectionNode): string {
  const kind = sectionKind(s);
  if (kind === 'chapter' || kind === 'lampiran') {
    const title = kind === 'chapter' ? escapeHtml(s.title.toUpperCase()) : escapeHtml(s.title);
    return `<h1 class="chapter-title" data-toc-id="${s.id}"><span class="ch-prefix">${escapeHtml(s.prefix)}</span><br/>${title}</h1>`;
  }
  return `<h1 class="chapter-title" data-toc-id="${s.id}">${escapeHtml(s.title.toUpperCase())}</h1>`;
}

function subHeading(s: SectionNode): string {
  const tag = s.level === 2 ? 'h2' : s.level === 3 ? 'h3' : 'h4';
  const marker = s.indexedInToc ? ` data-toc-id="${s.id}"` : ` data-sec-id="${s.id}"`;
  const prefix = s.prefix ? `<span class="hp">${escapeHtml(s.prefix)}</span>` : '';
  return `<${tag} class="sub-heading lvl-${s.level}"${marker}>${prefix}<span class="ht">${escapeHtml(toTitleCase(s.title))}</span></${tag}>`;
}

function kataPengantarHtml(project: KtiProject): string {
  const m = project.metadata;
  const inst = toTitleCase((m.institution || 'Madrasah Aliyah Alif Laam Miim Surabaya').toLowerCase());
  const thanks = [
    `${escapeHtml(formatGreetingName(m.principalHonorific, m.principalName))}, selaku Kepala ${escapeHtml(inst)} yang telah memberikan izin dan dukungan selama penelitian berlangsung.`,
    `${escapeHtml(formatGreetingName(m.advisor1Honorific, m.advisor1Name))}, selaku Pembimbing I yang telah memberikan arahan, bimbingan, dan masukan dengan penuh kesabaran.`,
    `${escapeHtml(formatGreetingName(m.advisor2Honorific, m.advisor2Name))}, selaku Pembimbing II yang telah meluangkan waktu untuk mengoreksi dan menyempurnakan karya tulis ini.`,
    ...m.customAcknowledgments.filter((t) => t.trim()).map((t) => `${escapeHtml(t.trim().replace(/[.;]$/, ''))}.`),
  ];
  const authors = m.authors.length ? m.authors : [{ id: 'x', name: 'Nama Siswa', nisn: '' }];
  return `<p>Puji syukur penulis panjatkan ke hadirat Allah SWT atas limpahan rahmat, taufik, dan hidayah-Nya sehingga penulis dapat menyelesaikan karya tulis ilmiah yang berjudul “${escapeHtml(m.title || '…')}”. Shalawat serta salam semoga senantiasa tercurahkan kepada junjungan kita Nabi Muhammad SAW. Karya tulis ilmiah ini disusun untuk mengikuti ${escapeHtml(m.competitionOrContext || '…')}.</p>
<p>Penyusunan karya tulis ilmiah ini tidak lepas dari bantuan berbagai pihak. Oleh karena itu, penulis menyampaikan terima kasih kepada:</p>
<ol class="kp-list">${thanks.map((t) => `<li>${t}</li>`).join('')}</ol>
<p>Penulis menyadari bahwa karya tulis ilmiah ini masih jauh dari sempurna. Oleh karena itu, kritik dan saran yang membangun sangat penulis harapkan. Semoga karya tulis ilmiah ini bermanfaat bagi pembaca dan perkembangan ilmu pengetahuan.</p>
<div class="signature no-split">
  <p class="sig-place">${escapeHtml(m.city || 'Surabaya')}, ${escapeHtml(m.dateString || '')}</p>
  <p class="sig-role">Penulis,</p>
  <div class="sig-grid">${authors
    .map(
      (a) =>
        `<div class="sig-cell"><div class="sig-space"></div><div class="sig-name">${escapeHtml(a.name || 'Nama Siswa')}</div>${a.nisn ? `<div class="sig-nisn">NISN ${escapeHtml(a.nisn)}</div>` : ''}</div>`,
    )
    .join('')}</div>
</div>`;
}

function lembarPengesahanHtml(project: KtiProject): string {
  const m = project.metadata;
  const inst = toTitleCase((m.institution || 'Madrasah Aliyah Alif Laam Miim Surabaya').toLowerCase());
  const titleUpper = (m.title || 'JUDUL KARYA TULIS ILMIAH').toUpperCase();
  const authors = m.authors.length ? m.authors : [{ id: 'x', name: 'Nama Siswa', nisn: 'NISN' }];
  const adv1Nip = formatNipLabel(m.advisor1Nip);
  const adv2Nip = formatNipLabel(m.advisor2Nip);
  const principalNip = formatNipLabel(m.principalNip);
  const authorsHtml = authors
    .map(
      (a) =>
        `<div class="approval-author">${escapeHtml(a.name || 'Nama Siswa')} (NISN ${escapeHtml(a.nisn || '…')})</div>`,
    )
    .join('');

  return `<h1 class="chapter-title" data-toc-id="${ID.lembarPengesahan}">LEMBAR PENGESAHAN</h1>
<p class="approval-intro">Karya tulis ilmiah berjudul “<strong>${escapeHtml(titleUpper)}</strong>” yang disusun oleh:</p>
<div class="approval-authors">${authorsHtml}</div>
<p class="approval-closing">telah diperiksa, disetujui, dan disahkan sebagai karya tulis ilmiah pada ${escapeHtml(inst)}.</p>
<p class="approval-date">${escapeHtml(m.city || 'Surabaya')}, ${escapeHtml(m.dateString || '')}</p>
<table class="approval-sig-table no-split">
  <tbody>
    <tr>
      <td>
        <div class="approval-role">Pembimbing I,</div>
        <div class="sig-space"></div>
        <div class="sig-name">${escapeHtml(formatFormalName(m.advisor1Name) || '…')}</div>
        ${adv1Nip ? `<div class="approval-nip">${escapeHtml(adv1Nip)}</div>` : ''}
      </td>
      <td>
        <div class="approval-role">Pembimbing II,</div>
        <div class="sig-space"></div>
        <div class="sig-name">${escapeHtml(formatFormalName(m.advisor2Name) || '…')}</div>
        ${adv2Nip ? `<div class="approval-nip">${escapeHtml(adv2Nip)}</div>` : ''}
      </td>
    </tr>
  </tbody>
</table>
<div class="approval-principal no-split">
  <div class="approval-role">Mengetahui,</div>
  <div class="approval-role">Kepala ${escapeHtml(inst)},</div>
  <div class="sig-space"></div>
  <div class="sig-name">${escapeHtml(formatFormalName(m.principalName) || '…')}</div>
  ${principalNip ? `<div class="approval-nip">${escapeHtml(principalNip)}</div>` : ''}
</div>`;
}

function tocHtml(project: KtiProject, pageMap: PageMap | null, hasTables: boolean, hasFigures: boolean): string {
  return buildTocEntries(project, { hasTables, hasFigures })
    .map((e) => {
      const page = pageMap?.[e.id] ?? (e.zone === 'FRONT_ROMAN' ? PLACEHOLDER_FRONT : PLACEHOLDER_BODY);
      const isTitled = e.level === 1 && e.prefix; // BAB I PENDAHULUAN / LAMPIRAN I …
      const title = e.level === 1 ? (/^LAMPIRAN/.test(e.prefix) ? e.title : e.title.toUpperCase()) : toTitleCase(e.title);
      const prefix = isTitled || e.level > 1 ? `<span class="toc-prefix">${escapeHtml(e.prefix)}</span>` : '';
      return `<div class="toc-row toc-l${e.level}" data-toc-ref="${e.id}"><span class="toc-label">${prefix}<span class="toc-title">${escapeHtml(title)}</span></span><span class="toc-leader"></span><span class="toc-page">${escapeHtml(page)}</span></div>`;
    })
    .join('');
}

function floatListHtml(kind: 'Tabel' | 'Gambar', entries: FloatEntry[]): string {
  return entries
    .map((e) => {
      const prefix = `${kind} ${e.num}`;
      return `<div class="toc-row toc-l1"><span class="toc-label"><span class="toc-prefix">${escapeHtml(prefix)}</span><span class="toc-title">${escapeHtml(e.caption || prefix)}</span></span><span class="toc-leader"></span><span class="toc-page">${escapeHtml(e.page || PLACEHOLDER_BODY)}</span></div>`;
    })
    .join('');
}

function abstrakHtml(s: SectionNode): string {
  const body = parseInert(s.contentHtml || '');
  sanitizeRoot(body);
  const text = body.querySelector('.abstrak-text');
  const kw = body.querySelector('.kata-kunci');
  const textHtml = text ? text.innerHTML : body.innerHTML;
  const kwText = kw ? (kw.textContent || '').replace(/^\s*Kata Kunci\s*:\s*/i, '') : '';
  return `<p class="abstrak-text">${textHtml || '<span class="placeholder">Abstrak belum diisi.</span>'}</p><p class="kata-kunci"><strong>Kata Kunci:</strong> ${escapeHtml(kwText)}</p>`;
}

/** Renders a section body for print: sanitize, hydrate KaTeX/images, drop review marks. */
function bodyHtml(project: KtiProject, html: string): string {
  if (!html.trim()) return '';
  const body = parseInert(html);
  sanitizeRoot(body);
  unwrapMarks(body);
  body.querySelectorAll('[contenteditable]').forEach((e) => e.removeAttribute('contenteditable'));
  hydrate(body, { attachments: project.attachments, editable: false });
  return body.innerHTML;
}

export function collectCitedIds(project: KtiProject): Set<string> {
  const ids = new Set<string>();
  for (const s of visibleSections(project)) citedRefIdsFromHtml(s.contentHtml).forEach((id) => ids.add(id));
  return ids;
}

function daftarPustakaHtml(project: KtiProject): string {
  const refs = compileBibliography(project.references, collectCitedIds(project));
  if (!refs.length) return '<p class="dp-empty">Belum ada sumber yang dikutip di dalam naskah.</p>';
  return refs.map((r) => `<p class="dp-entry" data-ref="${escapeHtml(r.id)}">${formatDaftarPustakaHTML(r)}</p>`).join('');
}

function isCompiledFrontData(v: PageMap | CompiledFrontData | null): v is CompiledFrontData {
  return Boolean(v && ('toc' in v || 'tables' in v || 'figures' in v));
}

export function compileDocument(project: KtiProject, pageMapOrData: PageMap | CompiledFrontData | null): CompileUnit[] {
  const sections = visibleSections(project);
  const units: CompileUnit[] = [];
  const get = (id: string) => sections.find((s) => s.id === id);

  const frontData = isCompiledFrontData(pageMapOrData) ? pageMapOrData : null;
  const pageMap: PageMap | null = frontData ? (frontData.toc ?? null) : (pageMapOrData as PageMap | null);
  const fallbackFloats = !frontData?.tables || !frontData?.figures ? extractFloatPlaceholders(project) : null;
  const tables = frontData?.tables ?? fallbackFloats!.tables;
  const figures = frontData?.figures ?? fallbackFloats!.figures;

  units.push({ key: ID.cover, zone: 'COVER', html: coverHtml(project), fixed: true });

  if (project.metadata.includeApprovalPage) {
    units.push({ key: ID.lembarPengesahan, zone: 'FRONT_ROMAN', html: lembarPengesahanHtml(project) });
  }

  const kp = get(ID.kataPengantar);
  if (kp) units.push({ key: kp.id, zone: 'FRONT_ROMAN', html: chapterHeading(kp) + kataPengantarHtml(project) });

  const di = get(ID.daftarIsi);
  if (di) {
    units.push({
      key: di.id,
      zone: 'FRONT_ROMAN',
      html: chapterHeading(di) + `<div class="toc">${tocHtml(project, pageMap, tables.length > 0, figures.length > 0)}</div>`,
    });
  }

  if (tables.length > 0) {
    units.push({
      key: ID.daftarTabel,
      zone: 'FRONT_ROMAN',
      html: `<h1 class="chapter-title" data-toc-id="${ID.daftarTabel}">DAFTAR TABEL</h1><div class="toc">${floatListHtml('Tabel', tables)}</div>`,
    });
  }

  if (figures.length > 0) {
    units.push({
      key: ID.daftarGambar,
      zone: 'FRONT_ROMAN',
      html: `<h1 class="chapter-title" data-toc-id="${ID.daftarGambar}">DAFTAR GAMBAR</h1><div class="toc">${floatListHtml('Gambar', figures)}</div>`,
    });
  }

  const ab = get(ID.abstrak);
  if (ab) units.push({ key: ab.id, zone: 'FRONT_ROMAN', html: chapterHeading(ab) + abstrakHtml(ab) });

  // BAB I … V (+ all descendants), then Daftar Pustaka, then Lampiran.
  for (const s of sections) {
    const kind = sectionKind(s);
    if (kind === 'chapter' || kind === 'lampiran') {
      const parts = [chapterHeading(s), bodyHtml(project, s.contentHtml)];
      for (const d of sections) {
        if (d.id !== s.id && sectionKind(d) === 'sub' && rootOf(sections, d).id === s.id) {
          parts.push(subHeading(d), bodyHtml(project, d.contentHtml));
        }
      }
      units.push({ key: s.id, zone: 'BODY_ARABIC', html: parts.join('') });
    } else if (kind === 'daftar-pustaka') {
      units.push({ key: s.id, zone: 'BODY_ARABIC', html: chapterHeading(s) + `<div class="dp-list">${daftarPustakaHtml(project)}</div>` });
    }
  }
  return units;
}

/** Short preview HTML of an auto-generated section for the editor side (non-paginated). */
export function autoSectionPreviewHtml(project: KtiProject, s: SectionNode, pageMap: PageMap | null): string {
  if (!isAutoSection(s) && sectionKind(s) !== 'abstrak') return '';
  const unit = compileDocument(project, pageMap).find((u) => u.key === s.id);
  return unit?.html || '';
}
