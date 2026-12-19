import { ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import type { PendingConfirmation } from '../types';

interface ConfirmationModalProps {
  confirmation: PendingConfirmation | null;
  onClose: () => void;
}

export function ConfirmationModal({ confirmation, onClose }: ConfirmationModalProps) {
  const [busy, setBusy] = useState(false);

  if (!confirmation) return null;

  const handleConfirm = async () => {
    setBusy(true);
    try {
      await confirmation.onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = () => {
    confirmation.onCancel?.();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-lg rounded-xl bg-[#0D131C] border border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-4 p-5 border-b border-slate-800">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
            <div>
              <h2 id="confirm-modal-title" className="text-base font-semibold text-slate-50">
                {confirmation.title}
              </h2>
              <p className="text-xs text-amber-300 mt-0.5">{confirmation.riskLabel}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            disabled={busy}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            aria-label="Fechar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-slate-300 leading-relaxed">{confirmation.description}</p>

          <div className="space-y-2.5 border-t border-slate-800 pt-4">
            {confirmation.details.map((item) => (
              <div key={item.label} className="space-y-1">
                <p className="text-xs font-medium text-slate-400">{item.label}</p>
                <pre className="text-xs font-mono text-slate-200 bg-[#070B10] border border-slate-800 rounded-lg p-3 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
                  {item.value}
                </pre>
              </div>
            ))}
          </div>
        </div>

        <div className="px-5 py-4 bg-[#070B10]/70 border-t border-slate-800 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={handleCancel}
            disabled={busy}
            className="px-4 py-2 text-sm font-medium text-slate-300 hover:text-slate-100 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={busy}
            className="px-4 py-2 text-sm font-semibold text-slate-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            {busy ? 'Executando...' : confirmation.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
