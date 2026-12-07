import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { createDefaultProject } from '../data/defaultProject';
import { auth, isFirebaseConfigured, signInWithGoogle, signOutUser } from '../services/firebase';
import {
  COORDINATOR_EMAILS,
  FirestoreDocumentSizeError,
  getStorageAdapter,
  joinByCode,
  normEmail,
  pickActiveProject,
  resolveUserRole,
  StorageQuotaError,
  type JoinCodeResult,
  type ResolvedUserRole,
  type UserRoleKind,
} from '../services/storage';
import type { KtiProject } from '../types/kti';
import { normalizeNumbering } from '../utils/numbering';
import { pruneAttachments } from './projectOps';

export type Role = UserRoleKind;
export type AccountPreset = 'KOORDINATOR' | 'PEMBIMBING_1' | 'PEMBIMBING_2' | 'SISWA' | 'UNREGISTERED' | 'CUSTOM';
export type SaveState = 'idle' | 'saving' | 'saved' | 'error';
export type AuthState = 'loading' | 'signed_out' | 'signed_in' | 'demo';

export interface AuthUserInfo {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
}

export interface SessionCtx {
  isCloudMode: boolean;
  authState: AuthState;
  authUser: AuthUserInfo | null;
  authError: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  loadingProjects: boolean;
  projects: KtiProject[];
  project: KtiProject | null;
  coordinatorEmails: string[];
  isCoordinator: boolean;
  selectProject: (projectId: string) => void;
  refreshProjects: () => Promise<void>;
  createNewProject: (withSamples: boolean) => Promise<KtiProject>;
  deleteProject: (projectId: string) => Promise<void>;
  update: (fn: (p: KtiProject) => KtiProject) => void;
  replaceProject: (p: KtiProject) => void;
  saveState: SaveState;
  saveError: string | null;
  /** Non-destructive Indonesian warning when serialized payload is in [850 KB, 980 KB]. */
  saveWarning: string | null;
  /** Last known serialized project size in KB (from save attempt). */
  docSizeKb: number | null;
  /** Non-destructive Indonesian notice when Firestore real-time sync encounters an error. */
  syncNotice: string | null;
  dismissSyncNotice: () => void;
  /** Reports local typing/edit activity on a section to protect it from mid-keystroke remote overwrites. */
  notifyLocalKeystroke: (sectionId: string) => void;
  /** Reports which section editor currently has focus (null on blur). */
  setActiveEditingSection: (sectionId: string | null) => void;
  role: Role;
  resolvedRole: ResolvedUserRole;
  activeEmail: string;
  accountPreset: AccountPreset;
  setAccountPreset: (preset: AccountPreset) => void;
  setCustomAccount: (email: string) => void;
  joinWithCode: (email: string, code: string) => Promise<JoinCodeResult>;
  /** Incremented when the project is replaced wholesale (import / reset / switch) so editors reload. */
  epoch: number;
}

export interface ProjectCtx extends SessionCtx {
  project: KtiProject;
}

const Ctx = createContext<SessionCtx | null>(null);
const PRESET_KEY = 'myktibox:simPreset';
const CUSTOM_EMAIL_KEY = 'myktibox:simCustomEmail';
const ACTIVE_PROJECT_KEY = 'myktibox:activeProjectId';
const AUTOSAVE_DEBOUNCE_MS = 1200;
const TYPING_GUARD_MS = 2000;

const VALID_PRESETS: AccountPreset[] = ['KOORDINATOR', 'PEMBIMBING_1', 'PEMBIMBING_2', 'SISWA', 'UNREGISTERED', 'CUSTOM'];

function loadInitialPreset(): AccountPreset {
  const saved = localStorage.getItem(PRESET_KEY) as AccountPreset | null;
  if (saved && VALID_PRESETS.includes(saved)) return saved;
  return 'SISWA';
}

function emailForPreset(preset: AccountPreset, customEmail: string, project: KtiProject | null): string {
  const m = project?.metadata;
  switch (preset) {
    case 'KOORDINATOR':
      return COORDINATOR_EMAILS[0];
    case 'PEMBIMBING_1':
      return m?.advisor1Email || project?.advisorEmails[0] || 'pembimbing1@aliflaammiim.sch.id';
    case 'PEMBIMBING_2':
      return m?.advisor2Email || project?.advisorEmails.find((e) => e !== m?.advisor1Email) || 'pembimbing2@aliflaammiim.sch.id';
    case 'SISWA':
      return project?.studentEmails[0] || m?.authors.find((a) => a.email)?.email || 'ahmad.fauzan@aliflaammiim.sch.id';
    case 'UNREGISTERED':
      return 'tamu.baru@aliflaammiim.sch.id';
    case 'CUSTOM':
      return customEmail.trim().toLowerCase() || 'tamu.baru@aliflaammiim.sch.id';
  }
}

