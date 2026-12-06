/**
 * Pure project operations (no React). Every function returns a new KtiProject.
 */
import type {
  CompressedAttachment,
  CslReference,
  KtiProject,
  ProjectMetadata,
  RevisionComment,
  SectionStatus,
  ZoteroSyncConfig,
} from '../types/kti';
import { mergeReferences, type MergeResult } from '../utils/citationEngine';
import { escapeHtml, nowIso, parseInert, stripTags, unwrapMarks } from '../utils/html';
import { normalizeNumbering } from '../utils/numbering';
import { addSubsection, descendantsOf, ID, moveSubsection, removeSubsection } from '../utils/tree';

export function normalizeEmail(email?: string): string {
  return (email || '').trim().toLowerCase();
}

function uniqueNormalized(emails: (string | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of emails) {
    const e = normalizeEmail(raw);
    if (e && !seen.has(e)) {
      seen.add(e);
      out.push(e);
    }
  }
  return out;
}

/**
 * Syncs normalized `advisor1Email` / `advisor2Email` into `project.advisorEmails`
 * and author emails into `project.studentEmails`, preserving any additional emails
 * joined via code while replacing edited metadata emails cleanly.
 */
export function syncEmailArrays(p: KtiProject, prevMeta?: ProjectMetadata): KtiProject {
  const prevAdvisorMeta = new Set(
    [prevMeta?.advisor1Email, prevMeta?.advisor2Email].map(normalizeEmail).filter(Boolean),
  );
  const prevStudentMeta = new Set(
    (prevMeta?.authors || []).map((a) => normalizeEmail(a.email)).filter(Boolean),
  );

  const extraAdvisors = (p.advisorEmails || [])
    .map(normalizeEmail)
    .filter((e) => e && !prevAdvisorMeta.has(e));
  const extraStudents = (p.studentEmails || [])
    .map(normalizeEmail)
    .filter((e) => e && !prevStudentMeta.has(e));

  const advisorEmails = uniqueNormalized([
    p.metadata.advisor1Email,
    p.metadata.advisor2Email,
    ...extraAdvisors,
  ]);
  const studentEmails = uniqueNormalized([
    ...p.metadata.authors.map((a) => a.email),
    ...extraStudents,
  ]);

  return { ...p, advisorEmails, studentEmails };
}

export function setMetadata(p: KtiProject, patch: Partial<ProjectMetadata>): KtiProject {
  const mergedMeta: ProjectMetadata = { ...p.metadata, ...patch };
  if (patch.docKind && patch.docKind !== p.metadata.docKind && patch.includeApprovalPage === undefined) {
    mergedMeta.includeApprovalPage = patch.docKind === 'LAPORAN_HASIL';
  }
  if (patch.advisor1Email !== undefined) {
    mergedMeta.advisor1Email = normalizeEmail(patch.advisor1Email);
  }
  if (patch.advisor2Email !== undefined) {
    mergedMeta.advisor2Email = normalizeEmail(patch.advisor2Email);
  }
  if (patch.authors !== undefined) {
    mergedMeta.authors = patch.authors.map((a) =>
      a.email !== undefined ? { ...a, email: normalizeEmail(a.email) } : a,
    );
  }
  const synced = syncEmailArrays({ ...p, metadata: mergedMeta }, p.metadata);
  return patch.docKind && patch.docKind !== p.metadata.docKind ? normalizeNumbering(synced) : synced;
}

export function updateSectionContent(p: KtiProject, id: string, html: string, editor?: string): KtiProject {
  const target = p.sections.find((s) => s.id === id);
  if (!target || target.contentHtml === html) return p;
  return normalizeNumbering({
    ...p,
    sections: p.sections.map((s) =>
      s.id === id ? { ...s, contentHtml: html, updatedAt: nowIso(), lastEditedBy: editor ?? s.lastEditedBy } : s,
    ),
  });
}

export function setSectionTitle(p: KtiProject, id: string, title: string): KtiProject {
  return { ...p, sections: p.sections.map((s) => (s.id === id ? { ...s, title, updatedAt: nowIso() } : s)) };
}

export function setSectionStatus(p: KtiProject, id: string, status: SectionStatus, editor?: string): KtiProject {
  return {
    ...p,
    sections: p.sections.map((s) => (s.id === id ? { ...s, status, updatedAt: nowIso(), lastEditedBy: editor ?? s.lastEditedBy } : s)),
  };
}

export function addSub(p: KtiProject, parentId: string, level: 2 | 3 | 4, title: string, id?: string): { project: KtiProject; newId: string } {
  const { sections, newId } = addSubsection(p.sections, parentId, level, title, id);
  return { project: { ...p, sections }, newId };
}

export function removeSub(p: KtiProject, id: string): KtiProject {
  const dropped = new Set([id, ...descendantsOf(p.sections, id).map((d) => d.id)]);
  return normalizeNumbering({
    ...p,
    sections: removeSubsection(p.sections, id),
    revisions: p.revisions.filter((r) => !dropped.has(r.sectionId)),
  });
}

export function moveSub(p: KtiProject, id: string, dir: -1 | 1): KtiProject {
  return normalizeNumbering({ ...p, sections: moveSubsection(p.sections, id, dir) });
}

