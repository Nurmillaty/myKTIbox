/**
 * Persistence boundary for myKTIbox Studio.
 * ------------------------------------------------------------------
 * UI components NEVER touch localStorage / Firestore directly — they only call
 * the async `StorageAdapter` returned by `getStorageAdapter()`.
 *
 * When `VITE_FIREBASE_API_KEY` is configured, `getStorageAdapter()` returns
 * `FirestoreAdapter` backed by Cloud Firestore (with IndexedDB offline cache).
 * When Firebase env vars are absent, it falls back to `LocalStorageAdapter`
 * for offline local demo mode.
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import type { Honorific, KtiProject } from '../types/kti';
import { auth, db, isFirebaseConfigured } from './firebase';

/* ------------------------------------------------------------------ */
/* Per-Team Role Routing & Join-by-Code (Firestore-ready)             */
/* ------------------------------------------------------------------ */

export const COORDINATOR_EMAILS: string[] = [
  'koordinator.kti@aliflaammiim.sch.id',
  'admin.kti@aliflaammiim.sch.id',
];

export type UserRoleKind = 'KOORDINATOR' | 'PEMBIMBING' | 'SISWA' | 'UNREGISTERED';

export interface ResolvedUserRole {
  email: string;
  role: UserRoleKind;
  /** 1 for Pembimbing I, 2 for Pembimbing II (only when role === 'PEMBIMBING'). */
  advisorSlot?: 1 | 2;
  /** Display name used to stamp edits and revision comments. */
  displayName: string;
  /** Short badge shown on Komentar Revisi cards and header. */
  badge: string;
  /** True for roles that can edit manuscript content and tree structure. */
  canEditContent: boolean;
  /** True for roles that can review, highlight (stabilo), and approve sections. */
  canReview: boolean;
  /** True for roles that can edit Identitas Penelitian. */
  canEditMetadata: boolean;
}

export interface JoinCodeResult {
  ok: boolean;
  role?: 'SISWA' | 'PEMBIMBING';
  project?: KtiProject;
  message?: string;
  error?: string;
}

export function normEmail(email: string): string {
  return (email || '').trim().toLowerCase();
}

function generateAdvisorCode(): string {
  return `PB-${Math.floor(1000 + Math.random() * 9000)}`;
}

/**
 * Resolves a user's effective role for a specific KTI project:
 * 1. Coordinator email list → KOORDINATOR ("Koordinator KTI")
 * 2. project.advisorEmails  → PEMBIMBING (stamps Pembimbing 2 if email === advisor2Email, else Pembimbing 1)
 * 3. project.studentEmails  → SISWA (approval buttons hidden)
 * 4. Otherwise              → UNREGISTERED (must join via groupCode or advisorCode)
 */
export function resolveUserRole(
  email: string,
  project: KtiProject,
  coordinatorEmails: string[] = COORDINATOR_EMAILS,
): ResolvedUserRole {
  const norm = normEmail(email);
  const m = project.metadata;
  const coords = coordinatorEmails.map(normEmail).filter(Boolean);

  if (norm && coords.includes(norm)) {
    return {
      email: norm,
      role: 'KOORDINATOR',
      displayName: 'Koordinator KTI',
      badge: 'Koordinator KTI',
      canEditContent: true,
      canReview: true,
      canEditMetadata: true,
    };
  }

  const adv1 = normEmail(m.advisor1Email);
  const adv2 = normEmail(m.advisor2Email);
  const advList = (project.advisorEmails || []).map(normEmail);

  if (norm && (advList.includes(norm) || norm === adv1 || norm === adv2)) {
    const isAdv2 = Boolean(adv2 && norm === adv2 && norm !== adv1);
    const advisorSlot: 1 | 2 = isAdv2 ? 2 : 1;
    const displayName = isAdv2
      ? (m.advisor2Name || 'Pembimbing II').trim()
      : (m.advisor1Name || 'Pembimbing I').trim();
    return {
      email: norm,
      role: 'PEMBIMBING',
      advisorSlot,
      displayName,
      badge: isAdv2 ? 'Pembimbing 2' : 'Pembimbing 1',
      canEditContent: false,
      canReview: true,
      canEditMetadata: false,
    };
  }

  const stuList = (project.studentEmails || []).map(normEmail);
  const matchedAuthor = m.authors.find((a) => normEmail(a.email || '') === norm);
  if (norm && (stuList.includes(norm) || Boolean(matchedAuthor))) {
    return {
      email: norm,
      role: 'SISWA',
      displayName: matchedAuthor?.name || m.authors[0]?.name || norm,
      badge: 'Siswa',
      canEditContent: true,
      canReview: false,
      canEditMetadata: true,
    };
  }

  return {
    email: norm,
    role: 'UNREGISTERED',
    displayName: norm || 'Tamu',
    badge: 'Belum Terdaftar',
    canEditContent: false,
    canReview: false,
    canEditMetadata: false,
  };
}

