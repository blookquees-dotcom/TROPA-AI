export type AlarmRepeatMode = 'once' | 'daily' | 'weekdays' | 'weekends';

export interface PersistentAlarmItem {
  id: string;
  label: string;
  dateIso: string; // YYYY-MM-DD
  timeHm: string;  // HH:mm
  repeat: AlarmRepeatMode;
  soundMode?: 'default_chime' | 'custom_mp3';
  customMp3Name?: string;
  enabled: boolean;
  source?: 'desktop' | 'android' | 'chat';
  createdAt?: string;
  lastTriggeredKey?: string;
}

const LOCAL_ALARM_KEY = 'tropa_persistent_alarms_v1';

export function formatLocalDateIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatLocalTimeHm(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${min}`;
}

export function loadLocalAlarms(): PersistentAlarmItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(LOCAL_ALARM_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalAlarms(alarms: PersistentAlarmItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_ALARM_KEY, JSON.stringify(alarms));
  } catch {
    // Ignore storage quota errors
  }
}

export function shouldAlarmFireAt(alarm: PersistentAlarmItem, now: Date): boolean {
  if (!alarm.enabled) return false;
  const currentTime = formatLocalTimeHm(now);
  if (alarm.timeHm !== currentTime) return false;
  const todayIso = formatLocalDateIso(now);
  const triggerKey = `${todayIso} ${currentTime}`;
  if (alarm.lastTriggeredKey === triggerKey) return false;
  const day = now.getDay(); // 0=Sun..6=Sat
  switch (alarm.repeat) {
    case 'daily':
      return true;
    case 'weekdays':
      return day >= 1 && day <= 5;
    case 'weekends':
      return day === 0 || day === 6;
    case 'once':
    default:
      return alarm.dateIso === todayIso;
  }
}

/**
 * Parses common Portuguese/English alarm phrases into structured date/time.
 * Returns null if time is missing so the agent asks the user before creating.
 */
export function parseAlarmIntentPtBr(rawText: string, now = new Date()): {
  label: string;
  dateIso: string;
  timeHm: string;
  repeat: AlarmRepeatMode;
} | null {
  const norm = String(rawText || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

  // Match HH:mm or HHh or "as 8 horas" / "8h30"
  const timeMatch = norm.match(/\b(?:as|para|at)?\s*(\d{1,2})\s*(?:h|:)\s*(\d{2})?\b|\b(?:as|para)\s+(\d{1,2})\s*(?:hora|horas)\b/);
  let hour: number | null = null;
  let minute = 0;

  if (timeMatch) {
    const hStr = timeMatch[1] ?? timeMatch[3];
    const mStr = timeMatch[2];
    const parsedH = Number(hStr);
    const parsedM = mStr ? Number(mStr) : 0;
    if (Number.isFinite(parsedH) && parsedH >= 0 && parsedH <= 23 && parsedM >= 0 && parsedM <= 59) {
      hour = parsedH;
      minute = parsedM;
    }
  }

  // Support "da tarde" / "da noite" heuristic for 1..11
  if (hour !== null && hour >= 1 && hour <= 11 && /\b(da tarde|a tarde|da noite|a noite|pm)\b/.test(norm)) {
    hour += 12;
  }
  if (hour === null) return null;

  let repeat: AlarmRepeatMode = 'once';
  if (/\b(todo dia|todos os dias|diariamente|every day|daily)\b/.test(norm)) {
    repeat = 'daily';
  } else if (/\b(dias uteis|segunda a sexta|weekdays)\b/.test(norm)) {
    repeat = 'weekdays';
  } else if (/\b(fim de semana|fins de semana|weekends)\b/.test(norm)) {
    repeat = 'weekends';
  }

  const target = new Date(now.getTime());
  const dateIsoMatch = norm.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  const dateBrMatch = norm.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);

  if (dateIsoMatch) {
    target.setFullYear(Number(dateIsoMatch[1]), Number(dateIsoMatch[2]) - 1, Number(dateIsoMatch[3]));
  } else if (dateBrMatch) {
    const d = Number(dateBrMatch[1]);
    const m = Number(dateBrMatch[2]) - 1;
    let y = dateBrMatch[3] ? Number(dateBrMatch[3]) : now.getFullYear();
    if (y < 100) y += 2000;
    target.setFullYear(y, m, d);
  } else if (/\bdepois de amanha\b/.test(norm)) {
    target.setDate(target.getDate() + 2);
  } else if (/\b(amanha|tomorrow)\b/.test(norm)) {
    target.setDate(target.getDate() + 1);
  } else if (!/\bhoje|today\b/.test(norm) && repeat === 'once') {
    // If requested time already passed today, schedule for tomorrow
    const candidate = new Date(now.getTime());
    candidate.setHours(hour, minute, 0, 0);
    if (candidate.getTime() <= now.getTime()) {
      target.setDate(target.getDate() + 1);
    }
  }

  const timeHm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  const dateIso = formatLocalDateIso(target);

  // Extract optional custom label after "chamado" / "com nome" / "sobre" / "para lembrar"
  let label = 'Alarme TROPA';
  const labelMatch = rawText.match(/(?:chamado|nomeado|rotulo|t[íi]tulo|lembrar(?:\s+de)?|para)\s+["']?([^"'\n,.]+)["']?/i);
  if (labelMatch?.[1]) {
    const cleaned = labelMatch[1]
      .replace(/\b(amanh[ãa]|hoje|todo dia|as|às|\d{1,2}[:h]\d{0,2}|horas?)\b/gi, '')
      .trim();
    if (cleaned.length >= 2 && cleaned.length <= 60) {
      label = cleaned;
    }
  }

  return { label, dateIso, timeHm, repeat };
}

export async function syncAlarmsToDesktop(alarms: PersistentAlarmItem[]): Promise<void> {
  if (typeof window === 'undefined') return;
  const desktop = (window as any).tropaDesktop;
  if (!desktop?.isDesktopApp || !desktop?.alarmsSync) return;
  try {
    await desktop.alarmsSync(alarms);
  } catch {
    // Non-fatal fallback
  }
}

export async function createOrSyncAlarm(
  input: {
    id?: string;
    label: string;
    dateIso: string;
    timeHm: string;
    repeat: AlarmRepeatMode;
    soundMode?: 'default_chime' | 'custom_mp3';
    customMp3Name?: string;
    enabled?: boolean;
    source?: 'desktop' | 'android' | 'chat';
  },
  accountId?: string
): Promise<PersistentAlarmItem> {
  const safeAccount = (accountId || 'default-account').trim();
  const payload = {
    accountId: safeAccount,
    label: input.label.trim() || 'Alarme TROPA',
    dateIso: input.dateIso,
    timeHm: input.timeHm,
    repeat: input.repeat,
    soundMode: input.soundMode || 'default_chime',
    customMp3Name: input.customMp3Name,
    enabled: input.enabled !== false,
  };

  let saved: PersistentAlarmItem | null = null;
  try {
    const url = input.id ? `/api/alarms/${encodeURIComponent(input.id)}` : '/api/alarms';
    const method = input.id ? 'PATCH' : 'POST';
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data?.alarm) {
        saved = data.alarm as PersistentAlarmItem;
      }
    }
  } catch {
    // Offline fallback saves locally & in Electron scheduler
  }

  const finalItem: PersistentAlarmItem = saved || {
    id: input.id || `alarm-local-${Date.now()}`,
    label: payload.label,
    dateIso: payload.dateIso,
    timeHm: payload.timeHm,
    repeat: payload.repeat,
    soundMode: payload.soundMode,
    customMp3Name: payload.customMp3Name,
    enabled: payload.enabled,
    source: input.source || 'desktop',
    createdAt: new Date().toISOString(),
  };

  const current = loadLocalAlarms();
  const next = [finalItem, ...current.filter((a) => a.id !== finalItem.id)];
  saveLocalAlarms(next);
  await syncAlarmsToDesktop(next);

  // Persist individually in Electron main process scheduler too
  const desktop = typeof window !== 'undefined' ? (window as any).tropaDesktop : null;
  if (desktop?.isDesktopApp && desktop?.alarmsUpsert) {
    try {
      await desktop.alarmsUpsert(finalItem);
    } catch {
      // Ignore
    }
  }

  // Notify open tabs / floating pill immediately
  try {
    const bc = new BroadcastChannel('tropa_alarms_channel');
    bc.postMessage({ type: 'alarms_updated', alarm: finalItem });
    bc.close();
  } catch {
    // BroadcastChannel unavailable
  }

  return finalItem;
}

export function broadcastPillWake(reason: string): void {
  if (typeof window === 'undefined') return;
  try {
    const bc = new BroadcastChannel('tropa_pill_channel');
    bc.postMessage({ type: 'pill_wake', reason, at: Date.now() });
    bc.close();
  } catch {
    // Ignore
  }
  const desktop = (window as any).tropaDesktop;
  if (desktop?.isDesktopApp && desktop?.wakePill) {
    void desktop.wakePill(reason).catch(() => {});
  }
}

export function broadcastPillSettings(patch: Record<string, unknown>): void {
  if (typeof window === 'undefined') return;
  try {
    const bc = new BroadcastChannel('tropa_pill_channel');
    bc.postMessage({ type: 'pill_settings', patch, at: Date.now() });
    bc.close();
  } catch {
    // Ignore
  }
}
