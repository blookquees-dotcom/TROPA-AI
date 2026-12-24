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
  BatteryCharging,
  BatteryMedium,
  MapPin,
  ExternalLink,
  Signal,
  Terminal,
  AlertTriangle,
  Pencil,
  Volume2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { sharedApiUrl } from '../lib/appConfig';
import { collectPcHostInfo } from '../lib/desktopRemoteAgent';
import { companionSounds } from '../lib/companionSounds';
import { saveLocalAlarms, syncAlarmsToDesktop } from '../lib/alarmEngine';

interface DeviceLocationFix {
  lat: number;
  lng: number;
  accuracyM?: number;
  updatedAt: string;
}

interface PairedDeviceView {
  id: string;
  name: string;
  platform: 'windows' | 'android' | 'web';
  osLabel: string;
  role: 'desktop_host' | 'mobile_controller';
  status: 'online' | 'offline';
  executionState: 'idle' | 'running' | 'awaiting_confirmation';
  pcState?: 'idle' | 'listening' | 'thinking' | 'executing' | 'speaking';
  allowRemoteScreen: boolean;
  manufacturer?: string;
  model?: string;
  connectionType?: string;
  batteryPct?: number | null;
  isCharging?: boolean | null;
  locationSharingEnabled?: boolean;
  lastLocation?: DeviceLocationFix | null;
  locationRequestedAt?: string | null;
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
    manufacturer?: string;
    model?: string;
    candidateId: string;
  };
}

interface RemoteTaskView {
  id: string;
  kind: string;
  title: string;
  prompt: string;
  status: 'queued' | 'running' | 'awaiting_confirmation' | 'completed' | 'failed' | 'canceled';
  resultSummary?: string;
  errorMessage?: string;
  confirmationPrompt?: string;
  executedActions?: string[];
  updatedAt: string;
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
  const [tasks, setTasks] = useState<RemoteTaskView[]>([]);
  const [alarms, setAlarms] = useState<PcAlarmView[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCode, setActiveCode] = useState<{
    code: string;
    expiresAt: number;
    pairingId: string;
    pcDeviceId: string;
  } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [locatingId, setLocatingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [pcName, setPcName] = useState(() => {
    try {
      return window.localStorage.getItem('tropa_pc_display_name') || 'Meu PC Windows';
    } catch {
      return 'Meu PC Windows';
    }
  });

  // Alarm creation / editing form
  const [editingAlarmId, setEditingAlarmId] = useState<string | null>(null);
  const [alarmLabel, setAlarmLabel] = useState('');
  const [alarmDate, setAlarmDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [alarmTime, setAlarmTime] = useState('08:00');
  const [alarmRepeat, setAlarmRepeat] = useState<'once' | 'daily' | 'weekdays' | 'weekends'>('once');
  const [alarmMp3Name, setAlarmMp3Name] = useState('');

  const loadAll = useCallback(async () => {
    try {
      const res = await fetch(
        sharedApiUrl(`/api/devices/overview?accountId=${encodeURIComponent(accountId)}`)
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDevices(Array.isArray(data.devices) ? data.devices : []);
        setPending(Array.isArray(data.pendingPairings) ? data.pendingPairings : []);
        setTasks(Array.isArray(data.tasks) ? data.tasks : []);
        const nextAlarms = Array.isArray(data.alarms) ? data.alarms : [];
        setAlarms(nextAlarms);
        saveLocalAlarms(nextAlarms);
        void syncAlarmsToDesktop(nextAlarms);
      }
    } finally {
      setLoading(false);
    }
  }, [accountId]);

  useEffect(() => {
    void collectPcHostInfo().then((info) => {
      try {
        if (!window.localStorage.getItem('tropa_pc_display_name') && info.name) {
          setPcName(info.name);
        }
      } catch {
        // Ignore
      }
    });
  }, []);

  useEffect(() => {
    void loadAll();
    const timer = window.setInterval(() => void loadAll(), 8000);

    let es: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      try {
        es = new EventSource(
          sharedApiUrl(`/api/devices/events?accountId=${encodeURIComponent(accountId)}`)
        );
        const refresh = () => void loadAll();
        es.addEventListener('pairing_updated', refresh);
        es.addEventListener('device_updated', refresh);
        es.addEventListener('device_revoked', refresh);
        es.addEventListener('task_queued', refresh);
        es.addEventListener('task_updated', refresh);
        es.addEventListener('location_updated', refresh);
        es.addEventListener('alarm_updated', refresh);
      } catch {
        es = null;
      }
    }

    return () => {
      window.clearInterval(timer);
      es?.close();
    };
  }, [accountId, loadAll]);

  const handleGenerateCode = async () => {
    setGenerating(true);
    setFeedback(null);
    try {
      const displayName = pcName.trim() || 'Meu PC Windows';
      try {
        window.localStorage.setItem('tropa_pc_display_name', displayName);
      } catch {
        // Ignore
      }
      const hostInfo = await collectPcHostInfo();
      const res = await fetch(sharedApiUrl('/api/devices/pairing/create'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountId,
          pcDeviceId: hostInfo.pcDeviceId,
          pcName: displayName,
          pcOsLabel: hostInfo.osLabel,
          pcManufacturer: hostInfo.manufacturer,
          pcModel: hostInfo.model,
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
          text: 'Código temporário de 6 dígitos gerado (uso único, válido por 5 min). Digite no app Android e confirme aqui.',
        });
        onAuditLog?.('Código de pareamento gerado', displayName, 'security');
        await loadAll();
      } else {
        setFeedback({ ok: false, text: data?.error || 'Erro ao gerar código de pareamento.' });
      }
    } finally {
      setGenerating(false);
    }
  };

