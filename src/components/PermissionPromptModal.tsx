import {
  Mic,
  Monitor,
  FolderOpen,
  Globe,
  MousePointer2,
  AppWindow,
  Terminal,
  Wifi,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { PermissionCapability, PermissionRequest, PermissionResolution } from '../types';
import { getPermissionMeta } from '../lib/permissions';

interface PermissionPromptModalProps {
  request: PermissionRequest | null;
  onResolve: (resolution: PermissionResolution) => void;
}

const ICON_MAP: Record<PermissionCapability, typeof Mic> = {
  microphone: Mic,
  screen_capture: Monitor,
  file_access: FolderOpen,
  browser_automation: Globe,
  mouse_keyboard: MousePointer2,
  app_launching: AppWindow,
  powershell: Terminal,
  network_access: Wifi,
};

export function PermissionPromptModal({ request, onResolve }: PermissionPromptModalProps) {
  if (!request) return null;

  const meta = getPermissionMeta(request.capability);
  const Icon = ICON_MAP[request.capability] || ShieldAlert;

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="permission-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-red-900/70 bg-[#09090B] shadow-[0_24px_80px_rgba(220,38,38,0.22)] overflow-hidden">
        <div className="p-6 space-y-5">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-xl bg-red-950/70 border border-red-800/80 flex items-center justify-center text-red-400 shrink-0">
              <Icon className="w-6 h-6" />
            </div>
            <div className="space-y-1 min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-red-400">
                Permissão solicitada
              </p>
              <h2
                id="permission-modal-title"
                className="font-display text-lg font-bold text-white leading-snug"
              >
                {meta.title}
              </h2>
              <p className="text-xs text-zinc-400 leading-relaxed">{request.reason}</p>
            </div>
          </div>

          {request.operationDetail && (
            <div className="rounded-xl border border-zinc-800 bg-[#050505] px-3.5 py-2.5 space-y-1">
              <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                Operação
              </p>
              <p className="text-xs font-mono text-zinc-200 break-words">
                {request.operationDetail}
              </p>
            </div>
          )}

          <div className="rounded-xl border border-zinc-800/90 bg-[#101013] px-3.5 py-3 flex items-start gap-2.5">
            {meta.risk === 'high' || request.requiresElevation ? (
              <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" />
            )}
            <p className="text-[11px] text-zinc-300 leading-relaxed">
              {request.requiresElevation
                ? 'Esta operação requer privilégios de administrador no Windows. Ao continuar, o próprio Windows exibirá seu aviso nativo de segurança (UAC).'
                : meta.windowsNote}
            </p>
          </div>

          <div className="grid grid-cols-1 gap-2 pt-1">
            <button
              type="button"
              onClick={() => onResolve('allow_once')}
              className="w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold tracking-wide uppercase transition-colors"
            >
              ALLOW ONCE
            </button>
            <button
              type="button"
              onClick={() => onResolve('always_allow')}
              className="w-full py-2.5 px-4 rounded-xl bg-[#18181B] hover:bg-zinc-800 border border-zinc-700 text-white text-xs font-bold tracking-wide uppercase transition-colors"
            >
              ALWAYS ALLOW
            </button>
            <button
              type="button"
              onClick={() => onResolve('deny')}
              className="w-full py-2.5 px-4 rounded-xl bg-transparent hover:bg-red-950/40 border border-red-900/60 text-red-300 text-xs font-bold tracking-wide uppercase transition-colors"
            >
              DENY
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