/**
 * Joins a user email to a project using either `groupCode` (Siswa) or `advisorCode` (Pembimbing).
 * Purely returns the updated `KtiProject` so callers can persist via `StorageAdapter` / Firestore.
 */
export function joinByCode(email: string, code: string, project: KtiProject): JoinCodeResult {
  const norm = normEmail(email);
  const cleanCode = (code || '').trim().toUpperCase();
  if (!norm || !norm.includes('@')) {
    return { ok: false, error: 'Masukkan alamat email yang valid.' };
  }
  if (!cleanCode) {
    return { ok: false, error: 'Masukkan Kode Kelompok atau Kode Pembimbing.' };
  }

  const groupCode = (project.metadata.groupCode || '').trim().toUpperCase();
  const advisorCode = (project.metadata.advisorCode || '').trim().toUpperCase();

  if (groupCode && cleanCode === groupCode) {
    const existing = (project.studentEmails || []).map(normEmail).filter(Boolean);
    const studentEmails = existing.includes(norm) ? existing : [...existing, norm];
    return {
      ok: true,
      role: 'SISWA',
      project: { ...project, studentEmails },
      message: `Berhasil bergabung sebagai Siswa (${norm}).`,
    };
  }

  if (advisorCode && cleanCode === advisorCode) {
    const existing = (project.advisorEmails || []).map(normEmail).filter(Boolean);
    const advisorEmails = existing.includes(norm) ? existing : [...existing, norm];
    const nextMeta = { ...project.metadata };
    if (!normEmail(nextMeta.advisor2Email) && normEmail(nextMeta.advisor1Email) !== norm) {
      nextMeta.advisor2Email = norm;
    }
    return {
      ok: true,
      role: 'PEMBIMBING',
      project: { ...project, metadata: nextMeta, advisorEmails },
      message: `Berhasil bergabung sebagai Pembimbing (${norm}).`,
    };
  }

  return {
    ok: false,
    error: 'Kode tidak cocok dengan Kode Kelompok maupun Kode Pembimbing proyek ini.',
  };
}

export const FIRESTORE_WARN_BYTES = 850 * 1024;
export const FIRESTORE_MAX_BYTES = 980 * 1024;

export interface SaveProjectResult {
  byteSize: number;
  sizeKb: number;
  /** Non-null when serialized payload is between 850 KB and 980 KB. */
  sizeWarning: string | null;
}

export interface SnapshotMeta {
  hasPendingWrites: boolean;
  fromCache: boolean;
}

/** Computes exact serialized UTF-8 byte length of a JSON-serializable payload. */
export function computePayloadByteSize(payload: unknown): number {
  return new TextEncoder().encode(JSON.stringify(payload)).length;
}

function formatSizeKb(bytes: number): number {
  return Math.ceil(bytes / 1024);
}

function buildSizeWarning(byteSize: number): string | null {
  if (byteSize < FIRESTORE_WARN_BYTES) return null;
  const sizeKb = formatSizeKb(byteSize);
  return `Ukuran dokumen proyek mencapai ${sizeKb} KB (mendekati batas 1 MB Firestore). Kompres atau hapus gambar berukuran besar di bagian Lampiran.`;
}

export class FirestoreDocumentSizeError extends Error {
  readonly byteSize: number;
  readonly sizeKb: number;

  constructor(byteSize: number) {
    const sizeKb = formatSizeKb(byteSize);
    super(
      `Penyimpanan ke cloud diblokir: ukuran dokumen ${sizeKb} KB melebihi batas aman 980 KB (batas maksimal Firestore 1 MB). Kompres atau hapus gambar berukuran besar di bagian Lampiran terlebih dahulu.`,
    );
    this.name = 'FirestoreDocumentSizeError';
    this.byteSize = byteSize;
    this.sizeKb = sizeKb;
  }
}