export function addReferences(p: KtiProject, refs: CslReference[]): { project: KtiProject; result: MergeResult } {
  const result = mergeReferences(p.references, refs);
  return { project: { ...p, references: result.merged }, result };
}

export function upsertReference(p: KtiProject, ref: CslReference): KtiProject {
  const exists = p.references.some((r) => r.id === ref.id);
  return { ...p, references: exists ? p.references.map((r) => (r.id === ref.id ? ref : r)) : [ref, ...p.references] };
}

export function removeReference(p: KtiProject, id: string): KtiProject {
  return { ...p, references: p.references.filter((r) => r.id !== id) };
}

export function setZoteroConfig(p: KtiProject, cfg: ZoteroSyncConfig): KtiProject {
  return { ...p, zoteroConfig: cfg };
}

export function addAttachment(p: KtiProject, att: CompressedAttachment): KtiProject {
  return { ...p, attachments: { ...p.attachments, [att.id]: att } };
}

export interface DocxApplyEntry {
  sectionId: string;
  html: string;
  mode: 'replace' | 'append';
}

/** Applies imported .docx sections and attachments to a project, then normalizes table/figure numbering. */
export function applyDocxImport(
  p: KtiProject,
  entries: DocxApplyEntry[],
  attachments: Record<string, CompressedAttachment>,
  editor?: string,
): KtiProject {
  if (!entries.length) return p;
  const bySection = new Map<string, DocxApplyEntry[]>();
  for (const entry of entries) {
    const list = bySection.get(entry.sectionId) ?? [];
    list.push(entry);
    bySection.set(entry.sectionId, list);
  }

  const mergeAbstrakHtml = (existingHtml: string, incomingHtml: string, mode: 'replace' | 'append'): string => {
    const extract = (h: string) => {
      const b = parseInert(h || '');
      const tEl = b.querySelector('.abstrak-text');
      const kEl = b.querySelector('.kata-kunci');
      const text = (tEl ? tEl.textContent : stripTags(h)).replace(/\s+/g, ' ').trim();
      const kw = (kEl?.textContent || '').replace(/^\s*Kata Kunci\s*:\s*/i, '').trim();
      return { text, kw };
    };
    const inc = extract(incomingHtml);
    if (mode === 'replace' || !existingHtml.trim()) {
      return `<p class="abstrak-text">${escapeHtml(inc.text)}</p><p class="kata-kunci"><strong>Kata Kunci:</strong> ${escapeHtml(inc.kw)}</p>`;
    }
    const cur = extract(existingHtml);
    const mergedText = [cur.text, inc.text].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const mergedKw = inc.kw || cur.kw;
    return `<p class="abstrak-text">${escapeHtml(mergedText)}</p><p class="kata-kunci"><strong>Kata Kunci:</strong> ${escapeHtml(mergedKw)}</p>`;
  };

  const now = nowIso();
  const sections = p.sections.map((s) => {
    const list = bySection.get(s.id);
    if (!list || !list.length) return s;
    let html = s.contentHtml || '';
    for (const item of list) {
      if (s.id === ID.abstrak) {
        html = mergeAbstrakHtml(html, item.html, item.mode);
      } else if (item.mode === 'replace' || !html.trim()) {
        html = item.html;
      } else {
        html = `${html}${item.html}`;
      }
    }
    return {
      ...s,
      contentHtml: html,
      updatedAt: now,
      lastEditedBy: editor ?? s.lastEditedBy,
    };
  });

  const mergedAttachments = { ...p.attachments, ...attachments };
  return normalizeNumbering(pruneAttachments({ ...p, sections, attachments: mergedAttachments }));
}

/** Removes attachments no longer referenced by any section (run on load / export). */
export function pruneAttachments(p: KtiProject): KtiProject {
  const all = p.sections.map((s) => s.contentHtml).join('');
  const keep = Object.fromEntries(Object.entries(p.attachments).filter(([id]) => all.includes(`data-att-id="${id}"`)));
  return Object.keys(keep).length === Object.keys(p.attachments).length ? p : { ...p, attachments: keep };
}

export function addRevision(p: KtiProject, rev: RevisionComment): KtiProject {
  return { ...p, revisions: [rev, ...p.revisions] };
}

export function setRevisionResolved(p: KtiProject, id: string, resolved: boolean): KtiProject {
  return { ...p, revisions: p.revisions.map((r) => (r.id === id ? { ...r, resolved } : r)) };
}

export function updateRevisionComment(p: KtiProject, id: string, comment: string): KtiProject {
  return { ...p, revisions: p.revisions.map((r) => (r.id === id ? { ...r, comment } : r)) };
}

/** Deletes a comment card and unwraps its <mark data-rev-id> from the section HTML. */
export function deleteRevision(p: KtiProject, id: string): KtiProject {
  const rev = p.revisions.find((r) => r.id === id);
  const sections = rev
    ? p.sections.map((s) => {
        if (s.id !== rev.sectionId || !s.contentHtml.includes(id)) return s;
        const body = parseInert(s.contentHtml);
        unwrapMarks(body, id);
        return { ...s, contentHtml: body.innerHTML, updatedAt: nowIso() };
      })
    : p.sections;
  return { ...p, sections, revisions: p.revisions.filter((r) => r.id !== id) };
}
