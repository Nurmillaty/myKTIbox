/**
 * Authentication & Onboarding Gate for myKTIbox Studio.
 * ------------------------------------------------------------------
 * - Shows a loading screen while Firebase Auth or Firestore projects initialize.
 * - Shows Google Sign-In screen when signed out (cloud mode).
 * - Shows "Gabung Proyek dengan Kode" screen when signed in with 0 matching projects
 *   (entering `groupCode` joins as Siswa; entering `advisorCode` joins as Pembimbing).
 * - Renders `children` (`<Studio />`) once an active project is available.
 */
import { useState, type ReactNode } from 'react';
import { useSession } from '../state/ProjectContext';
import { Button, Field, inputCls, useToast } from './ui';

export default function AuthGate({ children }: { children: ReactNode }) {
  const {
    authState,
    authUser,
    authError,
    signIn,
    signOut,
    loadingProjects,
    project,
    isCoordinator,
    joinWithCode,
    createNewProject,
    refreshProjects,
  } = useSession();
  const toast = useToast();

  const [signingIn, setSigningIn] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await signIn();
    } catch {
      // Error surfaced via authError
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut();
    } catch (err) {
      toast(`Gagal keluar dari akun: ${(err as Error)?.message || String(err)}`);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setJoinError(null);
    try {
      await refreshProjects();
    } catch (err) {
      setJoinError(`Gagal memuat daftar proyek dari cloud: ${(err as Error)?.message || String(err)}`);
    } finally {
      setRefreshing(false);
    }
  };

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authUser?.email) return;
    setJoinError(null);
    setJoining(true);
    try {
      const res = await joinWithCode(authUser.email, joinCode);
      if (!res.ok) {
        setJoinError(res.error || 'Kode tidak valid.');
        return;
      }
      setJoinCode('');
      toast(res.message || 'Berhasil bergabung ke proyek KTI');
    } catch (err) {
      setJoinError(`Gagal bergabung ke proyek: ${(err as Error)?.message || String(err)}`);
    } finally {
      setJoining(false);
    }
  };

  const handleCreate = async (withSamples: boolean) => {
    setCreating(true);
    setJoinError(null);
    try {
      await createNewProject(withSamples);
      toast(withSamples ? 'Proyek contoh dibuat di cloud' : 'Proyek KTI baru dibuat di cloud');
    } catch (err) {
      setJoinError(`Gagal membuat proyek: ${(err as Error)?.message || String(err)}`);
    } finally {
      setCreating(false);
    }
  };

  if (authState === 'loading' || (authState !== 'signed_out' && loadingProjects)) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-ivory text-ink p-6">
        <img src="/logo-madrasah.png" alt="Logo MA Alif Laam Miim Surabaya" className="h-16 w-auto object-contain" />
        <div className="text-sm font-semibold">Memuat myKTIbox Studio…</div>
        <div className="text-xs text-ink-muted">Menghubungkan akun dan data kelompok KTI</div>
      </div>
    );
  }

  if (authState === 'signed_out') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-ivory p-4">
        <div className="w-full max-w-md bg-paper border border-warm rounded-2xl shadow-lg p-7 text-center space-y-5">
          <div className="flex flex-col items-center gap-3">
            <img
              src="/logo-madrasah.png"
              alt="Logo MA Alif Laam Miim Surabaya"
              className="h-20 w-auto object-contain"
            />
            <div>
              <h1 className="text-xl font-bold text-ink">myKTIbox Studio</h1>
              <p className="text-xs text-ink-muted mt-0.5">
                Platform Penulisan &amp; Bimbingan Karya Tulis Ilmiah
                <br />
                MA Alif Laam Miim Surabaya
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-ivory border border-warm p-3.5 text-xs text-ink-muted text-left space-y-1">
            <p className="font-semibold text-ink">Masuk dengan akun Google Madrasah / pribadi</p>
            <p>
              Sistem akan mengenali peran Anda secara otomatis sebagai <strong>Koordinator KTI</strong>,{' '}
              <strong>Pembimbing</strong>, atau <strong>Siswa</strong> dan menyinkronkan naskah ke cloud.
            </p>
          </div>

          {authError && (
            <div className="rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs px-3 py-2 text-left">
              {authError}
            </div>
          )}

          <button
            type="button"
            onClick={handleSignIn}
            disabled={signingIn}
            className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl bg-coffee text-paper font-semibold text-sm hover:bg-coffee/90 transition disabled:opacity-50 shadow-sm"
          >
            <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.24-.94 2.3-2 3.01v2.5h3.23c1.89-1.74 2.98-4.3 2.98-7.35 0-.71-.06-1.4-.3-2.14z"
              />
              <path
                fill="currentColor"
                opacity="0.85"
                d="M12.17 21c2.7 0 4.96-.9 6.62-2.41l-3.23-2.5c-.9.6-2.04.95-3.39.95-2.6 0-4.8-1.76-5.59-4.12H3.24v2.58C4.89 18.78 8.27 21 12.17 21z"
              />
              <path
                fill="currentColor"
                opacity="0.7"
                d="M6.58 12.92a5.76 5.76 0 0 1 0-3.84V6.5H3.24a9.6 9.6 0 0 0 0 8.99l3.34-2.57z"
              />
              <path
                fill="currentColor"
                opacity="0.9"
                d="M12.17 5.96c1.47 0 2.79.5 3.83 1.5l2.87-2.87C17.12 2.95 14.87 2 12.17 2 8.27 2 4.89 4.22 3.24 7.5l3.34 2.58c.79-2.36 2.99-4.12 5.59-4.12z"
              />
            </svg>
            {signingIn ? 'Membuka Google Sign-In…' : 'Masuk dengan Google'}
          </button>
        </div>
      </div>
    );
  }

  // Signed in (cloud mode), but 0 matching projects found -> Gabung Proyek dengan Kode screen
  if (!project) {
    return (
      <div className="min-h-screen flex flex-col bg-ivory">
        <header className="bg-paper border-b border-warm px-4 h-[60px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <img src="/logo-madrasah.png" alt="Logo Madrasah" className="h-8 w-auto object-contain" />
            <span className="text-sm font-bold text-ink">myKTIbox Studio</span>
          </div>
          {authUser && (
            <div className="flex items-center gap-2">
              {authUser.photoURL ? (
                <img
                  src={authUser.photoURL}
                  alt={authUser.displayName}
                  className="w-7 h-7 rounded-full border border-warm object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-coffee text-paper text-xs font-bold flex items-center justify-center">
                  {(authUser.displayName || authUser.email)[0]?.toUpperCase() || 'U'}
                </div>
              )}
              <div className="hidden sm:block leading-tight">
                <div className="text-xs font-semibold text-ink">{authUser.displayName}</div>
                <div className="text-[11px] text-ink-muted">{authUser.email}</div>
              </div>
              <Button size="sm" variant="ghost" onClick={handleSignOut}>
                Keluar
              </Button>
            </div>
          )}
        </header>

        <div className="flex-1 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-paper border border-warm rounded-2xl shadow-lg p-6 space-y-5">
            <div>
              <span className="inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-coffee-light text-coffee">
                {isCoordinator ? 'Koordinator KTI' : 'Belum Ada Kelompok KTI'}
              </span>
              <h1 className="text-lg font-bold text-ink mt-2">Gabung Proyek dengan Kode</h1>
              <p className="text-xs text-ink-muted mt-1">
                Akun <strong>{authUser?.email}</strong> belum terdaftar pada kelompok KTI mana pun. Masukkan{' '}
                <strong>Kode Kelompok</strong> (6 karakter) untuk bergabung sebagai Siswa, atau{' '}
                <strong>Kode Pembimbing</strong> (format <code className="font-mono">PB-XXXX</code>) untuk bergabung sebagai Pembimbing.
              </p>
            </div>

            <form onSubmit={handleJoin} className="space-y-3">
              <Field label="Kode Kelompok atau Kode Pembimbing">
                <input
                  className={`${inputCls} font-mono uppercase tracking-widest text-sm`}
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="mis. X7K9P2 atau PB-4921"
                  required
                />
              </Field>

              {joinError && (
                <div className="rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs px-3 py-2">
                  {joinError}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" disabled={joining || !joinCode.trim()}>
                  {joining ? 'Mencari proyek…' : 'Gabung Proyek'}
                </Button>
                <Button type="button" variant="ghost" onClick={handleRefresh} disabled={refreshing}>
                  {refreshing ? 'Memeriksa…' : '↻ Periksa Ulang'}
                </Button>
              </div>
            </form>

            <div className="border-t border-warm pt-4 space-y-2.5">
              <div className="text-xs font-semibold text-ink">Atau mulai proyek KTI baru untuk kelompok Anda:</div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={creating} onClick={() => handleCreate(false)}>
                  {creating ? 'Membuat…' : '+ Buat Proyek Kosong'}
                </Button>
                <Button size="sm" variant="ghost" disabled={creating} onClick={() => handleCreate(true)}>
                  Muat Proyek Contoh
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
