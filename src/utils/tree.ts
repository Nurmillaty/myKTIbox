/**
 * Locked KTI document tree helpers.
 *
 * `project.sections` is always kept in document (pre-order) order:
 *   cover · kata-pengantar · daftar-isi · abstrak · bab-1 (+subtree) … bab-5 (+subtree)
 *   · daftar-pustaka · lampiran-1 … lampiran-5
 */
import type { KtiProject, SectionNode } from '../types/kti';
import { nowIso, toRomanUpper, uid } from './html';

export type SectionKind =
  | 'cover'
  | 'kata-pengantar'
  | 'daftar-isi'
  | 'abstrak'
  | 'chapter'
  | 'sub'
  | 'daftar-pustaka'
  | 'lampiran';

export const ID = {
  cover: 'cover',
  lembarPengesahan: 'lembar-pengesahan',
  kataPengantar: 'kata-pengantar',
  daftarIsi: 'daftar-isi',
  daftarTabel: 'daftar-tabel',
  daftarGambar: 'daftar-gambar',
  abstrak: 'abstrak',
  daftarPustaka: 'daftar-pustaka',
  bab: (n: number) => `bab-${n}`,
  lampiran: (n: number) => `lampiran-${n}`,
} as const;

export function sectionKind(s: SectionNode): SectionKind {
  if (s.id === ID.cover) return 'cover';
  if (s.id === ID.kataPengantar) return 'kata-pengantar';
  if (s.id === ID.daftarIsi) return 'daftar-isi';
  if (s.id === ID.abstrak) return 'abstrak';
  if (s.id === ID.daftarPustaka) return 'daftar-pustaka';
  if (/^bab-\d$/.test(s.id)) return 'chapter';
  if (/^lampiran-\d$/.test(s.id)) return 'lampiran';
  return 'sub';
}

/** Sections whose content is generated automatically from metadata / references. */
export function isAutoSection(s: SectionNode): boolean {
  const k = sectionKind(s);
  return k === 'cover' || k === 'kata-pengantar' || k === 'daftar-isi' || k === 'daftar-pustaka';
}

export function babNumber(id: string): number | null {
  const m = id.match(/^bab-(\d)$/);
  return m ? Number(m[1]) : null;
}

export function lampiranNumber(id: string): number | null {
  const m = id.match(/^lampiran-(\d)$/);
  return m ? Number(m[1]) : null;
}

export function byId(sections: SectionNode[]): Map<string, SectionNode> {
  return new Map(sections.map((s) => [s.id, s]));
}

export function rootOf(sections: SectionNode[], s: SectionNode): SectionNode {
  const map = byId(sections);
  let cur = s;
  let guard = 0;
  while (cur.parentId && map.has(cur.parentId) && guard++ < 10) cur = map.get(cur.parentId)!;
  return cur;
}

export function maxBab(project: KtiProject): number {
  return project.metadata.docKind === 'PROPOSAL' ? 3 : 5;
}

/** Sections rendered for the current docKind (PROPOSAL → BAB I–III, LAPORAN_HASIL → BAB I–V). */
export function visibleSections(project: KtiProject): SectionNode[] {
  const limit = maxBab(project);
  const sections = project.sections;
  return sections.filter((s) => {
    const root = rootOf(sections, s);
    const n = babNumber(root.id);
    return n === null || n <= limit;
  });
}

export function childrenOf(sections: SectionNode[], parentId: string | null): SectionNode[] {
  return sections.filter((s) => s.parentId === parentId);
}

export function descendantsOf(sections: SectionNode[], id: string): SectionNode[] {
  const out: SectionNode[] = [];
  const walk = (pid: string) => {
    for (const c of childrenOf(sections, pid)) {
      out.push(c);
      walk(c.id);
    }
  };
  walk(id);
  return out;
}

export function chapterProgress(sections: SectionNode[], chapterId: string): { approved: number; total: number } {
  const subs = descendantsOf(sections, chapterId);
  return { approved: subs.filter((s) => s.status === 'DISETUJUI').length, total: subs.length };
}

export function sectionLabel(s: SectionNode): string {
  return `${s.prefix} ${s.title}`.trim();
}