function formatFirestoreError(action: string, err: unknown): Error {
  if (err instanceof FirestoreDocumentSizeError || err instanceof StorageQuotaError) {
    return err;
  }
  const code = (err as { code?: string } | null)?.code;
  if (code === 'permission-denied') {
    return new Error(`${action}: akses ditolak. Pastikan akun Anda terdaftar pada proyek ini.`);
  }
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return new Error(`${action}: koneksi ke server cloud terganggu. Periksa jaringan internet Anda lalu coba lagi.`);
  }
  if (code === 'resource-exhausted') {
    return new Error(`${action}: kuota atau batas ukuran dokumen Cloud Firestore terlampaui.`);
  }
  const msg = (err as Error | null)?.message || String(err);
  return new Error(`${action}: ${msg}`);
}

export interface StorageAdapter {
  /** Loads a project by id, or the most recently opened project when id is omitted. */
  getProject(id?: string): Promise<KtiProject | null>;
  /** Persists the whole project document (last-write-wins, merge-safe) with size telemetry. */
  saveProject(project: KtiProject): Promise<SaveProjectResult>;
  /** Permanently deletes a project document by id (Koordinator KTI only). */
  deleteProject(id: string): Promise<void>;
  /** Subscribes to real-time updates for a single project document. */
  subscribeProject(
    id: string,
    onData: (project: KtiProject, meta: SnapshotMeta) => void,
    onError: (err: Error) => void,
  ): () => void;
  /** Serializes a project to a portable, pretty-printed JSON string (backup / transfer). */
  exportProjectJson(project: KtiProject): Promise<string>;
  /** Validates + imports a JSON backup, persists it, and returns the parsed project. */
  importProjectJson(json: string): Promise<KtiProject>;
  /** Loads the list of coordinator emails (from `settings/school` in Firestore or defaults locally). */
  getCoordinatorEmails(): Promise<string[]>;
  /** Checks whether `email` is a coordinator according to `settings/school.coordinatorEmails`. */
  isCoordinator(email: string, coordinatorEmails?: string[]): Promise<boolean>;
  /** Lists all projects accessible to `email` based on coordinator / advisor / student role. */
  listProjectsForUser(email: string, coordinatorEmails?: string[]): Promise<KtiProject[]>;
  /** Finds a project matching `groupCode` or `advisorCode` and adds `email` to the matching role array. */
  joinProjectByCode(email: string, code: string): Promise<JoinCodeResult>;
}

export class StorageQuotaError extends Error {
  constructor() {
    super('Penyimpanan browser penuh. Kurangi ukuran/jumlah gambar atau ekspor proyek ke JSON.');
    this.name = 'StorageQuotaError';
  }
}

