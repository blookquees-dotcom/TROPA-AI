import { useCallback, useEffect, useState } from 'react';
import {
  Smartphone,
  Monitor,
  KeyRound,
  CheckCircle2,
  XCircle,
  Trash2,
  RefreshCw,
  ShieldCheck,
  Bell,
  Plus,
  Copy,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Clock,
  Wifi,
  WifiOff,
  Music,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { sharedApiUrl } from '../lib/appConfig';

interface PairedDeviceView {
  id: string;
  name: string;
  platform: 'windows' | 'android' | 'web';
  osLabel: string;
  role: 'desktop_host' | 'mobile_controller';
  status: 'online' | 'offline';
  executionState: 'idle' | 'running' | 'awaiting_confirmation';
  allowRemoteScreen: boolean;
  lastSeenAt: string;
  pairedAt: string;
}

interface PendingPairingView {
  id: string;
  pcDeviceId: string;
  pcName: string;
  expiresAt: number;
  mobileCandidate?: {
    deviceName: string;
    osLabel: string;
    candidateId: string;
  };
}

interface PcAlarmView {
  id: string;
  label: string;
  dateIso: string;
  timeHm: string;
  repeat: 'once' | 'daily' | 'weekdays' | 'weekends';
  soundMode: 'default_chime' | 'custom_mp3';
  customMp3Name?: string;
  enabled: boolean;
  source: 'desktop' | 'android';
}

interface ConnectedDevicesTabProps {
  user: User | null;
  onAuditLog?: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

export function ConnectedDevicesTab({ user, onAuditLog }: ConnectedDevicesTabProps) {
  const accountId = user?.uid || user?.email || 'default-account';
  const [devices, setDevices] = useState<PairedDeviceView[]>([]);
  const [pending, setPending] = useState<PendingPairingView[]>([]);
  const [alarms, setAlarms] = useState<PcAlarmView[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCode, setActiveCode] = useState<{ code: string; expiresAt: number; pairingId: string; pcDeviceId: string } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [pcName, setPcName] = useState(() => {
    try {
      return window.localStorage.getItem('tropa_pc_display_name') || 'Meu PC Windows';
    } catch {
      return 'Meu PC Windows';
    }
  });

  // Alarm creation form
  const [alarmLabel, setAlarmLabel] = useState('');
  const [alarmDate, setAlarmDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [alarmTime, setAlarmTime] = useState('08:00');
  const [alarmRepeat, setAlarmRepeat] = useState<'once' | 'daily' | 'weekdays' | 'weekends'>('once');
  const [alarmMp3Name, setAlarmMp3Name] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const res = await fetch(sharedApiUrl(`/api/devices/overview?accountId=${encodeURIComponent(accountId)}`));
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDevices(Array.isArray(data.devices) ? data.devices : []);
        setPending(Array.isArray(data.pendingPairings) ? data.pendingPairings : []);
        setAlarms(Array.isArray(data.alarms) ? data.alarms : []);
      }
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void loadAll();
    const timer = window.setInterval(() => void loadAll(), 5000);
    return () => window.clearInterval(timer);
  }, [loadAll]);

  const handleGenerateCode = async () => {
    setGenerating(true);
    setFeedback(null);
    try {
      try {
        window.localStorage.setItem('tropa_pc_display_name', pcName.trim() || 'Meu PC Windows');
      } catch {
        // Ignore
      }
      const res = await fetch(sharedApiUrl('/api/devices/pairing/create'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId,
          pcName: pcName.trim() || 'Meu PC Windows',
          pcOsLabel: window.tropaDesktop?.isDesktopApp ? 'Windows 11 Desktop' : 'Navegador Web',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.code) {
        setActiveCode({
          code: data.code,
          expiresAt: data.expiresAt,
          pairingId: data.pairingId,
          pcDeviceId: data.pcDeviceId,
        });
        setFeedback({
          ok: true,
          text: 'Código temporário gerado (uso único, válido por 5 minutos). Digite no app Android e confirme aqui.',
        });
        onAuditLog?.('Código de pareamento gerado', pcName, 'security');
        await loadAll();
      } else {
        setFeedback({ ok: false, text: data?.error || 'Erro ao gerar código de pareamento.' });
      }
    } finally {
      setGenerating(false);
    }
  };

  const handlePairingDecision = async (pairingId: string, decision: 'confirm' | 'reject') => {
    const res = await fetch(sharedApiUrl(`/api/devices/pairing/${encodeURIComponent(pairingId)}/decision`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, decision }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      setFeedback({
        ok: true,
        text: decision === 'confirm' ? 'Dispositivo Android autorizado e conectado!' : 'Solicitação de conexão recusada.',
      });
      setActiveCode(null);
      onAuditLog?.(
        decision === 'confirm' ? 'Android pareado' : 'Pareamento recusado',
        `Solicitação ${pairingId}`,
        'security'
      );
      await loadAll();
    } else {
      setFeedback({ ok: false, text: data?.error || 'Não foi possível processar solicitação.' });
    }
  };

  const handleToggleRemoteScreen = async (dev: PairedDeviceView) => {
    const next = !dev.allowRemoteScreen;
    const res = await fetch(sharedApiUrl(`/api/devices/${encodeURIComponent(dev.id)}/remote-screen`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, allow: next }),
    });
    if (res.ok) {
      setFeedback({
        ok: true,
        text: next
          ? 'Captura de tela remota autorizada sob demanda para este PC.'
          : 'Captura de tela remota bloqueada.',
      });
      await loadAll();
    }
  };

  const handleRevoke = async (dev: PairedDeviceView) => {
    const res = await fetch(sharedApiUrl(`/api/devices/${encodeURIComponent(dev.id)}?accountId=${encodeURIComponent(accountId)}`), {
      method: 'DELETE',
    });
    if (res.ok) {
      setFeedback({ ok: true, text: `Dispositivo "${dev.name}" revogado e desconectado.` });
      onAuditLog?.('Dispositivo revogado', dev.name, 'security');
      await loadAll();
    }
  };

  const handleCreateAlarm = async () => {
    const hostPc = devices.find((d) => d.role === 'desktop_host');
    const res = await fetch(sharedApiUrl('/api/alarms'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accountId,
        targetPcId: hostPc?.id || 'pc-default',
        label: alarmLabel.trim() || 'Alarme TROPA',
        dateIso: alarmDate,
        timeHm: alarmTime,
        repeat: alarmRepeat,
        soundMode: alarmMp3Name ? 'custom_mp3' : 'default_chime',
        customMp3Name: alarmMp3Name || undefined,
        enabled: true,
      }),
    });
    if (res.ok) {
      setAlarmLabel('');
      setFeedback({ ok: true, text: `Alarme "${alarmLabel.trim() || 'Alarme TROPA'}" agendado para ${alarmDate} às ${alarmTime}.` });
      await loadAll();
    }
  };

  const handleToggleAlarm = async (alarm: PcAlarmView) => {
    await fetch(sharedApiUrl(`/api/alarms/${encodeURIComponent(alarm.id)}`), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accountId, enabled: !alarm.enabled }),
    });
    await loadAll();
  };

  const handleDeleteAlarm = async (alarm: PcAlarmView) => {
    await fetch(sharedApiUrl(`/api/alarms/${encodeURIComponent(alarm.id)}?accountId=${encodeURIComponent(accountId)}`), {
      method: 'DELETE',
    });
    await loadAll();
  };

  const hostDevices = devices.filter((d) => d.role === 'desktop_host');

  return (
    <div className="space-y-5">
      {/* Pairing Code Generator */}
      <section className="rounded-2xl border border-red-900/60 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-red-500" />
              Parear celular Android (TROPA AI Mobile)
            </h3>
            <p className="text-xs text-zinc-400">
              Gere um código temporário de uso único (5 min). Depois de digitar no celular, você deverá confirmar explicitamente aqui no PC.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="px-3 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-800 text-xs text-zinc-200 inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Atualizar</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={pcName}
            onChange={(e) => setPcName(e.target.value)}
            placeholder="Nome deste computador (ex.: PC Gamer)"
            className="flex-1 bg-[#060607] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-red-600"
          />
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateCode()}
            className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
            <span>Gerar código de pareamento</span>
          </button>
        </div>

        {activeCode && (
          <div className="rounded-xl border border-red-600/70 bg-red-950/25 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <span className="text-[11px] uppercase tracking-wider text-red-300 font-semibold">
                Código temporário de uso único
              </span>
              <p className="text-3xl font-mono font-bold tracking-[0.18em] text-white">
                {activeCode.code}
              </p>
              <span className="text-[11px] text-zinc-400">
                Expira às {new Date(activeCode.expiresAt).toLocaleTimeString('pt-BR')} · Protegido contra tentativas repetidas
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(activeCode.code);
                setCopiedCode(true);
                window.setTimeout(() => setCopiedCode(false), 1800);
              }}
              className="px-3.5 py-2 rounded-xl border border-red-700/70 hover:bg-red-900/40 text-xs text-white inline-flex items-center gap-1.5"
            >
              {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedCode ? 'Copiado!' : 'Copiar'}</span>
            </button>
          </div>
        )}

        {/* Pending PC Confirmations */}
        {pending
          .filter((p) => p.mobileCandidate)
          .map((p) => (
            <div
              key={p.id}
              className="rounded-xl border border-amber-600/80 bg-amber-950/30 p-4 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-0.5 text-xs">
                <p className="font-bold text-amber-200 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-amber-400" />
                  Confirmar conexão de novo celular
                </p>
                <p className="text-amber-100">
                  <strong>{p.mobileCandidate?.deviceName}</strong> ({p.mobileCandidate?.osLabel}) inseriu o código para controlar <strong>{p.pcName}</strong>.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handlePairingDecision(p.id, 'reject')}
                  className="px-3.5 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200"
                >
                  Recusar
                </button>
                <button
                  type="button"
                  onClick={() => void handlePairingDecision(p.id, 'confirm')}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white"
                >
                  Confirmar pareamento
                </button>
              </div>
            </div>
          ))}
      </section>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center gap-2 ${
            feedback.ok
              ? 'border-emerald-800/70 bg-emerald-950/25 text-emerald-200'
              : 'border-red-800/70 bg-red-950/30 text-red-200'
          }`}
        >
          {feedback.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <XCircle className="w-4 h-4 text-red-400" />}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Connected Devices List */}
      <section className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-4">
        <h3 className="text-sm font-bold text-white">Meus dispositivos ({devices.length})</h3>
        {loading ? (
          <p className="text-xs text-zinc-500">Carregando dispositivos...</p>
        ) : devices.length === 0 ? (
          <p className="text-xs text-zinc-500 border border-dashed border-zinc-800 rounded-xl p-6 text-center">
            Nenhum dispositivo conectado ainda. Gere um código acima para conectar seu Android.
          </p>
        ) : (
          <div className="space-y-2.5">
            {devices.map((dev) => (
              <div
                key={dev.id}
                className="rounded-xl border border-zinc-800 bg-[#060607] p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
                    {dev.role === 'desktop_host' ? (
                      <Monitor className="w-5 h-5 text-red-400" />
                    ) : (
                      <Smartphone className="w-5 h-5 text-zinc-200" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-white truncate">{dev.name}</p>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded inline-flex items-center gap-1 ${
                          dev.status === 'online'
                            ? 'bg-emerald-950/60 text-emerald-300'
                            : 'bg-zinc-900 text-zinc-400'
                        }`}
                      >
                        {dev.status === 'online' ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
                        {dev.status === 'online' ? 'Online' : 'Offline'}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-500">
                      {dev.osLabel} · {dev.role === 'desktop_host' ? 'Host PC' : 'Controlador Mobile'} · Última conexão:{' '}
                      {new Date(dev.lastSeenAt).toLocaleString('pt-BR')}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {dev.role === 'desktop_host' && (
                    <button
                      type="button"
                      onClick={() => void handleToggleRemoteScreen(dev)}
                      className={`px-3 py-1.5 rounded-lg border text-xs inline-flex items-center gap-1.5 ${
                        dev.allowRemoteScreen
                          ? 'border-emerald-700/70 bg-emerald-950/40 text-emerald-300'
                          : 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                      }`}
                    >
                      {dev.allowRemoteScreen ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                      <span>{dev.allowRemoteScreen ? 'Tela remota: Permitida' : 'Tela remota: Bloqueada'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleRevoke(dev)}
                    className="px-3 py-1.5 rounded-lg border border-red-900/70 hover:bg-red-950/50 text-xs text-red-300 inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Revogar</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {hostDevices.length > 0 && (
          <p className="text-[11px] text-zinc-500">
            Por segurança, a tela deste PC nunca é transmitida sem a permissão explícita “Tela remota: Permitida” ativada acima.
          </p>
        )}
      </section>

      {/* PC Alarms */}
      <section className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-4">
        <div className="space-y-0.5">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Bell className="w-4 h-4 text-red-400" />
            Alarmes no computador
          </h3>
          <p className="text-xs text-zinc-400">
            Alarmes criados pelo PC ou pelo app Android. O computador precisa estar ligado e com o TROPA AI operacional para o alarme tocar.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
          <input
            type="text"
            value={alarmLabel}
            onChange={(e) => setAlarmLabel(e.target.value)}
            placeholder="Nome do alarme"
            className="bg-[#060607] border border-zinc-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-red-600"
          />
          <input
            type="date"
            value={alarmDate}
            onChange={(e) => setAlarmDate(e.target.value)}
            className="bg-[#060607] border border-zinc-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-red-600"
          />
          <input
            type="time"
            value={alarmTime}
            onChange={(e) => setAlarmTime(e.target.value)}
            className="bg-[#060607] border border-zinc-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-red-600"
          />
          <select
            value={alarmRepeat}
            onChange={(e) => setAlarmRepeat(e.target.value as PcAlarmView['repeat'])}
            className="bg-[#060607] border border-zinc-800 rounded-xl px-3 py-2 text-white focus:outline-none focus:border-red-600"
          >
            <option value="once">Uma vez</option>
            <option value="daily">Diariamente</option>
            <option value="weekdays">Dias úteis</option>
            <option value="weekends">Fins de semana</option>
          </select>
          <button
            type="button"
            onClick={() => void handleCreateAlarm()}
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Criar alarme</span>
          </button>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-zinc-400 cursor-pointer">
          <Music className="w-3.5 h-3.5 text-zinc-500" />
          <span>Usar MP3 local (opcional):</span>
          <input
            type="file"
            accept="audio/mpeg,audio/mp3"
            className="text-[11px] text-zinc-300"
            onChange={(e) => setAlarmMp3Name(e.target.files?.[0]?.name || '')}
          />
        </label>

        {alarms.length > 0 && (
          <div className="space-y-2 pt-2">
            {alarms.map((a) => (
              <div
                key={a.id}
                className="rounded-xl border border-zinc-800 bg-[#060607] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-red-400" />
                  <div>
                    <p className="font-semibold text-white">{a.label}</p>
                    <p className="text-[11px] text-zinc-400">
                      {a.dateIso} às {a.timeHm} · {a.repeat} · Origem: {a.source === 'android' ? 'Celular Android' : 'PC'}
                      {a.customMp3Name ? ` · Som: ${a.customMp3Name}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={a.enabled}
                    onChange={() => void handleToggleAlarm(a)}
                    className="accent-red-600"
                  />
                  <button
                    type="button"
                    onClick={() => void handleDeleteAlarm(a)}
                    className="p-1.5 rounded-lg hover:bg-red-950/60 text-zinc-400 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
