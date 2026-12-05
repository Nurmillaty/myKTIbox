/**
 * Σ Visual formula keypad — builds LaTeX for KaTeX without typing backslashes.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { renderTex } from '../utils/html';
import { Button, Modal } from './ui';

interface Key {
  label: string; // TeX used to render the key face
  tex: string; // TeX inserted ("{}" marks the first caret slot)
  title?: string;
}

const GROUPS: { name: string; keys: Key[] }[] = [
  {
    name: 'Struktur',
    keys: [
      { label: '\\frac{a}{b}', tex: '\\frac{}{}', title: 'Pecahan' },
      { label: 'x^{n}', tex: '^{}', title: 'Pangkat' },
      { label: 'x_{i}', tex: '_{}', title: 'Indeks bawah' },
      { label: '\\sqrt{x}', tex: '\\sqrt{}', title: 'Akar kuadrat' },
      { label: '\\sqrt[n]{x}', tex: '\\sqrt[]{}', title: 'Akar pangkat n' },
      { label: '\\left( x \\right)', tex: '\\left( {} \\right)', title: 'Kurung' },
      { label: '\\bar{x}', tex: '\\bar{}', title: 'Rata-rata' },
      { label: '\\vec{v}', tex: '\\vec{}', title: 'Vektor' },
      { label: '\\sum', tex: '\\sum_{i=1}^{n} ', title: 'Sigma' },
      { label: '\\int', tex: '\\int_{a}^{b} ', title: 'Integral' },
      { label: '\\lim', tex: '\\lim_{x \\to {}} ', title: 'Limit' },
      { label: '\\log', tex: '\\log_{} ', title: 'Logaritma' },
    ],
  },
  {
    name: 'Operator',
    keys: [
      { label: '+', tex: ' + ' },
      { label: '-', tex: ' - ' },
      { label: '\\times', tex: ' \\times ' },
      { label: '\\div', tex: ' \\div ' },
      { label: '\\cdot', tex: ' \\cdot ' },
      { label: '\\pm', tex: ' \\pm ' },
      { label: '=', tex: ' = ' },
      { label: '\\neq', tex: ' \\neq ' },
      { label: '\\approx', tex: ' \\approx ' },
      { label: '\\leq', tex: ' \\leq ' },
      { label: '\\geq', tex: ' \\geq ' },
      { label: '\\rightarrow', tex: ' \\rightarrow ' },
      { label: '\\infty', tex: '\\infty' },
      { label: '\\%', tex: '\\%' },
      { label: '^{\\circ}', tex: '^{\\circ}' },
      { label: '\\Delta', tex: '\\Delta ' },
    ],
  },
  {
    name: 'Yunani',
    keys: ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'theta', 'lambda', 'mu', 'pi', 'rho', 'sigma', 'tau', 'phi', 'omega', 'Sigma', 'Omega'].map(
      (g) => ({ label: `\\${g}`, tex: `\\${g} ` }),
    ),
  },
  {
    name: 'Satuan',
    keys: [
      ['m', '\\,\\text{m}'],
      ['cm', '\\,\\text{cm}'],
      ['kg', '\\,\\text{kg}'],
      ['g', '\\,\\text{g}'],
      ['s', '\\,\\text{s}'],
      ['m/s', '\\,\\text{m/s}'],
      ['m/s²', '\\,\\text{m/s}^2'],
      ['N', '\\,\\text{N}'],
      ['J', '\\,\\text{J}'],
      ['W', '\\,\\text{W}'],
      ['Pa', '\\,\\text{Pa}'],
      ['K', '\\,\\text{K}'],
      ['°C', '\\,^{\\circ}\\text{C}'],
      ['mol', '\\,\\text{mol}'],
      ['L', '\\,\\text{L}'],
      ['Ω', '\\,\\Omega'],
    ].map(([l, t]) => ({ label: `\\text{${l.replace('²', '}^2\\text{')}}`, tex: t, title: l })),
  },
];

export default function MathKeypad({
  open,
  initial,
  onClose,
  onSubmit,
  onDelete,
}: {
  open: boolean;
  initial: { tex: string; display: boolean; editing: boolean } | null;
  onClose: () => void;
  onSubmit: (tex: string, display: boolean) => void;
  onDelete?: () => void;
}) {
  const [tex, setTex] = useState('');
  const [display, setDisplay] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      setTex(initial?.tex ?? '');
      setDisplay(initial?.display ?? false);
      window.setTimeout(() => taRef.current?.focus(), 60);
    }
  }, [open, initial]);

  const previewHtml = useMemo(() => renderTex(tex || '\\square', display), [tex, display]);
  const keyFaces = useMemo(() => GROUPS.map((g) => g.keys.map((k) => renderTex(k.label, false))), []);

  const insert = (snippet: string) => {
    const ta = taRef.current;
    const start = ta ? ta.selectionStart : tex.length;
    const end = ta ? ta.selectionEnd : tex.length;
    const selected = tex.slice(start, end);
    let ins = snippet;
    let caret = ins.length;
    const slot = ins.indexOf('{}');
    if (slot >= 0) {
      if (selected) {
        ins = ins.slice(0, slot + 1) + selected + ins.slice(slot + 1);
        caret = ins.length;
      } else caret = slot + 1;
    }
    const next = tex.slice(0, start) + ins + tex.slice(end);
    setTex(next);
    window.requestAnimationFrame(() => {
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(start + caret, start + caret);
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      wide
      title={<span>Σ Rumus Matematika (KaTeX)</span>}
      subtitle="Ketuk tombol untuk menyusun rumus. Inline tidak terpotong baris; display diberi nomor otomatis per bab, mis. (2.1)."
      footer={
        <>
          {initial?.editing && onDelete && (
            <Button variant="danger" className="mr-auto" onClick={onDelete}>
              Hapus Rumus
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" disabled={!tex.trim()} onClick={() => onSubmit(tex.trim(), display)}>
            {initial?.editing ? 'Perbarui Rumus' : 'Sisipkan Rumus'}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          {[
            [false, 'Inline', 'Di dalam kalimat (white-space: nowrap)'],
            [true, 'Display', 'Baris sendiri, di tengah, bernomor'],
          ].map(([val, label, hint]) => (
            <button
              key={String(val)}
              type="button"
              onClick={() => setDisplay(val as boolean)}
              className={`text-left px-3 py-2 rounded-xl border transition ${display === val ? 'border-coffee bg-coffee-light' : 'border-warm bg-paper'}`}
            >
              <div className="text-xs font-bold text-ink">{label as string}</div>
              <div className="text-[11px] text-ink-muted">{hint as string}</div>
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-warm bg-white min-h-[64px] px-3 py-3 flex items-center justify-center overflow-x-auto">
          <div className="kti-doc text-center" dangerouslySetInnerHTML={{ __html: previewHtml }} />
        </div>

        <textarea
          ref={taRef}
          value={tex}
          onChange={(e) => setTex(e.target.value)}
          rows={2}
          spellCheck={false}
          placeholder="Kode LaTeX, mis. P = \frac{f}{N} \times 100\%"
          className="w-full px-3 py-2 rounded-xl text-sm font-mono bg-paper border border-warm focus:outline-none focus:border-coffee"
        />

        {GROUPS.map((g, gi) => (
          <div key={g.name}>
            <div className="text-[11px] font-bold uppercase tracking-wider text-ink-muted mb-1.5">{g.name}</div>
            <div className="grid grid-cols-6 sm:grid-cols-8 gap-1.5">
              {g.keys.map((k, ki) => (
                <button
                  key={k.label + ki}
                  type="button"
                  title={k.title || k.tex}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(k.tex)}
                  className="h-11 rounded-lg bg-paper border border-warm hover:border-coffee hover:bg-coffee-light active:scale-95 transition flex items-center justify-center overflow-hidden text-[13px]"
                  dangerouslySetInnerHTML={{ __html: keyFaces[gi][ki] }}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