/* ------------------------------------------------------------------ */
/* Validation (shared by every adapter)                                */
/* ------------------------------------------------------------------ */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function validateProject(data: unknown): KtiProject {
  if (!isObj(data)) throw new Error('Berkas bukan proyek myKTIbox yang valid.');
  if (data.schemaVersion !== 1) throw new Error(`schemaVersion tidak didukung: ${String(data.schemaVersion)}`);
  if (typeof data.id !== 'string' || !data.id) throw new Error('Proyek tidak memiliki id.');
  if (!isObj(data.metadata)) throw new Error('metadata tidak ditemukan.');
  for (const key of ['references', 'sections', 'revisions'] as const) {
    if (!Array.isArray(data[key])) throw new Error(`Field "${key}" harus berupa array.`);
  }
  if (!isObj(data.attachments)) throw new Error('Field "attachments" harus berupa objek.');
  const m = data.metadata as Record<string, unknown>;
  if (m.docKind !== 'PROPOSAL' && m.docKind !== 'LAPORAN_HASIL') throw new Error('metadata.docKind tidak valid.');
  if (!Array.isArray(m.authors) || !Array.isArray(m.customAcknowledgments)) {
    throw new Error('metadata.authors / customAcknowledgments harus berupa array.');
  }
  for (const s of data.sections as unknown[]) {
    if (!isObj(s) || typeof s.id !== 'string' || typeof s.contentHtml !== 'string') {
      throw new Error('Struktur sections tidak valid.');
    }
  }

  // Backfill Firestore-ready advisor/student email fields for older saved projects.
  const project = data as unknown as KtiProject;
  const meta = project.metadata;
  const advisorCode = typeof meta.advisorCode === 'string' && meta.advisorCode.trim() ? meta.advisorCode.trim().toUpperCase() : generateAdvisorCode();
  const advisor1Email = normEmail(typeof meta.advisor1Email === 'string' ? meta.advisor1Email : '');
  const advisor2Email = normEmail(typeof meta.advisor2Email === 'string' ? meta.advisor2Email : '');
  const includeApprovalPage =
    typeof meta.includeApprovalPage === 'boolean' ? meta.includeApprovalPage : meta.docKind === 'LAPORAN_HASIL';
  const rawAdv = Array.isArray(project.advisorEmails) ? project.advisorEmails.map(normEmail) : [];
  const rawStu = Array.isArray(project.studentEmails) ? project.studentEmails.map(normEmail) : [];
  const advisorEmails = Array.from(new Set([advisor1Email, advisor2Email, ...rawAdv].filter(Boolean)));
  const studentEmails = Array.from(
    new Set([...meta.authors.map((a) => normEmail(a.email || '')), ...rawStu].filter(Boolean)),
  );

  const inferHonorific = (raw: unknown, name: string, fallback: Honorific): Honorific => {
    if (raw === 'Ustadz' || raw === 'Ustadzah' || raw === 'Bapak' || raw === 'Ibu' || raw === '') return raw;
    const trimmed = (name || '').trim();
    if (/^(ustadzah|ustdz\.?)\b/i.test(trimmed)) return 'Ustadzah';
    if (/^(ustadz|ust\.?)\b/i.test(trimmed)) return 'Ustadz';
    if (/^ibu\b/i.test(trimmed)) return 'Ibu';
    if (/^(bapak|bpk\.?)\b/i.test(trimmed)) return 'Bapak';
    return fallback;
  };
  const principalHonorific = inferHonorific(meta.principalHonorific, meta.principalName, 'Ustadz');
  const advisor1Honorific = inferHonorific(meta.advisor1Honorific, meta.advisor1Name, 'Ustadz');
  const advisor2Honorific = inferHonorific(meta.advisor2Honorific, meta.advisor2Name, 'Ustadzah');

  const timestampCandidates = [
    typeof project.updatedAt === 'string' ? project.updatedAt : '',
    ...project.sections.map((s) => (typeof s.updatedAt === 'string' ? s.updatedAt : '')),
    ...project.revisions.map((r) => (typeof r.createdAt === 'string' ? r.createdAt : '')),
  ].filter((t) => Boolean(t) && !Number.isNaN(Date.parse(t)));
  const updatedAt = timestampCandidates.length
    ? timestampCandidates.reduce((latest, cur) => (Date.parse(cur) > Date.parse(latest) ? cur : latest))
    : undefined;

  return {
    ...project,
    ...(updatedAt ? { updatedAt } : {}),
    metadata: {
      ...meta,
      advisorCode,
      advisor1Email,
      advisor2Email,
      includeApprovalPage,
      principalHonorific,
      advisor1Honorific,
      advisor2Honorific,
    },
    advisorEmails,
    studentEmails,
  };
}

/** Strips `undefined` fields so Firestore `setDoc` never throws on optional properties. */
function cleanForFirestore<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

/* ------------------------------------------------------------------ */
/* LocalStorageAdapter (fallback when VITE_FIREBASE_API_KEY is unset)  */
/* ------------------------------------------------------------------ */

const PREFIX = 'myktibox:project:';
const ACTIVE_KEY = 'myktibox:activeProjectId';

/**
 * Picks the active project strictly from an authorized list, preferring the cached
 * `localStorage` project ID only when it belongs to `authorized`, and syncs `localStorage`.
 */
export function pickActiveProject(authorized: KtiProject[]): KtiProject | null {
  if (authorized.length === 0) {
    try {
      window.localStorage.removeItem(ACTIVE_KEY);
    } catch {
      // ignore
    }
    return null;
  }

  let cachedId: string | null = null;
  try {
    cachedId = window.localStorage.getItem(ACTIVE_KEY);
  } catch {
    cachedId = null;
  }

  const chosen = (cachedId ? authorized.find((p) => p.id === cachedId) : undefined) ?? authorized[0];
  try {
    window.localStorage.setItem(ACTIVE_KEY, chosen.id);
  } catch {
    // ignore
  }
  return chosen;
}