/** Which child levels may be added under a node (locked tree rules). */
export function allowedChildLevels(sections: SectionNode[], s: SectionNode): (2 | 3 | 4)[] {
  const kind = sectionKind(s);
  if (kind === 'chapter') return [2];
  if (kind !== 'sub') return [];
  const root = rootOf(sections, s);
  const inBabIV = root.id === ID.bab(4);
  if (s.level === 2) return inBabIV ? [3, 4] : [3];
  if (s.level === 3) return inBabIV ? [4] : [];
  return [];
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Rebuilds A./B./C. and 1./2./3. prefixes from sibling order. */
export function recomputePrefixes(sections: SectionNode[]): SectionNode[] {
  const counters = new Map<string, { l2: number; l3: number }>();
  return sections.map((s) => {
    if (sectionKind(s) !== 'sub' || !s.parentId) return s;
    const c = counters.get(s.parentId) || { l2: 0, l3: 0 };
    counters.set(s.parentId, c);
    let prefix = s.prefix;
    if (s.level === 2) prefix = `${LETTERS[c.l2++] || '?'}.`;
    else if (s.level === 3) prefix = `${++c.l3}.`;
    return prefix === s.prefix ? s : { ...s, prefix };
  });
}

/** Re-serializes the tree in pre-order, using `childOrder` overrides when given. */
function rebuild(sections: SectionNode[], childOrder?: Map<string | null, string[]>): SectionNode[] {
  const map = byId(sections);
  const kids = new Map<string | null, string[]>();
  for (const s of sections) {
    const k = s.parentId;
    if (!kids.has(k)) kids.set(k, []);
    kids.get(k)!.push(s.id);
  }
  childOrder?.forEach((ids, k) => kids.set(k, ids));
  const out: SectionNode[] = [];
  const walk = (pid: string | null) => {
    for (const id of kids.get(pid) || []) {
      const node = map.get(id);
      if (!node) continue;
      out.push(node);
      walk(id);
    }
  };
  walk(null);
  return recomputePrefixes(out);
}

export function makeSection(partial: Partial<SectionNode> & Pick<SectionNode, 'id' | 'title' | 'level' | 'zone'>): SectionNode {
  return {
    parentId: null,
    prefix: '',
    indexedInToc: partial.level <= 3,
    contentHtml: '',
    status: 'DRAF',
    updatedAt: nowIso(),
    ...partial,
  };
}

export function addSubsection(
  sections: SectionNode[],
  parentId: string,
  level: 2 | 3 | 4,
  title: string,
  id: string = uid('sec'),
): { sections: SectionNode[]; newId: string } {
  const node = makeSection({
    id,
    parentId,
    title,
    level,
    zone: 'BODY_ARABIC',
    indexedInToc: level <= 3,
  });
  return { sections: rebuild([...sections, node]), newId: node.id };
}

export function removeSubsection(sections: SectionNode[], id: string): SectionNode[] {
  const target = sections.find((s) => s.id === id);
  if (!target || sectionKind(target) !== 'sub') return sections;
  const drop = new Set([id, ...descendantsOf(sections, id).map((d) => d.id)]);
  return rebuild(sections.filter((s) => !drop.has(s.id)));
}

export function moveSubsection(sections: SectionNode[], id: string, dir: -1 | 1): SectionNode[] {
  const target = sections.find((s) => s.id === id);
  if (!target || sectionKind(target) !== 'sub') return sections;
  const siblings = childrenOf(sections, target.parentId).map((s) => s.id);
  const i = siblings.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= siblings.length) return sections;
  [siblings[i], siblings[j]] = [siblings[j], siblings[i]];
  return rebuild(sections, new Map([[target.parentId, siblings]]));
}

export const BAB_DEFAULTS: { title: string; subs: { title: string; subs?: string[] }[] }[] = [
  {
    title: 'PENDAHULUAN',
    subs: [
      { title: 'Latar Belakang Masalah' },
      { title: 'Rumusan Masalah' },
      { title: 'Tujuan Penelitian' },
      { title: 'Manfaat Penelitian', subs: ['Manfaat Teoretis', 'Manfaat Praktis'] },
    ],
  },
  {
    title: 'KAJIAN PUSTAKA',
    subs: [{ title: 'Landasan Teori' }, { title: 'Penelitian Terdahulu' }, { title: 'Kerangka Berpikir' }],
  },
  {
    title: 'METODE PENELITIAN',
    subs: [
      { title: 'Jenis dan Pendekatan Penelitian' },
      { title: 'Waktu dan Tempat Penelitian' },
      { title: 'Subjek Penelitian' },
      { title: 'Teknik Pengumpulan Data' },
      { title: 'Teknik Analisis Data' },
    ],
  },
  {
    title: 'HASIL DAN PEMBAHASAN',
    subs: [{ title: 'Hasil Penelitian' }, { title: 'Pembahasan' }],
  },
  {
    title: 'PENUTUP',
    subs: [{ title: 'Kesimpulan' }, { title: 'Saran' }],
  },
];

export const LAMPIRAN_DEFAULTS = [
  'Instrumen Penelitian',
  'Transkrip Wawancara',
  'Dokumentasi Kegiatan',
  'Surat Izin Penelitian',
  'Biodata Penulis',
];

/** Builds the full locked skeleton (all BAB I–V, both doc kinds share it). */
export function buildDefaultTree(): SectionNode[] {
  const out: SectionNode[] = [
    makeSection({ id: ID.cover, title: 'HALAMAN SAMPUL', level: 1, zone: 'COVER', indexedInToc: false }),
    makeSection({ id: ID.kataPengantar, title: 'KATA PENGANTAR', level: 1, zone: 'FRONT_ROMAN' }),
    makeSection({ id: ID.daftarIsi, title: 'DAFTAR ISI', level: 1, zone: 'FRONT_ROMAN' }),
    makeSection({ id: ID.abstrak, title: 'ABSTRAK', level: 1, zone: 'FRONT_ROMAN' }),
  ];
  BAB_DEFAULTS.forEach((bab, i) => {
    const babId = ID.bab(i + 1);
    out.push(makeSection({ id: babId, prefix: `BAB ${toRomanUpper(i + 1)}`, title: bab.title, level: 1, zone: 'BODY_ARABIC' }));
    bab.subs.forEach((sub, j) => {
      const subId = `${babId}-${j + 1}`;
      out.push(makeSection({ id: subId, parentId: babId, title: sub.title, level: 2, zone: 'BODY_ARABIC' }));
      (sub.subs || []).forEach((t, k) => {
        out.push(makeSection({ id: `${subId}-${k + 1}`, parentId: subId, title: t, level: 3, zone: 'BODY_ARABIC' }));
      });
    });
  });
  out.push(makeSection({ id: ID.daftarPustaka, title: 'DAFTAR PUSTAKA', level: 1, zone: 'BODY_ARABIC' }));
  LAMPIRAN_DEFAULTS.forEach((t, i) => {
    out.push(
      makeSection({ id: ID.lampiran(i + 1), prefix: `LAMPIRAN ${toRomanUpper(i + 1)}`, title: t, level: 1, zone: 'BODY_ARABIC' }),
    );
  });
  return recomputePrefixes(out);
}
