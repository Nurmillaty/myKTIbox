import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ProjectProvider, editorLabel, useProject, type AccountPreset } from './state/ProjectContext';
import { ToastProvider, Button, Field, inputCls, useToast, Modal } from './components/ui';
import AuthGate from './components/AuthGate';
import GroupSwitcherDrawer from './components/GroupSwitcherDrawer';
import SectionTree from './components/SectionTree';
import SectionEditor from './components/SectionEditor';
import AbstractEditor from './components/AbstractEditor';
import AutoSectionView from './components/AutoSectionView';
import MetadataDrawer from './components/MetadataDrawer';
import LibraryDrawer from './components/LibraryDrawer';
import RevisionDrawer from './components/RevisionDrawer';
import FindReplaceDrawer from './components/FindReplaceDrawer';
import ImportDocxModal, { type DocxImportPlan } from './components/ImportDocxModal';
import ReadinessAuditModal, { auditProjectReadiness } from './components/ReadinessAuditModal';
import QuickStartModal from './components/QuickStartModal';
import PreviewPane, { A4Page } from './components/PreviewPane';
import { compileTwoPass, type CompileResult, type CompiledPage } from './compiler/paginate';
import { getStorageAdapter } from './services/storage';
import { applyDocxImport, pruneAttachments, type DocxApplyEntry } from './state/projectOps';
import { exportProjectToDocx } from './utils/exportDocx';
import { parseDocxForKti, type DocxImportResult } from './utils/importDocx';
import { clearAllEditorHistory } from './hooks/useEditorHistory';
import { type FindHighlightTarget } from './utils/findReplace';
import { downloadText } from './utils/html';
import { isAutoSection, sectionKind, visibleSections } from './utils/tree';

type View = 'edit' | 'split' | 'preview';

const ACCOUNT_OPTIONS: { value: Exclude<AccountPreset, 'CUSTOM'>; label: string }[] = [
  { value: 'KOORDINATOR', label: 'Koordinator KTI' },
  { value: 'PEMBIMBING_1', label: 'Pembimbing 1' },
  { value: 'PEMBIMBING_2', label: 'Pembimbing 2' },
  { value: 'SISWA', label: 'Siswa' },
  { value: 'UNREGISTERED', label: 'Belum Terdaftar / Gabung Kode' },
];

function badgeTone(badge: string): string {
  if (badge === 'Koordinator KTI') return 'bg-coffee text-paper border-coffee';
  if (badge === 'Pembimbing 1') return 'bg-yellow-300 text-yellow-950 border-yellow-400';
  if (badge === 'Pembimbing 2') return 'bg-indigo-100 text-indigo-900 border-indigo-300';
  if (badge === 'Siswa') return 'bg-emerald-100 text-emerald-900 border-emerald-300';
  return 'bg-stone-200 text-stone-700 border-stone-300';
}