export class LocalStorageAdapter implements StorageAdapter {
  constructor(private readonly store: Storage = window.localStorage) {}

  async getProject(id?: string): Promise<KtiProject | null> {
    const targetId = id ?? this.store.getItem(ACTIVE_KEY);
    if (!targetId) return null;
    const raw = this.store.getItem(PREFIX + targetId);
    if (!raw) return null;
    try {
      return validateProject(JSON.parse(raw));
    } catch (err) {
      console.warn('[storage] proyek lokal rusak, diabaikan:', err);
      return null;
    }
  }

  async saveProject(project: KtiProject): Promise<SaveProjectResult> {
    const serialized = JSON.stringify(project);
    const byteSize = new TextEncoder().encode(serialized).length;
    try {
      this.store.setItem(PREFIX + project.id, serialized);
      this.store.setItem(ACTIVE_KEY, project.id);
    } catch (err) {
      if (err instanceof DOMException && (err.name === 'QuotaExceededError' || err.code === 22)) {
        throw new StorageQuotaError();
      }
      throw err;
    }
    return {
      byteSize,
      sizeKb: formatSizeKb(byteSize),
      sizeWarning: buildSizeWarning(byteSize),
    };
  }

  subscribeProject(): () => void {
    return () => {};
  }

  async deleteProject(id: string): Promise<void> {
    this.store.removeItem(PREFIX + id);
    if (this.store.getItem(ACTIVE_KEY) === id) {
      this.store.removeItem(ACTIVE_KEY);
    }
  }

  async exportProjectJson(project: KtiProject): Promise<string> {
    return JSON.stringify(project, null, 2);
  }

  async importProjectJson(json: string): Promise<KtiProject> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new Error('Berkas JSON tidak dapat dibaca.');
    }
    const project = validateProject(parsed);
    await this.saveProject(project);
    return project;
  }

  async getCoordinatorEmails(): Promise<string[]> {
    return [...COORDINATOR_EMAILS];
  }

  async isCoordinator(email: string, coordinatorEmails?: string[]): Promise<boolean> {
    const norm = normEmail(email);
    if (!norm) return false;
    const coords = (coordinatorEmails ?? (await this.getCoordinatorEmails())).map(normEmail).filter(Boolean);
    return coords.includes(norm);
  }

  private getAllLocalProjects(): KtiProject[] {
    const list: KtiProject[] = [];
    for (let i = 0; i < this.store.length; i++) {
      const k = this.store.key(i);
      if (!k || !k.startsWith(PREFIX)) continue;
      const raw = this.store.getItem(k);
      if (!raw) continue;
      try {
        list.push(validateProject(JSON.parse(raw)));
      } catch {
        // Ignore corrupted entries
      }
    }
    return list;
  }

  async listProjectsForUser(_email: string): Promise<KtiProject[]> {
    const all = this.getAllLocalProjects();
    return all;
  }

  async joinProjectByCode(email: string, code: string): Promise<JoinCodeResult> {
    const all = this.getAllLocalProjects();
    for (const p of all) {
      const res = joinByCode(email, code, p);
      if (res.ok && res.project) {
        await this.saveProject(res.project);
        return res;
      }
    }
    return {
      ok: false,
      error: 'Kode tidak cocok dengan proyek mana pun di penyimpanan lokal.',
    };
  }
}

/* ------------------------------------------------------------------ */
/* FirestoreAdapter                                                    */
/* ------------------------------------------------------------------ */

const PROJECTS_COL = 'projects';
const SCHOOL_SETTINGS_DOC = ['settings', 'school'] as const;

export class FirestoreAdapter implements StorageAdapter {
  constructor(private readonly firestore: Firestore) {}