function toAuthUserInfo(u: User): AuthUserInfo {
  return {
    uid: u.uid,
    email: normEmail(u.email || ''),
    displayName: u.displayName || u.email || 'Pengguna',
    photoURL: u.photoURL || null,
  };
}

const FALLBACK_UNREGISTERED_ROLE: ResolvedUserRole = {
  email: '',
  role: 'UNREGISTERED',
  displayName: 'Tamu',
  badge: 'Belum Terdaftar',
  canEditContent: false,
  canReview: false,
  canEditMetadata: false,
};

export function ProjectProvider({ children }: { children: ReactNode }) {
  const adapter = getStorageAdapter();
  const isCloudMode = isFirebaseConfigured;

  const [authState, setAuthState] = useState<AuthState>(isCloudMode ? 'loading' : 'demo');
  const [authUser, setAuthUser] = useState<AuthUserInfo | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [coordinatorEmails, setCoordinatorEmails] = useState<string[]>(COORDINATOR_EMAILS);
  const [loadingProjects, setLoadingProjects] = useState<boolean>(true);
  const [projects, setProjects] = useState<KtiProject[]>([]);
  const [project, setProject] = useState<KtiProject | null>(null);

  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveWarning, setSaveWarning] = useState<string | null>(null);
  const [docSizeKb, setDocSizeKb] = useState<number | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [epoch, setEpoch] = useState(0);

  // Demo-mode-only account simulator state
  const [accountPreset, setAccountPresetState] = useState<AccountPreset>(loadInitialPreset);
  const [customEmail, setCustomEmailState] = useState<string>(() => localStorage.getItem(CUSTOM_EMAIL_KEY) || '');

  // Track whether the current `project` state has local unsaved edits.
  const dirtyRef = useRef(false);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const projectRef = useRef(project);
  projectRef.current = project;

  // Same-section concurrent edit protection state
  const lastLocalKeystrokeRef = useRef<number>(0);
  const editingSectionIdRef = useRef<string | null>(null);
  const lastTypedSectionIdRef = useRef<string | null>(null);
  const pendingRemoteSectionRef = useRef<{
    projectId: string;
    sectionId: string;
    section: KtiProject['sections'][number];
  } | null>(null);
  const pendingFlushTimerRef = useRef<number | undefined>(undefined);

  const dismissSyncNotice = useCallback(() => {
    setSyncNotice(null);
  }, []);

  const schedulePendingRemoteFlush = useCallback(() => {
    if (pendingFlushTimerRef.current !== undefined) {
      window.clearTimeout(pendingFlushTimerRef.current);
      pendingFlushTimerRef.current = undefined;
    }
    if (!pendingRemoteSectionRef.current) return;

    const elapsed = Date.now() - lastLocalKeystrokeRef.current;
    const waitMs = Math.max(50, TYPING_GUARD_MS - elapsed);

    pendingFlushTimerRef.current = window.setTimeout(() => {
      pendingFlushTimerRef.current = undefined;
      const queued = pendingRemoteSectionRef.current;
      if (!queued) return;

      // Still within active typing guard window — reschedule.
      if (Date.now() - lastLocalKeystrokeRef.current < TYPING_GUARD_MS) {
        schedulePendingRemoteFlush();
        return;
      }

      // Do not clobber freshly typed local edits that have not flushed to Firestore yet.
      if (dirtyRef.current) {
        pendingFlushTimerRef.current = window.setTimeout(() => {
          pendingFlushTimerRef.current = undefined;
          schedulePendingRemoteFlush();
        }, 800);
        return;
      }

      pendingRemoteSectionRef.current = null;

      setProject((prev) => {
        if (!prev || prev.id !== queued.projectId) return prev;
        const localSec = prev.sections.find((s) => s.id === queued.sectionId);
        if (!localSec) return prev;
        if (localSec.contentHtml === queued.section.contentHtml) return prev;
        // Preserve freshly saved local edit if its timestamp is strictly newer than the buffered remote update.
        if (localSec.updatedAt && queued.section.updatedAt && localSec.updatedAt > queued.section.updatedAt) {
          return prev;
        }
        const merged = normalizeNumbering({
          ...prev,
          sections: prev.sections.map((s) => (s.id === queued.sectionId ? queued.section : s)),
        });
        setProjects((list) => list.map((item) => (item.id === merged.id ? merged : item)));
        return merged;
      });
    }, waitMs);
  }, []);

  const notifyLocalKeystroke = useCallback(
    (sectionId: string) => {
      lastLocalKeystrokeRef.current = Date.now();
      editingSectionIdRef.current = sectionId;
      lastTypedSectionIdRef.current = sectionId;
      if (pendingRemoteSectionRef.current?.sectionId === sectionId) {
        schedulePendingRemoteFlush();
      }
    },
    [schedulePendingRemoteFlush],
  );

  const setActiveEditingSection = useCallback((sectionId: string | null) => {
    editingSectionIdRef.current = sectionId;
  }, []);

  // Load projects for a given cloud user email.
  const loadCloudProjects = useCallback(
    async (email: string) => {
      setLoadingProjects(true);
      try {
        const coords = await adapter.getCoordinatorEmails();
        setCoordinatorEmails(coords);
        const list = await adapter.listProjectsForUser(email, coords);
        const normalized = list.map((p) => normalizeNumbering(pruneAttachments(p)));
        setProjects(normalized);
        setSaveError(null);
        setSaveWarning(null);
        setSyncNotice(null);
        setDocSizeKb(null);

        const chosen = pickActiveProject(normalized);
        dirtyRef.current = false;
        pendingRemoteSectionRef.current = null;
        setProject(chosen);
        if (chosen) {
          setEpoch((e) => e + 1);
        }
      } catch (err) {
        console.error('[ProjectContext] Gagal memuat daftar proyek:', err);
        setSaveError(
          err instanceof Error
            ? err.message
            : `Gagal memuat proyek dari cloud: ${String(err)}`,
        );
      } finally {
        setLoadingProjects(false);
      }
    },
    [adapter],
  );

  // Subscribe to Firebase Auth (cloud mode) OR load local project (demo mode).
  useEffect(() => {
    if (!isCloudMode || !auth) {
      let cancelled = false;
      setAuthState('demo');
      setLoadingProjects(true);
      Promise.all([adapter.getProject(), adapter.listProjectsForUser('')])
        .then(([p, all]) => {
          if (cancelled) return;
          const normalizedAll = all.map((item) => normalizeNumbering(pruneAttachments(item)));
          const initial = p
            ? normalizeNumbering(pruneAttachments(p))
            : normalizedAll[0] ?? createDefaultProject(true);
          const merged = [initial, ...normalizedAll.filter((item) => item.id !== initial.id)];
          dirtyRef.current = !p && normalizedAll.length === 0;
          setProjects(merged);
          setProject(initial);
          setLoadingProjects(false);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          console.error('[ProjectContext] Gagal memuat proyek lokal:', err);
          const fallback = normalizeNumbering(createDefaultProject(true));
          dirtyRef.current = false;
          setProjects([fallback]);
          setProject(fallback);
          setSaveError(`Gagal membaca penyimpanan lokal: ${(err as Error)?.message || String(err)}`);
          setLoadingProjects(false);
        });
      return () => {
        cancelled = true;
      };
    }

    const unsub = onAuthStateChanged(
      auth,
      (user) => {
        if (!user) {
          setAuthUser(null);
          setAuthState('signed_out');
          setProjects([]);
          dirtyRef.current = false;
          pendingRemoteSectionRef.current = null;
          setProject(null);
          setSaveWarning(null);
          setSyncNotice(null);
          setDocSizeKb(null);
          setLoadingProjects(false);
          return;
        }
        const info = toAuthUserInfo(user);
        setAuthUser(info);
        setAuthError(null);
        setAuthState('signed_in');
        void loadCloudProjects(info.email);
      },
      (err) => {
        console.error('[ProjectContext] Kesalahan autentikasi Firebase:', err);
        setAuthError(`Gagal memverifikasi status masuk Google: ${err?.message || String(err)}`);
        setLoadingProjects(false);
      },
    );
    return unsub;
  }, [isCloudMode, adapter, loadCloudProjects]);

  // Real-time Firestore subscription for active project with same-section concurrent edit protection.
  const activeProjectId = project?.id ?? null;
  useEffect(() => {
    if (!isCloudMode || authState !== 'signed_in' || !activeProjectId) return;

    pendingRemoteSectionRef.current = null;
    if (pendingFlushTimerRef.current !== undefined) {
      window.clearTimeout(pendingFlushTimerRef.current);
      pendingFlushTimerRef.current = undefined;
    }

    const unsub = adapter.subscribeProject(
      activeProjectId,
      (remoteRaw, meta) => {
        // Ignore echoes of our own unacknowledged local writes.
        if (meta.hasPendingWrites) return;

        setSyncNotice(null);
        const remote = normalizeNumbering(pruneAttachments(remoteRaw));

        const now = Date.now();
        const isActivelyTyping = now - lastLocalKeystrokeRef.current < TYPING_GUARD_MS;
        const protectedSectionId = editingSectionIdRef.current ?? lastTypedSectionIdRef.current;

        setProject((prev) => {
          if (!prev || prev.id !== remote.id) return prev;

          const shouldProtectSection = Boolean(
            protectedSectionId &&
              (isActivelyTyping || dirtyRef.current) &&
              prev.sections.some((s) => s.id === protectedSectionId),
          );

          if (!shouldProtectSection) {
            setProjects((list) => list.map((item) => (item.id === remote.id ? remote : item)));
            return remote;
          }

          const localProtected = prev.sections.find((s) => s.id === protectedSectionId)!;
          const remoteProtected = remote.sections.find((s) => s.id === protectedSectionId);

          // Apply remote updates to all OTHER sections, metadata, bibliography, and revisions immediately.
          // Merge attachments so unsaved local attachments in the protected section are not dropped.
          const mergedSections = remote.sections.map((s) =>
            s.id === protectedSectionId ? localProtected : s,
          );
          const mergedAttachments = { ...remote.attachments, ...prev.attachments };
          const merged = normalizeNumbering({
            ...remote,
            sections: mergedSections,
            attachments: mergedAttachments,
          });

          // Buffer remote contentHtml for the active section until typing pauses (>= 2000ms).
          if (remoteProtected && remoteProtected.contentHtml !== localProtected.contentHtml) {
            pendingRemoteSectionRef.current = {
              projectId: remote.id,
              sectionId: protectedSectionId!,
              section: remoteProtected,
            };
            schedulePendingRemoteFlush();
          }

          setProjects((list) => list.map((item) => (item.id === merged.id ? merged : item)));
          return merged;
        });
      },
      (err) => {
        setSyncNotice(err.message);
      },
    );

    return () => {
      unsub();
      if (pendingFlushTimerRef.current !== undefined) {
        window.clearTimeout(pendingFlushTimerRef.current);
        pendingFlushTimerRef.current = undefined;
      }
    };
  }, [isCloudMode, authState, activeProjectId, adapter, schedulePendingRemoteFlush]);

  // Debounced autosave (1200ms) through StorageAdapter whenever `dirtyRef` is true.
  useEffect(() => {
    if (!project || !dirtyRef.current) return;
    setSaveState('saving');
    const t = window.setTimeout(() => {
      adapter
        .saveProject(project)
        .then((res) => {
          dirtyRef.current = false;
          setSaveState('saved');
          setSaveError(null);
          setSaveWarning(res.sizeWarning);
          setDocSizeKb(res.sizeKb);
          if (pendingRemoteSectionRef.current) {
            schedulePendingRemoteFlush();
          }
        })
        .catch((err: unknown) => {
          setSaveState('error');
          if (err instanceof FirestoreDocumentSizeError) {
            setSaveWarning(null);
            setDocSizeKb(err.sizeKb);
            setSaveError(err.message);
          } else if (err instanceof StorageQuotaError) {
            setSaveError(err.message);
          } else {
            setSaveError(
              err instanceof Error
                ? err.message
                : `Gagal menyimpan: ${String(err)}`,
            );
          }
        });
    }, AUTOSAVE_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [project, adapter, schedulePendingRemoteFlush]);

  const signIn = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = (err as Error)?.message || 'Gagal masuk dengan Google.';
      setAuthError(msg);
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    try {
      await signOutUser();
    } catch (err) {
      const msg = (err as Error)?.message || 'Gagal keluar dari akun Google.';
      setAuthError(msg);
    }
  }, []);

  const refreshProjects = useCallback(async () => {
    if (isCloudMode && authUser?.email) {
      await loadCloudProjects(authUser.email);
    }
  }, [isCloudMode, authUser, loadCloudProjects]);

  const selectProject = useCallback(
    (projectId: string) => {
      const target = projects.find((p) => p.id === projectId);
      if (!target) return;
      dirtyRef.current = false;
      pendingRemoteSectionRef.current = null;
      setProject(target);
      setSaveState('idle');
      setSaveError(null);
      setSaveWarning(null);
      setSyncNotice(null);
      setDocSizeKb(null);
      setEpoch((e) => e + 1);
      try {
        localStorage.setItem(ACTIVE_PROJECT_KEY, target.id);
      } catch {
        // ignore
      }
    },
    [projects],
  );

  const update = useCallback((fn: (p: KtiProject) => KtiProject) => {
    dirtyRef.current = true;
    setProject((prev) => {
      if (!prev) return prev;
      const rawNext = fn(prev);
      const next = rawNext === prev ? prev : { ...rawNext, updatedAt: new Date().toISOString() };
      // Detect local section content edit as a belt-and-suspenders guard alongside notifyLocalKeystroke.
      for (const nextSec of next.sections) {
        const prevSec = prev.sections.find((s) => s.id === nextSec.id);
        if (prevSec && prevSec.contentHtml !== nextSec.contentHtml) {
          lastLocalKeystrokeRef.current = Date.now();
          lastTypedSectionIdRef.current = nextSec.id;
          break;
        }
      }
      setProjects((list) => list.map((item) => (item.id === next.id ? next : item)));
      return next;
    });
  }, []);

  const replaceProject = useCallback(
    (raw: KtiProject) => {
      let next = normalizeNumbering(pruneAttachments(raw));
      if (isCloudMode && authUser?.email) {
        const email = normEmail(authUser.email);
        const isCoord = coordinatorEmails.includes(email);
        const isMember =
          next.studentEmails.map(normEmail).includes(email) ||
          next.advisorEmails.map(normEmail).includes(email);
        if (!isCoord && !isMember) {
          next = {
            ...next,
            studentEmails: Array.from(new Set([...next.studentEmails.map(normEmail), email])),
          };
        }
      }
      dirtyRef.current = true;
      setProject(next);
      setProjects((list) => {
        const exists = list.some((item) => item.id === next.id);
        return exists ? list.map((item) => (item.id === next.id ? next : item)) : [next, ...list];
      });
      setEpoch((e) => e + 1);
    },
    [isCloudMode, authUser, coordinatorEmails],
  );

  const createNewProject = useCallback(
    async (withSamples: boolean): Promise<KtiProject> => {
      let fresh = createDefaultProject(withSamples);
      if (isCloudMode && authUser?.email) {
        const email = normEmail(authUser.email);
        const isCoord = coordinatorEmails.includes(email);
        if (!isCoord) {
          const authors = fresh.metadata.authors.map((a, idx) =>
            idx === 0
              ? { ...a, name: authUser.displayName || a.name, email }
              : a,
          );
          fresh = {
            ...fresh,
            metadata: { ...fresh.metadata, authors },
            studentEmails: Array.from(new Set([email, ...fresh.studentEmails.map(normEmail)])),
          };
        }
      }
      fresh = normalizeNumbering(pruneAttachments(fresh));
      const res = await adapter.saveProject(fresh);
      dirtyRef.current = false;
      pendingRemoteSectionRef.current = null;
      setProject(fresh);
      setProjects((list) => [fresh, ...list.filter((item) => item.id !== fresh.id)]);
      setSaveState('saved');
      setSaveError(null);
      setSaveWarning(res.sizeWarning);
      setDocSizeKb(res.sizeKb);
      setSyncNotice(null);
      setEpoch((e) => e + 1);
      return fresh;
    },
    [isCloudMode, authUser, coordinatorEmails, adapter],
  );

  const deleteProject = useCallback(
    async (projectId: string): Promise<void> => {
      await adapter.deleteProject(projectId);
      const nextList = projectsRef.current.filter((item) => item.id !== projectId);
      setProjects(nextList);
      if (projectRef.current?.id === projectId) {
        const nextActive = nextList[0] ?? null;
        dirtyRef.current = false;
        pendingRemoteSectionRef.current = null;
        setProject(nextActive);
        setSaveState('idle');
        setSaveError(null);
        setSaveWarning(null);
        setSyncNotice(null);
        setDocSizeKb(null);
        setEpoch((e) => e + 1);
        try {
          if (nextActive) localStorage.setItem(ACTIVE_PROJECT_KEY, nextActive.id);
          else localStorage.removeItem(ACTIVE_PROJECT_KEY);
        } catch {
          // ignore
        }
      }
    },
    [adapter],
  );

  const setAccountPreset = useCallback((preset: AccountPreset) => {
    localStorage.setItem(PRESET_KEY, preset);
    setAccountPresetState(preset);
  }, []);

  const setCustomAccount = useCallback((email: string) => {
    const clean = email.trim().toLowerCase();
    localStorage.setItem(CUSTOM_EMAIL_KEY, clean);
    localStorage.setItem(PRESET_KEY, 'CUSTOM');
    setCustomEmailState(clean);
    setAccountPresetState('CUSTOM');
  }, []);

  const joinWithCode = useCallback(
    async (email: string, code: string): Promise<JoinCodeResult> => {
      const targetEmail = isCloudMode && authUser?.email ? authUser.email : email;
      if (isCloudMode) {
        try {
          const res = await adapter.joinProjectByCode(targetEmail, code);
          if (res.ok && res.project) {
            const norm = normalizeNumbering(pruneAttachments(res.project));
            dirtyRef.current = false;
            setProjects((list) => {
              const exists = list.some((p) => p.id === norm.id);
              return exists ? list.map((p) => (p.id === norm.id ? norm : p)) : [norm, ...list];
            });
            setProject(norm);
            setEpoch((e) => e + 1);
          }
          return res;
        } catch (err) {
          return {
            ok: false,
            error: `Gagal bergabung ke proyek: ${(err as Error)?.message || String(err)}`,
          };
        }
      }

      if (!project) return { ok: false, error: 'Proyek belum dimuat.' };
      const res = joinByCode(targetEmail, code, project);
      if (res.ok && res.project) {
        dirtyRef.current = true;
        setProject(res.project);
        setProjects((list) => list.map((p) => (p.id === res.project!.id ? res.project! : p)));
        const clean = targetEmail.trim().toLowerCase();
        localStorage.setItem(CUSTOM_EMAIL_KEY, clean);
        localStorage.setItem(PRESET_KEY, 'CUSTOM');
        setCustomEmailState(clean);
        setAccountPresetState('CUSTOM');
      }
      return res;
    },
    [isCloudMode, authUser, adapter, project],
  );

  const value = useMemo<SessionCtx>(() => {
    const activeEmail = isCloudMode
      ? authUser?.email || ''
      : emailForPreset(accountPreset, customEmail, project);
    const isCoordinator = Boolean(activeEmail && coordinatorEmails.includes(normEmail(activeEmail)));
    const resolvedRole = project
      ? resolveUserRole(activeEmail, project, coordinatorEmails)
      : isCoordinator
        ? {
            email: normEmail(activeEmail),
            role: 'KOORDINATOR' as const,
            displayName: authUser?.displayName || 'Koordinator KTI',
            badge: 'Koordinator KTI',
            canEditContent: true,
            canReview: true,
            canEditMetadata: true,
          }
        : {
            ...FALLBACK_UNREGISTERED_ROLE,
            email: normEmail(activeEmail),
            displayName: authUser?.displayName || activeEmail || 'Tamu',
          };

    return {
      isCloudMode,
      authState,
      authUser,
      authError,
      signIn,
      signOut,
      loadingProjects,
      projects,
      project,
      coordinatorEmails,
      isCoordinator,
      selectProject,
      refreshProjects,
      createNewProject,
      deleteProject,
      update,
      replaceProject,
      saveState,
      saveError,
      saveWarning,
      docSizeKb,
      syncNotice,
      dismissSyncNotice,
      notifyLocalKeystroke,
      setActiveEditingSection,
      role: resolvedRole.role,
      resolvedRole,
      activeEmail,
      accountPreset,
      setAccountPreset,
      setCustomAccount,
      joinWithCode,
      epoch,
    };
  }, [
    isCloudMode,
    authState,
    authUser,
    authError,
    signIn,
    signOut,
    loadingProjects,
    projects,
    project,
    coordinatorEmails,
    selectProject,
    refreshProjects,
    createNewProject,
    deleteProject,
    update,
    replaceProject,
    saveState,
    saveError,
    saveWarning,
    docSizeKb,
    syncNotice,
    dismissSyncNotice,
    notifyLocalKeystroke,
    setActiveEditingSection,
    accountPreset,
    customEmail,
    setAccountPreset,
    setCustomAccount,
    joinWithCode,
    epoch,
  ]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside <ProjectProvider>');
  return v;
}

export function useProject(): ProjectCtx {
  const v = useSession();
  if (!v.project) throw new Error('useProject requires an active project');
  return v as ProjectCtx;
}

export function editorLabel(resolved: ResolvedUserRole): string {
  return resolved.displayName || resolved.badge;
}