function Studio() {
  const {
    isCloudMode,
    authUser,
    signOut,
    project,
    projects,
    isCoordinator,
    saveState,
    saveError,
    saveWarning,
    docSizeKb,
    syncNotice,
    dismissSyncNotice,
    notifyLocalKeystroke,
    role,
    resolvedRole,
    activeEmail,
    accountPreset,
    setAccountPreset,
    joinWithCode,
    createNewProject,
    replaceProject,
    update,
    epoch,
  } = useProject();
  const toast = useToast();
  const [selectedId, setSelectedId] = useState('bab-1-1');
  const [isDesktop, setIsDesktop] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));
  const [view, setView] = useState<View>(() => (typeof window !== 'undefined' && window.innerWidth >= 1024 ? 'split' : 'edit'));
  const [splitPct, setSplitPct] = useState(50);
  const splitWrapRef = useRef<HTMLDivElement>(null);
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const draggingSplit = useRef(false);
  const [treeOpen, setTreeOpen] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [metaOpen, setMetaOpen] = useState(false);
  const [libOpen, setLibOpen] = useState(false);
  const [revOpen, setRevOpen] = useState(false);
  const [revFocus, setRevFocus] = useState<string | null>(null);
  const [editorFocusRev, setEditorFocusRev] = useState<{ id: string; nonce: number } | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findFocusNonce, setFindFocusNonce] = useState(0);
  const [findShowReplace, setFindShowReplace] = useState(false);
  const [findTarget, setFindTarget] = useState<FindHighlightTarget | null>(null);
  const [editorReadOnly, setEditorReadOnly] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [newOpen, setNewOpen] = useState(false);

  // Join-by-code modal state
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinEmail, setJoinEmail] = useState('anggota.baru@aliflaammiim.sch.id');
  const [joinCode, setJoinCode] = useState('');
  const [joinErr, setJoinErr] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);

  const [result, setResult] = useState<CompileResult | null>(null);
  const [compiling, setCompiling] = useState(false);
  const [exportingDocx, setExportingDocx] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [printPages, setPrintPages] = useState<CompiledPage[] | null>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const compileSeq = useRef(0);
  const importRef = useRef<HTMLInputElement>(null);
  const docxImportRef = useRef<HTMLInputElement>(null);
  const [docxImportResult, setDocxImportResult] = useState<DocxImportResult | null>(null);
  const [parsingDocx, setParsingDocx] = useState(false);
  const [importNonce, setImportNonce] = useState(0);

  const visible = visibleSections(project);
  const section = visible.find((s) => s.id === selectedId) || visible.find((s) => s.id === 'bab-1') || visible[0];
  const openRevs = project.revisions.filter((r) => !r.resolved).length;
  const auditReport = useMemo(() => auditProjectReadiness(project), [project]);
  const showGroupSwitcher = projects.length > 1 || isCoordinator;
  const effectiveView: View = view === 'split' && !isDesktop ? 'edit' : view;
  const showPreview = effectiveView === 'preview' || effectiveView === 'split';

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const startDragSplit = (e: React.MouseEvent) => {
    e.preventDefault();
    draggingSplit.current = true;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    const onMove = (ev: MouseEvent) => {
      if (!draggingSplit.current || !splitWrapRef.current) return;
      const rect = splitWrapRef.current.getBoundingClientRect();
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      setSplitPct(Math.min(70, Math.max(30, pct)));
    };
    const onUp = () => {
      draggingSplit.current = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  /* ---------- Two-pass compile & exports ---------- */

  const flushEditor = async () => {
    (document.activeElement as HTMLElement | null)?.blur?.();
    await new Promise((r) => window.setTimeout(r, 60));
  };

  const compile = useCallback(async (): Promise<CompileResult | null> => {
    const host = measureRef.current;
    if (!host) return null;
    const seq = ++compileSeq.current;
    setCompiling(true);
    setCompileError(null);
    try {
      const res = await compileTwoPass(projectRef.current, host);
      if (seq === compileSeq.current) setResult(res);
      return res;
    } catch (e) {
      console.error(e);
      setCompileError(`Penyusunan gagal: ${(e as Error).message}`);
      return null;
    } finally {
      if (seq === compileSeq.current) setCompiling(false);
    }
  }, []);

  // Live preview: recompile (450ms debounced) whenever the project changes in Split or Preview mode.
  useEffect(() => {
    if (!showPreview) return;
    const t = window.setTimeout(() => compile(), result ? 450 : 50);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, showPreview, compile]);

  // Reset compiled preview and per-section undo history when switching projects or importing
  useEffect(() => {
    setResult(null);
    clearAllEditorHistory();
  }, [project.id, epoch]);

  const openFind = useCallback((preferReplace = false) => {
    setFindShowReplace(preferReplace);
    setFindOpen(true);
    setFindFocusNonce((n) => n + 1);
  }, []);

  // Global Ctrl+F / Cmd+F and Ctrl+H shortcuts for Find & Replace
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'f' && !e.shiftKey) {
        e.preventDefault();
        openFind(false);
      } else if (key === 'h' && !e.shiftKey) {
        e.preventDefault();
        openFind(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openFind]);

  // Surface toast once when a new size warning or save error (e.g. >980 KB block) occurs.
  const lastToastedWarningRef = useRef<string | null>(null);
  useEffect(() => {
    if (saveWarning && saveWarning !== lastToastedWarningRef.current) {
      lastToastedWarningRef.current = saveWarning;
      toast(saveWarning);
    } else if (!saveWarning) {
      lastToastedWarningRef.current = null;
    }
  }, [saveWarning, toast]);

  const lastToastedErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (saveError && saveError !== lastToastedErrorRef.current) {
      lastToastedErrorRef.current = saveError;
      toast(saveError);
    } else if (!saveError) {
      lastToastedErrorRef.current = null;
    }
  }, [saveError, toast]);

  const print = async () => {
    toast('Tips Cetak PDF: Pilih ukuran kertas A4, atur Margin ke Tidak Ada (None), dan matikan Header & Footer browser.', 5500);
    await flushEditor();
    const res = await compile();
    if (!res) return;
    setPrintPages(res.pages);
  };

  const exportDocx = async () => {
    if (exportingDocx) return;
    setExportingDocx(true);
    try {
      await flushEditor();
      const compiled = await compile();
      const filename = await exportProjectToDocx(projectRef.current, compiled ?? undefined);
      toast(`Berkas ${filename} berhasil diunduh`);
    } catch (e) {
      console.error(e);
      toast(`Ekspor .docx gagal: ${(e as Error).message}`);
    } finally {
      setExportingDocx(false);
    }
  };

  useEffect(() => {
    if (!printPages) return;
    const root = document.getElementById('print-root')!;
    const imgs = Array.from(root.querySelectorAll('img'));
    let cancelled = false;
    let printTimer: number | undefined;
    let cleanupTimer: number | undefined;
    const done = () => setPrintPages(null);
    Promise.all(imgs.map((i) => (i.complete ? null : new Promise((r) => i.addEventListener('load', r, { once: true }))))).then(() => {
      if (cancelled) return;
      printTimer = window.setTimeout(() => {
        if (cancelled) return;
        window.addEventListener('afterprint', done, { once: true });
        window.print();
        cleanupTimer = window.setTimeout(() => window.removeEventListener('afterprint', done), 60000);
      }, 300);
    });
    return () => {
      cancelled = true;
      if (printTimer !== undefined) window.clearTimeout(printTimer);
      if (cleanupTimer !== undefined) window.clearTimeout(cleanupTimer);
      window.removeEventListener('afterprint', done);
    };
  }, [printPages]);

  /* ---------- Account Simulator (Demo fallback only) & Join-by-code ---------- */

  const handlePresetChange = (next: string) => {
    const preset = next as AccountPreset;
    setAccountPreset(preset);
    if (preset === 'UNREGISTERED') {
      setJoinErr(null);
      setJoinOpen(true);
    }
  };

  const submitJoinCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setJoinErr(null);
    setJoining(true);
    try {
      const targetEmail = isCloudMode && authUser?.email ? authUser.email : joinEmail;
      const res = await joinWithCode(targetEmail, joinCode);
      if (!res.ok) {
        setJoinErr(res.error || 'Gagal bergabung.');
        return;
      }
      setJoinOpen(false);
      setJoinCode('');
      setSelectedId('bab-1-1');
      toast(res.message || 'Berhasil bergabung ke proyek');
    } finally {
      setJoining(false);
    }
  };

  /* ---------- Navigation ---------- */

  const select = (id: string) => {
    setSelectedId(id);
    if (view === 'preview') setView('edit');
    setTreeOpen(false);
    if (effectiveView !== 'split') window.scrollTo({ top: 0 });
  };

  const goToRevision = (sectionId: string, revId: string) => {
    setRevOpen(false);
    select(sectionId);
    setEditorFocusRev({ id: revId, nonce: Date.now() });
  };

  const openRevisions = (revId?: string) => {
    setRevFocus(revId || null);
    setRevOpen(true);
  };

  /* ---------- Import / export JSON ---------- */

  const exportJson = async () => {
    await flushEditor();
    const json = await getStorageAdapter().exportProjectJson(pruneAttachments(projectRef.current));
    const slug = (project.metadata.title || 'kti').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    downloadText(`myktibox-${slug}.json`, json);
    toast('Proyek diekspor ke JSON');
  };

  const importJson = async (file?: File) => {
    if (!file) return;
    try {
      const p = await getStorageAdapter().importProjectJson(await file.text());
      replaceProject(p);
      setResult(null);
      setSelectedId('bab-1-1');
      toast('Proyek berhasil diimpor');
    } catch (e) {
      toast(`Impor gagal: ${(e as Error).message}`);
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  const handleDocxFileSelect = async (file?: File) => {
    if (!file) return;
    setParsingDocx(true);
    try {
      await flushEditor();
      const parsed = await parseDocxForKti(file, projectRef.current);
      if (parsed.items.length === 0 && !parsed.unmatchedHtml) {
        toast('Berkas .docx tidak memiliki konten teks atau tabel yang dapat diimpor.');
        return;
      }
      setDocxImportResult(parsed);
    } catch (e) {
      console.error(e);
      toast(`Gagal membaca .docx: ${(e as Error).message}`);
    } finally {
      setParsingDocx(false);
      if (docxImportRef.current) docxImportRef.current.value = '';
    }
  };

  const handleApplyDocxImport = (plan: DocxImportPlan) => {
    const rawEntries: DocxApplyEntry[] = plan.items.map((it) => ({
      sectionId: it.sectionId,
      html: it.html,
      mode: it.mode,
    }));
    if (plan.unmatchedTargetId && docxImportResult?.unmatchedHtml) {
      rawEntries.push({
        sectionId: plan.unmatchedTargetId,
        html: docxImportResult.unmatchedHtml,
        mode: plan.unmatchedMode,
      });
    }
    const lockedSet = new Set(
      resolvedRole.role === 'SISWA'
        ? projectRef.current.sections.filter((s) => s.status === 'DISETUJUI').map((s) => s.id)
        : [],
    );
    const entries = rawEntries.filter((e) => !lockedSet.has(e.sectionId));
    if (!entries.length) {
      if (rawEntries.length > 0) {
        toast('Bagian yang dipilih sudah Disetujui dan terkunci bagi Siswa.');
      }
      setDocxImportResult(null);
      return;
    }
    update((p) => applyDocxImport(p, entries, plan.attachments, editorLabel(resolvedRole)));
    setImportNonce((n) => n + 1);
    setDocxImportResult(null);
    setSelectedId(entries[0].sectionId);
    toast(`Berhasil mengimpor ${entries.length} bagian dari .docx`);
  };

  const newProject = async (samples: boolean) => {
    setCreatingProject(true);
    try {
      await createNewProject(samples);
      setResult(null);
      setSelectedId('bab-1-1');
      setNewOpen(false);
      if (!samples) {
        setMetaOpen(true);
      }
      toast(samples ? 'Proyek contoh dimuat' : 'Proyek baru dibuat — lengkapi Identitas Penelitian');
    } catch (e) {
      toast(`Gagal membuat proyek: ${(e as Error).message}`);
    } finally {
      setCreatingProject(false);
    }
  };

  /* ---------- Render ---------- */

  const saveLabel = {
    idle: isCloudMode ? 'Tersimpan di cloud' : '',
    saving: 'Menyimpan...',
    saved: isCloudMode
      ? saveWarning && docSizeKb
        ? `Tersimpan di cloud (${docSizeKb} KB)`
        : 'Tersimpan di cloud'
      : 'Tersimpan',
    error: 'Gagal simpan',
  }[saveState];

  const editorArea = () => {
    if (!section) return null;
    const kind = sectionKind(section);
    if (kind === 'abstrak')
      return (
        <AbstractEditor
          key={`${section.id}-${epoch}-${role}-${activeEmail}-${importNonce}`}
          section={section}
          findTarget={findTarget}
          onOpenFind={() => openFind(false)}
        />
      );
    if (isAutoSection(section))
      return (
        <AutoSectionView
          section={section}
          pageMap={result?.toc ?? null}
          findTarget={findTarget}
          onEditMetadata={() => setMetaOpen(true)}
          onOpenLibrary={() => setLibOpen(true)}
          onOpenPreview={() => setView('preview')}
        />
      );
    return (
      <SectionEditor
        section={section}
        focusRev={editorFocusRev}
        findTarget={findTarget}
        onOpenLibrary={() => setLibOpen(true)}
        onOpenRevisions={openRevisions}
        onOpenFind={() => openFind(false)}
        onReadOnlyChange={setEditorReadOnly}
      />
    );
  };

  const accountSelectValue = accountPreset === 'CUSTOM' ? 'CUSTOM' : accountPreset;

  return (
    <div className="min-h-screen flex flex-col">
      <header className="no-print sticky top-0 z-30 bg-ivory/95 backdrop-blur border-b border-warm h-[60px]">
        <div className="h-full px-3 sm:px-4 flex items-center gap-2">
          <button type="button" className="lg:hidden w-9 h-9 shrink-0 rounded-xl border border-warm bg-paper text-lg" onClick={() => setTreeOpen(true)} aria-label="Struktur dokumen">
            ☰
          </button>
          <div className="w-9 h-9 rounded-xl bg-paper border border-warm flex items-center justify-center p-1 shrink-0">
            <img src="/logo-madrasah.png" alt="Logo Madrasah" className="w-full h-full object-contain" />
          </div>
          <div className="min-w-0 flex-1 hidden sm:block">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold truncate">myKTIbox Studio</h1>
              <span className="hidden xl:inline-flex shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-semibold bg-coffee-light text-ink-muted">
                {project.metadata.docKind === 'PROPOSAL' ? 'PROPOSAL' : 'LAPORAN HASIL'}
              </span>
              {!isCloudMode && (
                <span className="hidden xl:inline-flex shrink-0 whitespace-nowrap px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-900">
                  Demo Lokal
                </span>
              )}
            </div>
            <p className="text-[11px] text-ink-muted truncate" title={project.metadata.title}>
              {project.metadata.title || 'Tanpa judul'}
              {saveLabel && (
                <>
                  {' · '}
                  <span
                    className={
                      saveState === 'error'
                        ? 'text-red-700 font-semibold'
                        : saveState === 'saving'
                          ? 'text-coffee font-medium'
                          : 'text-emerald-700'
                    }
                  >
                    {saveLabel}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="ml-auto flex items-center gap-1.5 shrink-0">
            {showGroupSwitcher && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setGroupsOpen(true)}
                className="hidden sm:inline-flex shrink-0 whitespace-nowrap"
                title={`Buka Daftar Kelompok KTI (${projects.length} kelompok)`}
              >
                <span className="min-[1180px]:hidden" aria-hidden="true">👥</span>
                <span className="hidden min-[1180px]:inline">Kelompok</span>
                <span>({projects.length})</span>
              </Button>
            )}

            {/* Cloud Google User Chip OR Local Demo Account Simulator fallback */}
            {isCloudMode && authUser ? (
              <div
                className="hidden md:flex shrink-0 whitespace-nowrap items-center gap-1.5 min-[1180px]:gap-2 pl-1.5 pr-2 py-1 rounded-xl bg-paper border border-warm"
                title={`${authUser.displayName} (${authUser.email}) · ${resolvedRole.badge}`}
              >
                {authUser.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt={authUser.displayName}
                    className="w-6 h-6 rounded-full object-cover border border-warm shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-6 h-6 rounded-full bg-coffee text-paper text-[11px] font-bold flex items-center justify-center shrink-0">
                    {(authUser.displayName || authUser.email)[0]?.toUpperCase() || 'U'}
                  </div>
                )}
                <span className="hidden min-[1180px]:inline text-[11px] font-semibold text-ink max-w-[110px] truncate">
                  {authUser.displayName}
                </span>
                <span className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeTone(resolvedRole.badge)}`}>
                  {resolvedRole.badge}
                </span>
                <button
                  type="button"
                  onClick={signOut}
                  title="Keluar akun Google"
                  aria-label="Keluar"
                  className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-red-700 transition pl-1.5 border-l border-warm"
                >
                  <svg className="w-3.5 h-3.5 shrink-0 min-[1180px]:hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                    <polyline points="16 17 21 12 16 7" />
                    <line x1="21" y1="12" x2="9" y2="12" />
                  </svg>
                  <span className="hidden min-[1180px]:inline">Keluar</span>
                </button>
              </div>
            ) : (
              <div className="hidden md:flex shrink-0 whitespace-nowrap items-center gap-1.5 px-2 py-1 rounded-xl bg-paper border border-warm" title={`Akun aktif: ${activeEmail} (${resolvedRole.badge})`}>
                <span className={`shrink-0 whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeTone(resolvedRole.badge)}`}>
                  {resolvedRole.badge}
                </span>
                <select
                  aria-label="Simulasi Akun"
                  value={accountSelectValue}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="bg-transparent text-[11px] font-semibold text-ink focus:outline-none cursor-pointer pr-1 max-w-[120px] min-[1180px]:max-w-[140px]"
                >
                  {ACCOUNT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      Simulasi: {opt.label}
                    </option>
                  ))}
                  {accountPreset === 'CUSTOM' && (
                    <option value="CUSTOM">Akun: {activeEmail}</option>
                  )}
                </select>
              </div>
            )}

            <Button size="sm" onClick={() => setMetaOpen(true)} className="hidden xl:inline-flex shrink-0 whitespace-nowrap">
              Identitas
            </Button>
            <Button
              size="sm"
              onClick={() => openFind(false)}
              className={`shrink-0 whitespace-nowrap ${findOpen ? '!border-coffee !bg-coffee-light' : ''}`}
              title={resolvedRole.canEditContent ? 'Cari & Ganti (Ctrl+F / Ctrl+H)' : 'Cari di Naskah (Ctrl+F)'}
            >
              <span aria-hidden="true">🔍</span>
              <span className="hidden min-[1180px]:inline">Cari</span>
            </Button>
            <Button
              size="sm"
              onClick={() => setLibOpen(true)}
              className="hidden sm:inline-flex shrink-0 whitespace-nowrap"
              title={`Pustaka (${project.references.length} referensi)`}
            >
              <span className="min-[1180px]:hidden" aria-hidden="true">📚</span>
              <span className="hidden min-[1180px]:inline">Pustaka</span>
              <span className="min-[1180px]:hidden">{project.references.length}</span>
              <span className="hidden min-[1180px]:inline">({project.references.length})</span>
            </Button>
            <Button
              size="sm"
              onClick={() => openRevisions()}
              className={`shrink-0 whitespace-nowrap ${openRevs ? '!border-yellow-400 !bg-yellow-100' : ''}`}
              title={`Komentar Revisi${openRevs ? ` (${openRevs} belum selesai)` : ''}`}
            >
              <span className="min-[1180px]:hidden" aria-hidden="true">🖍</span>
              <span className="hidden min-[1180px]:inline">Revisi</span>
              {openRevs > 0 && (
                <>
                  <span className="min-[1180px]:hidden">{openRevs}</span>
                  <span className="hidden min-[1180px]:inline">({openRevs})</span>
                </>
              )}
            </Button>
            <div className="inline-flex shrink-0 whitespace-nowrap p-0.5 rounded-xl bg-paper border border-warm text-[11px] font-semibold">
              {(
                [
                  ['edit', 'Edit', 'inline-flex'],
                  ['split', 'Split', 'hidden lg:inline-flex'],
                  ['preview', 'Preview', 'inline-flex'],
                ] as const
              ).map(([v, label, vis]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={`${vis} items-center justify-center shrink-0 whitespace-nowrap px-2.5 py-1.5 rounded-lg transition ${
                    effectiveView === v ? 'bg-ink text-paper' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Paired export bar: PDF + native .docx + Cek Kelengkapan */}
            <div className="hidden sm:inline-flex shrink-0 whitespace-nowrap items-center rounded-xl border border-coffee/30 bg-paper overflow-hidden shadow-sm">
              <button
                type="button"
                onClick={print}
                disabled={compiling}
                className="shrink-0 whitespace-nowrap px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-coffee-light transition disabled:opacity-50 border-r border-warm"
                title="Cetak atau simpan sebagai PDF (A4)"
              >
                🖨 PDF
              </button>
              <button
                type="button"
                onClick={exportDocx}
                disabled={compiling || exportingDocx}
                className="shrink-0 whitespace-nowrap px-2.5 py-1.5 text-xs font-semibold bg-coffee text-paper hover:bg-coffee/90 transition disabled:opacity-50"
                title="Unduh dokumen Microsoft Word (.docx) sesuai margin A4 4-4-3-3 cm"
              >
                {exportingDocx ? '⏳ .docx…' : '📄 .docx'}
              </button>
            </div>

            <Button
              size="sm"
              onClick={() => setAuditOpen(true)}
              className="hidden sm:inline-flex shrink-0 whitespace-nowrap"
              title="Periksa kelengkapan naskah sebelum pengumpulan"
            >
              <span aria-hidden="true">✓</span>
              <span className="hidden min-[1180px]:inline">Cek Kelengkapan</span>
              <span className="min-[1180px]:hidden">Cek</span>
              {auditReport.totalIssues > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    auditReport.mustFix.length > 0 ? 'bg-red-600 text-white' : 'bg-amber-400 text-amber-950'
                  }`}
                >
                  {auditReport.totalIssues}
                </span>
              )}
            </Button>

            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              title="Panduan Cepat & Pintasan"
              aria-label="Panduan Cepat & Pintasan"
              className="w-9 h-9 shrink-0 rounded-xl border border-warm bg-paper font-bold text-sm text-coffee hover:bg-coffee-light transition"
            >
              ?
            </button>

            <div className="relative shrink-0">
              <button type="button" className="w-9 h-9 shrink-0 rounded-xl border border-warm bg-paper font-bold" onClick={() => setMenuOpen((v) => !v)} aria-label="Menu">
                ⋯
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-11 w-64 bg-paper border border-warm rounded-xl shadow-xl p-1.5 text-sm z-40" onMouseLeave={() => setMenuOpen(false)}>
                  {[
                    ['Daftar Kelompok KTI', () => setGroupsOpen(true)],
                    ['Identitas Penelitian', () => setMetaOpen(true)],
                    ['Kelola Pustaka', () => setLibOpen(true)],
                    [`Cek Kelengkapan${auditReport.totalIssues > 0 ? ` (${auditReport.totalIssues})` : ''}`, () => setAuditOpen(true)],
                    ['Panduan Cepat & Pintasan', () => setHelpOpen(true)],
                    ['Gabung dengan Kode…', () => { setJoinErr(null); setJoinOpen(true); }],
                    ['Cetak / Simpan PDF', print],
                    ['Simpan .docx (Word)', exportDocx],
                    ...(resolvedRole.canEditContent
                      ? [[parsingDocx ? '⏳ Membaca .docx…' : 'Impor dari .docx', () => docxImportRef.current?.click()] as [string, () => void]]
                      : []),
                    ['Ekspor proyek (.json)', exportJson],
                    ['Impor proyek (.json)', () => importRef.current?.click()],
                    ['Proyek baru…', () => setNewOpen(true)],
                    ...(isCloudMode && authUser ? [['Keluar akun Google', () => { void signOut(); }] as [string, () => void]] : []),
                  ].map(([label, fn]) => (
                    <button
                      key={label as string}
                      type="button"
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-coffee-light"
                      onClick={() => {
                        setMenuOpen(false);
                        (fn as () => void)();
                      }}
                    >
                      {label as string}
                    </button>
                  ))}
                </div>
              )}
              <input ref={importRef} type="file" accept="application/json,.json" className="hidden" onChange={(e) => importJson(e.target.files?.[0])} />
              <input
                ref={docxImportRef}
                type="file"
                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                className="hidden"
                onChange={(e) => handleDocxFileSelect(e.target.files?.[0])}
              />
            </div>
          </div>
        </div>
      </header>

      {role === 'UNREGISTERED' && (
        <div className="no-print bg-amber-50 border-b border-amber-200 text-amber-950 text-xs px-4 py-2 flex flex-wrap items-center gap-2">
          <span>
            <strong>Akun belum terdaftar</strong> ({activeEmail}) pada proyek ini. Masukkan <strong>Kode Kelompok</strong> atau <strong>Kode Pembimbing</strong> untuk bergabung.
          </span>
          <Button
            size="sm"
            variant="primary"
            className="ml-auto"
            onClick={() => {
              setJoinErr(null);
              setJoinOpen(true);
            }}
          >
            Gabung Kode
          </Button>
        </div>
      )}

      {saveError && (
        <div className="no-print bg-red-50 border-b border-red-200 text-red-800 text-xs px-4 py-2 flex flex-wrap items-center gap-2">
          <span>{saveError}</span>
          <button type="button" className="underline font-semibold ml-auto" onClick={exportJson}>
            Ekspor JSON sekarang
          </button>
        </div>
      )}

      {saveWarning && !saveError && (
        <div className="no-print bg-amber-50 border-b border-amber-300 text-amber-950 text-xs px-4 py-2 flex flex-wrap items-center gap-2">
          <span>
            <strong>Peringatan ukuran dokumen:</strong> {saveWarning}
          </span>
          <button type="button" className="underline font-semibold ml-auto" onClick={exportJson}>
            Cadangkan JSON
          </button>
        </div>
      )}

      {syncNotice && (
        <div className="no-print bg-orange-50 border-b border-orange-200 text-orange-950 text-xs px-4 py-2 flex flex-wrap items-center gap-2">
          <span>
            <strong>Info sinkronisasi:</strong> {syncNotice}
          </span>
          <button type="button" className="underline font-semibold ml-auto" onClick={dismissSyncNotice}>
            Tutup
          </button>
        </div>
      )}

      <div className="flex flex-1 min-h-0">
        <aside className="no-print hidden lg:block w-72 shrink-0 border-r border-warm bg-paper/60 sticky top-[60px] h-[calc(100vh-60px)] overflow-y-auto">
          <SectionTree selectedId={section?.id ?? ''} onSelect={select} />
        </aside>

        {treeOpen && (
          <div className="no-print lg:hidden fixed inset-0 z-40 flex" onClick={() => setTreeOpen(false)}>
            <div className="absolute inset-0 bg-ink/30" />
            <aside className="relative w-[85vw] max-w-xs h-full bg-paper border-r border-warm overflow-y-auto shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="px-3 py-3 border-b border-warm space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold">Struktur KTI</span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeTone(resolvedRole.badge)}`}>
                    {resolvedRole.badge}
                  </span>
                </div>
                {isCloudMode && authUser ? (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2 min-w-0">
                      {authUser.photoURL ? (
                        <img
                          src={authUser.photoURL}
                          alt={authUser.displayName}
                          className="w-7 h-7 rounded-full border border-warm object-cover shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-7 h-7 rounded-full bg-coffee text-paper text-xs font-bold flex items-center justify-center shrink-0">
                          {(authUser.displayName || authUser.email)[0]?.toUpperCase() || 'U'}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{authUser.displayName}</div>
                        <div className="text-[10px] text-ink-muted truncate">{authUser.email}</div>
                      </div>
                    </div>
                    <Button size="sm" variant="ghost" onClick={signOut}>
                      Keluar
                    </Button>
                  </div>
                ) : (
                  <select
                    aria-label="Simulasi Akun"
                    value={accountSelectValue}
                    onChange={(e) => handlePresetChange(e.target.value)}
                    className={`${inputCls} !py-1.5 text-xs font-semibold`}
                  >
                    {ACCOUNT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        Simulasi: {opt.label}
                      </option>
                    ))}
                    {accountPreset === 'CUSTOM' && <option value="CUSTOM">Akun: {activeEmail}</option>}
                  </select>
                )}
                {showGroupSwitcher && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    onClick={() => {
                      setTreeOpen(false);
                      setGroupsOpen(true);
                    }}
                  >
                    Daftar Kelompok KTI ({projects.length})
                  </Button>
                )}
              </div>
              <SectionTree selectedId={section?.id ?? ''} onSelect={select} />
            </aside>
          </div>
        )}

        {effectiveView === 'split' ? (
          <main ref={splitWrapRef} className="flex-1 min-w-0 flex h-[calc(100vh-60px)] overflow-hidden">
            <div className="h-full overflow-y-auto p-3 sm:p-4 min-w-0" style={{ width: `${splitPct}%` }}>
              <div
                className="max-w-3xl mx-auto"
                onInputCapture={() => {
                  if (section) notifyLocalKeystroke(section.id);
                }}
              >
                {editorArea()}
              </div>
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Ubah lebar panel Edit dan Pratinjau"
              title="Seret untuk ubah lebar panel · klik ganda untuk 50/50"
              onMouseDown={startDragSplit}
              onDoubleClick={() => setSplitPct(50)}
              className="no-print w-2 shrink-0 cursor-col-resize bg-warm/40 hover:bg-coffee/25 transition flex items-center justify-center group select-none"
            >
              <div className="w-1 h-10 rounded-full bg-warm group-hover:bg-coffee transition" />
            </div>
            <div ref={previewScrollRef} className="flex-1 min-w-0 h-full overflow-y-auto p-3 sm:p-4 bg-ivory/70">
              <PreviewPane
                result={result}
                compiling={compiling}
                exportingDocx={exportingDocx}
                error={compileError}
                activeSectionId={section?.id}
                splitMode
                scrollContainerRef={previewScrollRef}
                onRecompile={() => flushEditor().then(compile)}
                onPrint={print}
                onExportDocx={exportDocx}
                onJump={select}
              />
            </div>
          </main>
        ) : (
          <main className="flex-1 min-w-0 p-3 sm:p-5">
            <div
              className={effectiveView === 'edit' ? 'max-w-4xl mx-auto' : 'hidden'}
              onInputCapture={() => {
                if (section) notifyLocalKeystroke(section.id);
              }}
            >
              {editorArea()}
            </div>
            {effectiveView === 'preview' && (
              <PreviewPane
                result={result}
                compiling={compiling}
                exportingDocx={exportingDocx}
                error={compileError}
                activeSectionId={section?.id}
                onRecompile={() => flushEditor().then(compile)}
                onPrint={print}
                onExportDocx={exportDocx}
                onJump={select}
              />
            )}
          </main>
        )}
      </div>

      <GroupSwitcherDrawer
        open={groupsOpen}
        onClose={() => setGroupsOpen(false)}
        onOpenJoin={() => {
          setJoinErr(null);
          setJoinOpen(true);
        }}
        onOpenNew={() => setNewOpen(true)}
      />
      <MetadataDrawer open={metaOpen} onClose={() => setMetaOpen(false)} />
      <LibraryDrawer open={libOpen} onClose={() => setLibOpen(false)} />
      <RevisionDrawer open={revOpen} onClose={() => setRevOpen(false)} focusId={revFocus} onGoTo={goToRevision} />
      <FindReplaceDrawer
        open={findOpen}
        focusNonce={findFocusNonce}
        showReplaceInitial={findShowReplace}
        activeSectionId={section?.id ?? ''}
        readOnly={
          !resolvedRole.canEditContent ||
          (section
            ? (resolvedRole.role === 'SISWA' && section.status === 'DISETUJUI') ||
              (!isAutoSection(section) && sectionKind(section) !== 'abstrak' && editorReadOnly)
            : false)
        }
        onClose={() => setFindOpen(false)}
        onSelectSection={select}
        onHighlight={setFindTarget}
      />
      <ImportDocxModal
        open={Boolean(docxImportResult)}
        result={docxImportResult}
        onClose={() => setDocxImportResult(null)}
        onApply={handleApplyDocxImport}
      />
      <ReadinessAuditModal
        open={auditOpen}
        report={auditReport}
        compiling={compiling}
        exportingDocx={exportingDocx}
        onClose={() => setAuditOpen(false)}
        onJumpSection={select}
        onJumpRevision={goToRevision}
        onOpenLibrary={() => setLibOpen(true)}
        onOpenMetadata={() => setMetaOpen(true)}
        onExportDocx={exportDocx}
        onPrint={print}
      />
      <QuickStartModal open={helpOpen} onClose={() => setHelpOpen(false)} />

      <Modal
        open={joinOpen}
        onClose={() => setJoinOpen(false)}
        title="Gabung Proyek dengan Kode"
        subtitle="Masukkan Kode Kelompok (Siswa) atau Kode Pembimbing (PB-XXXX) untuk bergabung ke tim KTI."
        footer={
          <>
            <Button variant="ghost" onClick={() => setJoinOpen(false)}>
              Tutup
            </Button>
            <Button variant="primary" onClick={submitJoinCode} disabled={joining || !joinCode.trim()}>
              {joining ? 'Bergabung…' : 'Gabung Sekarang'}
            </Button>
          </>
        }
      >
        <form onSubmit={submitJoinCode} className="space-y-3">
          {!isCloudMode ? (
            <Field label="Email akun (Demo Lokal)">
              <input
                type="email"
                className={inputCls}
                value={joinEmail}
                onChange={(e) => setJoinEmail(e.target.value)}
                placeholder="nama@aliflaammiim.sch.id"
                required
              />
            </Field>
          ) : (
            <div className="rounded-xl bg-ivory border border-warm px-3 py-2 text-xs text-ink-muted">
              Masuk sebagai: <strong className="text-ink">{authUser?.email}</strong>
            </div>
          )}
          <Field label="Kode Kelompok atau Kode Pembimbing">
            <input
              className={`${inputCls} font-mono uppercase tracking-wider`}
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
              placeholder="mis. X7K9P2 atau PB-4921"
              required
            />
          </Field>
          {!isCloudMode && (
            <div className="rounded-xl bg-ivory border border-warm p-2.5 text-[11px] text-ink-muted space-y-1">
              <div className="font-semibold text-ink">Kode proyek saat ini (untuk uji lokal):</div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setJoinCode(project.metadata.groupCode)}
                  className="px-2 py-1 rounded-lg bg-paper border border-warm hover:border-coffee font-mono"
                >
                  Siswa: <strong>{project.metadata.groupCode}</strong>
                </button>
                <button
                  type="button"
                  onClick={() => setJoinCode(project.metadata.advisorCode)}
                  className="px-2 py-1 rounded-lg bg-paper border border-warm hover:border-coffee font-mono"
                >
                  Pembimbing: <strong>{project.metadata.advisorCode}</strong>
                </button>
              </div>
            </div>
          )}
          {joinErr && <p className="text-xs text-red-700 font-semibold">{joinErr}</p>}
        </form>
      </Modal>

      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="Proyek Baru"
        subtitle={
          isCloudMode
            ? 'Proyek baru akan disimpan ke Cloud Firestore dan ditambahkan ke Daftar Kelompok KTI Anda.'
            : 'Proyek saat ini akan diganti. Ekspor JSON terlebih dahulu jika ingin menyimpan cadangan.'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setNewOpen(false)}>
              Batal
            </Button>
            <Button onClick={exportJson}>Ekspor dulu</Button>
            <Button onClick={() => newProject(true)} disabled={creatingProject}>
              Muat contoh
            </Button>
            <Button variant="primary" onClick={() => newProject(false)} disabled={creatingProject}>
              {creatingProject ? 'Membuat…' : 'Proyek kosong'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-muted">Pilih “Proyek kosong” untuk memulai KTI baru dengan struktur BAB I–V terkunci, atau “Muat contoh” untuk melihat semua fitur.</p>
      </Modal>

      {/* Off-screen host used by Pass 1 / Pass 2 to measure real A4 page boxes. */}
      <div ref={measureRef} className="kti-measure" aria-hidden="true" />

      {printPages &&
        createPortal(
          printPages.map((p) => <A4Page key={p.index} page={p} />),
          document.getElementById('print-root')!,
        )}
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <ProjectProvider>
        <AuthGate>
          <Studio />
        </AuthGate>
      </ProjectProvider>
    </ToastProvider>
  );
}