  async getCoordinatorEmails(): Promise<string[]> {
    const ref = doc(this.firestore, SCHOOL_SETTINGS_DOC[0], SCHOOL_SETTINGS_DOC[1]);
    try {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        const data = snap.data();
        if (Array.isArray(data.coordinatorEmails) && data.coordinatorEmails.length > 0) {
          return Array.from(new Set(data.coordinatorEmails.map((e: unknown) => normEmail(String(e || ''))).filter(Boolean)));
        }
      } else {
        // Only attempt best-effort seed if the signed-in user is a default coordinator.
        const currentEmail = normEmail(auth?.currentUser?.email || '');
        if (currentEmail && COORDINATOR_EMAILS.map(normEmail).includes(currentEmail)) {
          try {
            await setDoc(ref, { coordinatorEmails: COORDINATOR_EMAILS }, { merge: true });
          } catch {
            // Ignored if rules block initial creation.
          }
        }
      }
    } catch (err) {
      console.warn('[firestore] Gagal membaca settings/school, menggunakan daftar koordinator bawaan:', err);
    }
    return [...COORDINATOR_EMAILS];
  }

  async isCoordinator(email: string, coordinatorEmails?: string[]): Promise<boolean> {
    const norm = normEmail(email);
    if (!norm) return false;
    const coords = (coordinatorEmails ?? (await this.getCoordinatorEmails())).map(normEmail).filter(Boolean);
    return coords.includes(norm);
  }

  async getProject(id?: string): Promise<KtiProject | null> {
    const currentEmail = normEmail(auth?.currentUser?.email || '');
    if (!currentEmail) return null;

    const coord = await this.isCoordinator(currentEmail);

    // For non-coordinators (Pembimbing / Siswa), NEVER call getDoc on a stale
    // localStorage ID or unverified project ID — always resolve from filtered queries.
    if (!coord) {
      const authorized = await this.listProjectsForUser(currentEmail);
      if (id) {
        const match = authorized.find((p) => p.id === id) ?? null;
        if (match) {
          try {
            window.localStorage.setItem(ACTIVE_KEY, match.id);
          } catch {
            // ignore
          }
        }
        return match;
      }
      return pickActiveProject(authorized);
    }

    const targetId = id ?? window.localStorage.getItem(ACTIVE_KEY);
    if (!targetId) return null;
    try {
      const snap = await getDoc(doc(this.firestore, PROJECTS_COL, targetId));
      if (!snap.exists()) return null;
      const project = validateProject({ id: snap.id, ...snap.data() });
      try {
        window.localStorage.setItem(ACTIVE_KEY, project.id);
      } catch {
        // ignore
      }
      return project;
    } catch (err) {
      console.warn('[firestore] Gagal memuat dokumen proyek:', err);
      throw formatFirestoreError('Gagal memuat dokumen proyek dari Cloud Firestore', err);
    }
  }

  async saveProject(project: KtiProject): Promise<SaveProjectResult> {
    const clean = cleanForFirestore(project);
    const byteSize = computePayloadByteSize(clean);
    if (byteSize > FIRESTORE_MAX_BYTES) {
      throw new FirestoreDocumentSizeError(byteSize);
    }
    try {
      await setDoc(doc(this.firestore, PROJECTS_COL, project.id), clean, { merge: true });
    } catch (err) {
      throw formatFirestoreError('Gagal menyimpan proyek ke Cloud Firestore', err);
    }
    try {
      window.localStorage.setItem(ACTIVE_KEY, project.id);
    } catch {
      // Ignore localStorage quota errors when saving active id
    }
    return {
      byteSize,
      sizeKb: formatSizeKb(byteSize),
      sizeWarning: buildSizeWarning(byteSize),
    };
  }

  async deleteProject(id: string): Promise<void> {
    try {
      await deleteDoc(doc(this.firestore, PROJECTS_COL, id));
    } catch (err) {
      throw formatFirestoreError('Gagal menghapus proyek di Cloud Firestore', err);
    }
    try {
      if (window.localStorage.getItem(ACTIVE_KEY) === id) {
        window.localStorage.removeItem(ACTIVE_KEY);
      }
    } catch {
      // ignore
    }
  }

  subscribeProject(
    id: string,
    onData: (project: KtiProject, meta: SnapshotMeta) => void,
    onError: (err: Error) => void,
  ): () => void {
    const ref = doc(this.firestore, PROJECTS_COL, id);
    return onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) return;
        try {
          const validated = validateProject({ id: snap.id, ...snap.data() });
          onData(validated, {
            hasPendingWrites: snap.metadata.hasPendingWrites,
            fromCache: snap.metadata.fromCache,
          });
        } catch (err) {
          console.warn('[firestore] Snapshot proyek tidak valid:', err);
        }
      },
      (err) => {
        console.error('[firestore] Kesalahan langganan realtime proyek:', err);
        onError(formatFirestoreError('Sinkronisasi realtime Cloud Firestore terganggu', err));
      },
    );
  }

  async listProjectsForUser(email: string, coordinatorEmails?: string[]): Promise<KtiProject[]> {
    const norm = normEmail(email);
    if (!norm) return [];

    const coord = await this.isCoordinator(norm, coordinatorEmails);
    const colRef = collection(this.firestore, PROJECTS_COL);
    const byId = new Map<string, KtiProject>();

    const ingest = (docs: Array<{ id: string; data: () => Record<string, unknown> }>) => {
      for (const d of docs) {
        if (byId.has(d.id)) continue;
        try {
          byId.set(d.id, validateProject({ id: d.id, ...d.data() }));
        } catch (err) {
          console.warn(`[firestore] Melewati dokumen proyek rusak (${d.id}):`, err);
        }
      }
    };

    try {
      if (coord) {
        const snap = await getDocs(colRef);
        ingest(snap.docs);
      } else {
        const [advSnap, stuSnap] = await Promise.all([
          getDocs(query(colRef, where('advisorEmails', 'array-contains', norm))),
          getDocs(query(colRef, where('studentEmails', 'array-contains', norm))),
        ]);
        ingest(advSnap.docs);
        ingest(stuSnap.docs);
      }
    } catch (err) {
      throw formatFirestoreError('Gagal memuat daftar proyek dari Cloud Firestore', err);
    }

    return Array.from(byId.values()).sort((a, b) =>
      (a.metadata.title || '').localeCompare(b.metadata.title || '', 'id'),
    );
  }

  async joinProjectByCode(email: string, code: string): Promise<JoinCodeResult> {
    const norm = normEmail(email);
    const cleanCode = (code || '').trim().toUpperCase();
    if (!norm || !norm.includes('@')) {
      return { ok: false, error: 'Alamat email tidak valid.' };
    }
    if (!cleanCode) {
      return { ok: false, error: 'Masukkan Kode Kelompok atau Kode Pembimbing.' };
    }

    try {
      const colRef = collection(this.firestore, PROJECTS_COL);
      const [groupSnap, advisorSnap] = await Promise.all([
        getDocs(query(colRef, where('metadata.groupCode', '==', cleanCode), limit(1))),
        getDocs(query(colRef, where('metadata.advisorCode', '==', cleanCode), limit(1))),
      ]);

      const matchedDoc = groupSnap.docs[0] ?? advisorSnap.docs[0];
      if (!matchedDoc) {
        return {
          ok: false,
          error: 'Kode tidak ditemukan. Periksa kembali Kode Kelompok atau Kode Pembimbing dari tim/madrasah Anda.',
        };
      }

      const project = validateProject({ id: matchedDoc.id, ...matchedDoc.data() });
      const res = joinByCode(norm, cleanCode, project);
      if (!res.ok || !res.project) return res;

      const projRef = doc(this.firestore, PROJECTS_COL, project.id);
      if (res.role === 'SISWA') {
        await updateDoc(projRef, {
          studentEmails: res.project.studentEmails,
          _lastJoinCode: cleanCode,
        });
      } else {
        const patch: Record<string, unknown> = {
          advisorEmails: res.project.advisorEmails,
          _lastJoinCode: cleanCode,
        };
        if (res.project.metadata.advisor2Email !== project.metadata.advisor2Email) {
          patch['metadata.advisor2Email'] = res.project.metadata.advisor2Email;
        }
        await updateDoc(projRef, patch);
      }

      try {
        window.localStorage.setItem(ACTIVE_KEY, res.project.id);
      } catch {
        // ignore
      }
      return res;
    } catch (err) {
      return {
        ok: false,
        error: formatFirestoreError('Gagal memverifikasi kode proyek', err).message,
      };
    }
  }

  async exportProjectJson(project: KtiProject): Promise<string> {
    return JSON.stringify(project, null, 2);
  }

  async importProjectJson(json: string): Promise<KtiProject> {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      throw new Error('Berkas JSON tidak dapat dibaca.');
    }
    const project = validateProject(parsed);
    await this.saveProject(project);
    return project;
  }
}

/* ------------------------------------------------------------------ */
/* Adapter factory — the ONLY place that decides the backend.          */
/* ------------------------------------------------------------------ */

let adapter: StorageAdapter | null = null;

export function getStorageAdapter(): StorageAdapter {
  if (!adapter) {
    adapter = isFirebaseConfigured && db ? new FirestoreAdapter(db) : new LocalStorageAdapter();
  }
  return adapter;
}