  const handlePairingDecision = async (pairingId: string, decision: 'confirm' | 'reject') => {
    const res = await fetch(
      sharedApiUrl(`/api/devices/pairing/${encodeURIComponent(pairingId)}/decision`),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, decision }),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      setFeedback({
        ok: true,
        text:
          decision === 'confirm'
            ? 'Celular Android autorizado e conectado em tempo real!'
            : 'Solicitação de conexão recusada.',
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
    const res = await fetch(
      sharedApiUrl(`/api/devices/${encodeURIComponent(dev.id)}/remote-screen`),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, allow: next }),
      }
    );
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

  const handleRequestLocation = async (dev: PairedDeviceView) => {
    setLocatingId(dev.id);
    setFeedback(null);
    try {
      const res = await fetch(
        sharedApiUrl(`/api/devices/${encodeURIComponent(dev.id)}/location-request`),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ accountId }),
        }
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.ok) {
        setFeedback({
          ok: true,
          text: `Atualização de localização solicitada para ${dev.name}. Aguardando resposta do celular.`,
        });
        await loadAll();
      } else {
        setFeedback({
          ok: false,
          text:
            data?.error ||
            'Não foi possível solicitar a localização. Verifique se o compartilhamento está ativado no Android.',
        });
      }
    } finally {
      setLocatingId(null);
    }
  };

  const handleConfirmRemoteTask = async (taskId: string, approved: boolean) => {
    const res = await fetch(
      sharedApiUrl(`/api/devices/tasks/${encodeURIComponent(taskId)}/confirm`),
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, approved }),
      }
    );
    if (res.ok) {
      setFeedback({
        ok: true,
        text: approved
          ? 'Comando sensível aprovado e enviado para execução.'
          : 'Comando sensível cancelado.',
      });
      await loadAll();
    }
  };

  const handleRevoke = async (dev: PairedDeviceView) => {
    const res = await fetch(
      sharedApiUrl(
        `/api/devices/${encodeURIComponent(dev.id)}?accountId=${encodeURIComponent(accountId)}`
      ),
      { method: 'DELETE' }
    );
    if (res.ok) {
      setFeedback({ ok: true, text: `Dispositivo "${dev.name}" revogado e desconectado.` });
      onAuditLog?.('Dispositivo revogado', dev.name, 'security');
      await loadAll();
    }
  };

  const handleCreateAlarm = async () => {
    const hostPc = devices.find((d) => d.role === 'desktop_host');
    const url = editingAlarmId
      ? sharedApiUrl(`/api/alarms/${encodeURIComponent(editingAlarmId)}`)
      : sharedApiUrl('/api/alarms');
    const method = editingAlarmId ? 'PATCH' : 'POST';
    const res = await fetch(url, {
      method,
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
      const savedLabel = alarmLabel.trim() || 'Alarme TROPA';
      const wasEditing = Boolean(editingAlarmId);
      setEditingAlarmId(null);
      setAlarmLabel('');
      setAlarmMp3Name('');
      setFeedback({
        ok: true,
        text: wasEditing
          ? `Alarme "${savedLabel}" atualizado para ${alarmDate} às ${alarmTime}.`
          : `Alarme "${savedLabel}" agendado para ${alarmDate} às ${alarmTime}.`,
      });
      await loadAll();
    }
  };

  const handleStartEditAlarm = (alarm: PcAlarmView) => {
    setEditingAlarmId(alarm.id);
    setAlarmLabel(alarm.label);
    setAlarmDate(alarm.dateIso);
    setAlarmTime(alarm.timeHm);
    setAlarmRepeat(alarm.repeat);
    setAlarmMp3Name(alarm.customMp3Name || '');
  };

  const handleTestAlarmSound = () => {
    companionSounds.playAlarmChime(2);
    void window.tropaDesktop?.alarmsTestSound?.().catch(() => {});
    setFeedback({
      ok: true,
      text: 'Som de alarme reproduzido para teste.',
    });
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
    await fetch(
      sharedApiUrl(
        `/api/alarms/${encodeURIComponent(alarm.id)}?accountId=${encodeURIComponent(accountId)}`
      ),
      { method: 'DELETE' }
    );
    await window.tropaDesktop?.alarmsDelete?.(alarm.id).catch(() => {});
    if (editingAlarmId === alarm.id) {
      setEditingAlarmId(null);
      setAlarmLabel('');
    }
    await loadAll();
  };

  const mobileDevices = devices.filter((d) => d.role === 'mobile_controller');
  const hostDevices = devices.filter((d) => d.role === 'desktop_host');

  return (
    <div className="space-y-5">
      {/* Pairing Code Generator (6 digits) */}
      <section className="rounded-2xl border border-red-900/60 bg-[#0E0E10] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Smartphone className="w-5 h-5 text-red-500" />
              Parear celular Android (TROPA AI Mobile)
            </h3>
            <p className="text-xs text-zinc-400">
              Gere um código de 6 dígitos (uso único, válido por 5 min). Digite na aba CONECTAR do app Android e confirme explicitamente aqui.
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
            placeholder="Nome deste computador (ex.: PC Principal)"
            className="flex-1 bg-[#060607] border border-zinc-800 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-red-600"
          />
          <button
            type="button"
            disabled={generating}
            onClick={() => void handleGenerateCode()}
            className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
            <span>Gerar código de 6 dígitos</span>
          </button>
        </div>

        {activeCode && (
          <div className="rounded-xl border border-red-600/70 bg-red-950/25 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <span className="text-[11px] uppercase tracking-wider text-red-300 font-semibold">
                Código temporário de uso único (6 dígitos)
              </span>
              <p className="text-4xl font-mono font-bold tracking-[0.28em] text-white">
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
                  Confirmar conexão de celular Android
                </p>
                <p className="text-amber-100">
                  <strong>{p.mobileCandidate?.deviceName}</strong>
                  {p.mobileCandidate?.manufacturer || p.mobileCandidate?.model
                    ? ` (${[p.mobileCandidate?.manufacturer, p.mobileCandidate?.model].filter(Boolean).join(' ')})`
                    : ''}{' '}
                  · {p.mobileCandidate?.osLabel} pediu acesso para controlar <strong>{p.pcName}</strong>.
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
          {feedback.ok ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          ) : (
            <XCircle className="w-4 h-4 text-red-400 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Find My Phone (Localizar Celular) */}
      {mobileDevices.length > 0 && (
        <section className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-4">
          <div className="space-y-0.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <MapPin className="w-4 h-4 text-red-400" />
              Localizar celular (com autorização do usuário)
            </h3>
            <p className="text-xs text-zinc-400">
              A localização só é exibida quando o usuário ativa manualmente “Compartilhar localização” na aba CONECTAR do app Android.
            </p>
          </div>
          <div className="space-y-3">
            {mobileDevices.map((mob) => {
              const loc = mob.lastLocation;
              const mapsUrl = loc
                ? `https://www.google.com/maps?q=${encodeURIComponent(`${loc.lat},${loc.lng}`)}`
                : null;
              return (
                <div
                  key={`loc-${mob.id}`}
                  className="rounded-xl border border-zinc-800 bg-[#060607] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1 text-xs">
                    <p className="font-semibold text-white">
                      {mob.name}
                      {mob.manufacturer || mob.model
                        ? ` · ${[mob.manufacturer, mob.model].filter(Boolean).join(' ')}`
                        : ''}
                    </p>
                    {!mob.locationSharingEnabled ? (
                      <p className="text-zinc-400">
                        Compartilhamento de localização desativado no celular.
                      </p>
                    ) : loc ? (
                      <div className="space-y-0.5 text-zinc-300">
                        <p className="font-mono text-[11px]">
                          {loc.lat.toFixed(6)}, {loc.lng.toFixed(6)}
                          {typeof loc.accuracyM === 'number' ? ` (±${loc.accuracyM} m)` : ''}
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          Atualizado em {new Date(loc.updatedAt).toLocaleString('pt-BR')}
                        </p>
                      </div>
                    ) : (
                      <p className="text-zinc-400">
                        Compartilhamento ativo, mas nenhuma coordenada foi enviada ainda.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {mapsUrl && mob.locationSharingEnabled && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-100 inline-flex items-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>Abrir no mapa</span>
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={!mob.locationSharingEnabled || locatingId === mob.id}
                      onClick={() => void handleRequestLocation(mob)}
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-40 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                    >
                      {locatingId === mob.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <MapPin className="w-3.5 h-3.5" />
                      )}
                      <span>Solicitar atualização</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Connected Devices List with Real Telemetry */}
      <section className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-4">
        <h3 className="text-sm font-bold text-white">Meus dispositivos ({devices.length})</h3>
        {loading ? (
          <p className="text-xs text-zinc-500">Carregando dispositivos...</p>
        ) : devices.length === 0 ? (
          <p className="text-xs text-zinc-500 border border-dashed border-zinc-800 rounded-xl p-6 text-center">
            Nenhum dispositivo conectado ainda. Gere um código de 6 dígitos acima para conectar seu Android.
          </p>
        ) : (
          <div className="space-y-2.5">
            {devices.map((dev) => {
              const hardwareLabel = [dev.manufacturer, dev.model].filter(Boolean).join(' ');
              return (
                <div
                  key={dev.id}
                  className="rounded-xl border border-zinc-800 bg-[#060607] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0">
                      {dev.role === 'desktop_host' ? (
                        <Monitor className="w-5 h-5 text-red-400" />
                      ) : (
                        <Smartphone className="w-5 h-5 text-zinc-200" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-white truncate">{dev.name}</p>
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded inline-flex items-center gap-1 ${
                            dev.status === 'online'
                              ? 'bg-emerald-950/60 text-emerald-300'
                              : 'bg-zinc-900 text-zinc-400'
                          }`}
                        >
                          {dev.status === 'online' ? (
                            <Wifi className="w-3 h-3" />
                          ) : (
                            <WifiOff className="w-3 h-3" />
                          )}
                          {dev.status === 'online' ? 'Online' : 'Offline'}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400">
                        {hardwareLabel ? `${hardwareLabel} · ` : ''}
                        {dev.osLabel} · {dev.role === 'desktop_host' ? 'Host PC' : 'Celular Android'}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-500">
                        {dev.connectionType && (
                          <span className="inline-flex items-center gap-1 text-zinc-300">
                            <Signal className="w-3 h-3 text-zinc-400" />
                            {dev.connectionType}
                          </span>
                        )}
                        {typeof dev.batteryPct === 'number' && (
                          <span className="inline-flex items-center gap-1 text-zinc-300">
                            {dev.isCharging ? (
                              <BatteryCharging className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <BatteryMedium className="w-3.5 h-3.5 text-zinc-400" />
                            )}
                            {dev.batteryPct}%{dev.isCharging ? ' (carregando)' : ''}
                          </span>
                        )}
                        <span>
                          Visto em {new Date(dev.lastSeenAt).toLocaleString('pt-BR')}
                        </span>
                      </div>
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
                        {dev.allowRemoteScreen ? (
                          <Eye className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {dev.allowRemoteScreen ? 'Tela remota: Permitida' : 'Tela remota: Bloqueada'}
                        </span>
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
              );
            })}
          </div>
        )}
        {hostDevices.length > 0 && (
          <p className="text-[11px] text-zinc-500">
            Por segurança, a tela deste PC nunca é transmitida sem a permissão explícita “Tela remota: Permitida”.
          </p>
        )}
      </section>

      {/* Remote Task Activity (Android -> Windows) */}
      {tasks.length > 0 && (
        <section className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Terminal className="w-4 h-4 text-red-400" />
            Atividade remota recente ({Math.min(tasks.length, 8)})
          </h3>
          <div className="space-y-2">
            {tasks.slice(0, 8).map((t) => (
              <div
                key={t.id}
                className="rounded-xl border border-zinc-800 bg-[#060607] p-3.5 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-white">{t.prompt || t.title}</p>
                  <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-zinc-900 text-zinc-300">
                    {t.status}
                  </span>
                </div>
                {t.status === 'awaiting_confirmation' && (
                  <div className="rounded-lg border border-amber-700/70 bg-amber-950/30 p-3 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-amber-100 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                      <span>{t.confirmationPrompt || 'Esta ação exige confirmação.'}</span>
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleConfirmRemoteTask(t.id, false)}
                        className="px-3 py-1 rounded-lg border border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleConfirmRemoteTask(t.id, true)}
                        className="px-3 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold"
                      >
                        Autorizar
                      </button>
                    </div>
                  </div>
                )}
                {(t.errorMessage || t.resultSummary) && (
                  <p className={t.errorMessage ? 'text-red-300' : 'text-zinc-400'}>
                    {t.errorMessage || t.resultSummary}
                  </p>
                )}
                {t.executedActions && t.executedActions.length > 0 && (
                  <p className="text-[11px] text-emerald-300">
                    Executado: {t.executedActions.join(' · ')}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* PC Alarms */}
      <section className="rounded-2xl border border-zinc-800 bg-[#0E0E10] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-red-400" />
              Alarmes no computador
            </h3>
            <p className="text-xs text-zinc-400">
              Agendador persistente com notificação nativa e som real. O computador precisa estar ligado e com o TROPA AI em execução.
            </p>
          </div>
          <button
            type="button"
            onClick={handleTestAlarmSound}
            className="px-3 py-1.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs text-zinc-200 inline-flex items-center gap-1.5 shrink-0"
          >
            <Volume2 className="w-3.5 h-3.5 text-amber-400" />
            <span>Testar som</span>
          </button>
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
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCreateAlarm()}
              className="flex-1 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{editingAlarmId ? 'Salvar' : 'Criar alarme'}</span>
            </button>
            {editingAlarmId && (
              <button
                type="button"
                onClick={() => {
                  setEditingAlarmId(null);
                  setAlarmLabel('');
                }}
                className="px-3 py-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-zinc-300"
              >
                Cancelar
              </button>
            )}
          </div>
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
                      {a.dateIso} às {a.timeHm} · {a.repeat} · Origem:{' '}
                      {a.source === 'android' ? 'Celular Android' : 'PC'}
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
                    title={a.enabled ? 'Ativo' : 'Pausado'}
                  />
                  <button
                    type="button"
                    onClick={() => handleStartEditAlarm(a)}
                    title="Editar alarme"
                    className="p-1.5 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteAlarm(a)}
                    title="Excluir alarme"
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
