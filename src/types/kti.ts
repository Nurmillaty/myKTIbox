export type DocumentKind = 'PROPOSAL' | 'LAPORAN_HASIL';

export type PaginationZone = 'COVER' | 'FRONT_ROMAN' | 'BODY_ARABIC';

export type SectionStatus =
  | 'DRAF'
  | 'MENUNGGU_REVIEW'
  | 'REVISI'
  | 'DISETUJUI';

export type Honorific = 'Ustadz' | 'Ustadzah' | 'Bapak' | 'Ibu' | '';

export interface StudentAuthor {
  id: string;
  name: string;
  nisn: string;
  email?: string;
}

export interface ProjectMetadata {
  docKind: DocumentKind; // PROPOSAL renders BAB I–III; LAPORAN_HASIL renders BAB I–V
  institution: string; // Default: "MADRASAH ALIYAH ALIF LAAM MIIM SURABAYA"
  title: string;
  competitionOrContext: string; // e.g., "kompetisi MYRES 2026 pada bidang Ilmu Keagamaan Islam (IKI)"
  year: string;
  city: string; // Default: "Surabaya"
  dateString: string; // e.g., "20 September 2026"
  groupCode: string; // 6-char join code for group collaboration
  advisorCode: string; // Auto-generated advisor join code, e.g. "PB-4921"
  authors: StudentAuthor[];
  principalHonorific?: Honorific; // Sapaan Kepala Madrasah di Kata Pengantar
  principalName: string; // Kepala Madrasah (nama & gelar formal)
  principalNip?: string; // NIP / NUPTK Kepala Madrasah (opsional)
  advisor1Honorific?: Honorific; // Sapaan Pembimbing I di Kata Pengantar
  advisor1Name: string; // Pembimbing I (nama & gelar formal)
  advisor1Email: string; // Email Pembimbing I (normalized lowercase)
  advisor1Nip?: string; // NIP / NUPTK Pembimbing I (opsional)
  advisor2Honorific?: Honorific; // Sapaan Pembimbing II di Kata Pengantar
  advisor2Name: string; // Pembimbing II (nama & gelar formal)
  advisor2Email: string; // Email Pembimbing II (normalized lowercase)
  advisor2Nip?: string; // NIP / NUPTK Pembimbing II (opsional)
  includeApprovalPage: boolean; // Lembar Pengesahan (default true for LAPORAN_HASIL, false for PROPOSAL)
  customAcknowledgments: string[]; // Parents, external institutions, peers
}

export type ReferenceSourceType = 'book' | 'journal' | 'scripture' | 'regulation' | 'web';

export interface CslAuthor {
  family: string;
  given?: string;
  literal?: string; // For institutional authors like "Kemenag RI"
}

export interface CslReference {
  id: string;
  type: 'article-journal' | 'book' | 'chapter' | 'paper-conference' | 'webpage' | 'thesis';
  sourceType?: ReferenceSourceType;
  title: string;
  authors: CslAuthor[];
  year: string;
  containerTitle?: string; // Journal or book title
  volume?: string;
  issue?: string;
  page?: string;
  publisher?: string;
  publisherPlace?: string;
  doi?: string;
  url?: string;
  accessedDate?: string; // e.g., "4.14.26"
}

export type ReferenceItem = CslReference;

export interface SectionNode {
  id: string;
  parentId: string | null;
  prefix: string; // e.g., "BAB I", "A.", "1.", "LAMPIRAN I", or ""
  title: string; // e.g., "PENDAHULUAN", "Latar Belakang Masalah"
  level: 1 | 2 | 3 | 4; // Levels 1–3 appear in DAFTAR ISI; Level 4 is bold body-only
  zone: PaginationZone;
  indexedInToc: boolean;
  /**
   * Rich HTML containing:
   * - <cite data-ref-id="..." data-mode="narrative|parenthetical">...</cite>
   * - <span class="katex-inline" data-tex="..."></span>
   * - <div class="katex-block" data-tex="..." data-eq-label="2.1"></div>
   * - <blockquote dir="rtl" lang="ar">...</blockquote>
   * - <div class="transcript-line" data-speaker="P|N">...</div>
   * - <figure data-att-id="..." data-fig-num="1"><figcaption>...</figcaption></figure>
   * - <table data-tab-num="4.1"><caption>...</caption>...</table>
   */
  contentHtml: string;
  status: SectionStatus;
  lastEditedBy?: string;
  updatedAt: string;
}

export interface RevisionComment {
  id: string;
  sectionId: string;
  highlightedText: string; // Matched to <mark data-rev-id="..."> in contentHtml
  comment: string;
  reviewerLabel: string; // e.g., "Dr. Ahmad · Pembimbing 2" or "Pembimbing I"
  reviewerBadge?: string; // e.g., "Pembimbing 1", "Pembimbing 2", "Koordinator KTI"
  createdAt: string;
  resolved: boolean;
}

export interface CompressedAttachment {
  id: string;
  dataUrl: string; // Client-side Canvas JPEG/WebP (max 800px width, <150KB)
  caption: string;
}

export interface ZoteroSyncConfig {
  libraryType: 'group' | 'user';
  libraryId: string;
  apiKey?: string;
  lastSyncedAt?: string;
}

export interface KtiProject {
  id: string;
  schemaVersion: 1;
  updatedAt?: string;
  metadata: ProjectMetadata;
  /** Top-level normalized email arrays for Firestore `array-contains` queries. */
  advisorEmails: string[];
  studentEmails: string[];
  zoteroConfig?: ZoteroSyncConfig;
  references: CslReference[];
  sections: SectionNode[];
  revisions: RevisionComment[];
  attachments: Record<string, CompressedAttachment>;
}