import type {
  ActionCategory,
  PermissionCapability,
  PermissionEntry,
  PermissionResolution,
  PermissionStore,
} from '../types';

export const PERMISSIONS_STORAGE_KEY = 'tropa_ai_permissions_v1';

export interface PermissionMeta {
  capability: PermissionCapability;
  title: string;
  description: string;
  risk: 'low' | 'medium' | 'high';
  usesNativePrompt?: boolean;
  windowsNote: string;
}

export const PERMISSION_CATALOG: PermissionMeta[] = [
  {
    capability: 'microphone',
    title: 'Microfone',
    description: 'Capturar sua voz durante o Live Call e comandos por voz.',
    risk: 'low',
    usesNativePrompt: true,
    windowsNote:
      'Usa a permissão nativa de microfone do Windows e do navegador. Você pode revogar aqui ou em Configurações do Windows > Privacidade > Microfone.',
  },
  {
    capability: 'screen_capture',
    title: 'Captura de Tela',
    description: 'Ler a tela atual para ajudar com contexto visual.',
    risk: 'medium',
    usesNativePrompt: true,
    windowsNote:
      'Usa a API nativa de compartilhamento de tela. Nenhuma captura ocorre sem sua autorização explícita.',
  },
  {
    capability: 'file_access',
    title: 'Acesso a Arquivos',
    description: 'Criar, ler, mover ou organizar arquivos nas pastas autorizadas.',
    risk: 'medium',
    windowsNote:
      'Respeita as permissões NTFS do Windows. Operações em pastas protegidas do sistema exigem autorização normal do Windows (UAC).',
  },
  {
    capability: 'browser_automation',
    title: 'Automação de Navegador',
    description: 'Abrir páginas e interagir com interfaces da web.',
    risk: 'medium',
    windowsNote:
      'Executa apenas nas abas/sessões autorizadas pela ponte local do Windows.',
  },
  {
    capability: 'mouse_keyboard',
    title: 'Mouse e Teclado',
    description: 'Controlar ponteiro, cliques e atalhos de teclado.',
    risk: 'high',
    windowsNote:
      'Não contorna a tela segura do Windows (UAC / Ctrl+Alt+Del). Pode ser interrompido imediatamente a qualquer momento.',
  },
  {
    capability: 'app_launching',
    title: 'Abrir Aplicativos',
    description: 'Iniciar ou fechar programas instalados no Windows.',
    risk: 'medium',
    windowsNote:
      'Aplicativos que exigem privilégios de administrador abrirão normalmente o aviso padrão do Windows (UAC).',
  },
  {
    capability: 'powershell',
    title: 'Execução PowerShell',
    description: 'Executar comandos e scripts PowerShell no computador.',
    risk: 'high',
    windowsNote:
      'Se um comando exigir privilégios de administrador, o motivo será exibido e o próprio Windows mostrará seu prompt nativo de UAC. Nunca contornamos a segurança do sistema.',
  },
  {
    capability: 'network_access',
    title: 'Acesso à Rede',
    description: 'Conectar a provedores de IA, voz e serviços externos configurados.',
    risk: 'low',
    windowsNote:
      'Respeita o Firewall do Windows Defender e políticas de rede do dispositivo.',
  },
];

export function getPermissionMeta(capability: PermissionCapability): PermissionMeta {
  return (
    PERMISSION_CATALOG.find((item) => item.capability === capability) || PERMISSION_CATALOG[0]
  );
}

export function mapActionCategoryToPermission(category: ActionCategory): PermissionCapability {
  switch (category) {
    case 'mouse_keyboard':
      return 'mouse_keyboard';
    case 'apps':
      return 'app_launching';
    case 'browser':
      return 'browser_automation';
    case 'powershell':
    case 'install':
    case 'processes':
      return 'powershell';
    case 'files':
      return 'file_access';
    case 'vision':
      return 'screen_capture';
    case 'voice':
      return 'microphone';
    case 'blender_mcp':
      return 'app_launching';
    case 'gmail':
    default:
      return 'network_access';
  }
}

export function createDefaultPermissionStore(): PermissionStore {
  const now = new Date().toISOString();
  const entries = {} as PermissionStore;
  for (const meta of PERMISSION_CATALOG) {
    entries[meta.capability] = {
      capability: meta.capability,
      decision: 'ask',
      updatedAt: now,
    };
  }
  return entries;
}

export function loadPermissionStore(): PermissionStore {
  const defaults = createDefaultPermissionStore();
  try {
    const raw = window.localStorage.getItem(PERMISSIONS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PermissionStore>;
    const merged = { ...defaults };
    for (const meta of PERMISSION_CATALOG) {
      const saved = parsed[meta.capability];
      if (
        saved &&
        (saved.decision === 'ask' ||
          saved.decision === 'always_allow' ||
          saved.decision === 'deny')
      ) {
        merged[meta.capability] = {
          capability: meta.capability,
          decision: saved.decision,
          updatedAt: saved.updatedAt || defaults[meta.capability].updatedAt,
          lastGrantedAt: saved.lastGrantedAt,
        };
      }
    }
    return merged;
  } catch {
    return defaults;
  }
}

export function savePermissionStore(store: PermissionStore): void {
  try {
    window.localStorage.setItem(PERMISSIONS_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore storage errors
  }
  if (typeof window !== 'undefined' && (window as any).tropaDesktop?.savePermissions) {
    void (window as any).tropaDesktop.savePermissions(store).catch(() => {});
  }
}

export async function syncPermissionsFromDesktop(): Promise<PermissionStore | null> {
  if (typeof window === 'undefined' || !(window as any).tropaDesktop?.getPermissions) {
    return null;
  }
  try {
    const remote = await (window as any).tropaDesktop.getPermissions();
    if (remote && typeof remote === 'object') {
      const defaults = createDefaultPermissionStore();
      const merged = { ...defaults };
      for (const meta of PERMISSION_CATALOG) {
        const entry = remote[meta.capability] as PermissionEntry | undefined;
        if (
          entry &&
          (entry.decision === 'ask' ||
            entry.decision === 'always_allow' ||
            entry.decision === 'deny')
        ) {
          merged[meta.capability] = {
            capability: meta.capability,
            decision: entry.decision,
            updatedAt: entry.updatedAt || defaults[meta.capability].updatedAt,
            lastGrantedAt: entry.lastGrantedAt,
          };
        }
      }
      window.localStorage.setItem(PERMISSIONS_STORAGE_KEY, JSON.stringify(merged));
      return merged;
    }
  } catch {
    // Ignore desktop sync error
  }
  return null;
}

export function applyPermissionResolution(
  store: PermissionStore,
  capability: PermissionCapability,
  resolution: PermissionResolution
): PermissionStore {
  const now = new Date().toISOString();
  const prev = store[capability];
  if (resolution === 'allow_once') {
    // Do not persist "always allow", only timestamp grant metadata if needed.
    return {
      ...store,
      [capability]: {
        ...prev,
        capability,
        decision: prev.decision === 'always_allow' ? 'always_allow' : 'ask',
        lastGrantedAt: now,
        updatedAt: prev.updatedAt,
      },
    };
  }
  const next: PermissionStore = {
    ...store,
    [capability]: {
      capability,
      decision: resolution === 'always_allow' ? 'always_allow' : 'deny',
      updatedAt: now,
      lastGrantedAt: resolution === 'always_allow' ? now : prev.lastGrantedAt,
    },
  };
  savePermissionStore(next);
  return next;
}

export function revokePermissionEntry(
  store: PermissionStore,
  capability: PermissionCapability
): PermissionStore {
  const next: PermissionStore = {
    ...store,
    [capability]: {
      capability,
      decision: 'ask',
      updatedAt: new Date().toISOString(),
    },
  };
  savePermissionStore(next);
  return next;
}

export async function queryNativeMicrophoneStatus(): Promise<
  'granted' | 'denied' | 'prompt' | 'unknown'
> {
  try {
    if (typeof window !== 'undefined' && (window as any).tropaDesktop?.getMicAccessStatus) {
      const status = await (window as any).tropaDesktop.getMicAccessStatus();
      if (status === 'granted' || status === 'denied') return status;
      if (status === 'not-determined' || status === 'unknown') return 'prompt';
    }
  } catch {
    // Fallback to Web Permissions API
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      const result = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      if (result.state === 'granted' || result.state === 'denied' || result.state === 'prompt') {
        return result.state;
      }
    }
  } catch {
    // Not supported in this browser
  }
  return 'unknown';
}

export function detectVoiceCommand(
  rawTranscript: string
): 'stop_speaking' | 'end_call' | 'mute_mic' | 'unmute_mic' | null {
  const normalized = rawTranscript
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,!?;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return null;

  if (
    /\btropa\s+(end the call|hang up|encerrar( a)? chamada|desligar( a)? chamada|finalizar( a)? chamada)\b/.test(
      normalized
    ) ||
    /^(end the call|hang up|encerrar chamada|desligar chamada)$/.test(normalized)
  ) {
    return 'end_call';
  }

  if (
    /\btropa\s+(mute( the)? mic(rophone)?|silenciar( o)? microfone|mutar( o)? microfone|desativar( o)? microfone)\b/.test(
      normalized
    ) ||
    /^(mute microphone|silenciar microfone|mutar microfone)$/.test(normalized)
  ) {
    return 'mute_mic';
  }

  if (
    /\btropa\s+(activate( the)? mic(rophone)?|unmute( the)? mic(rophone)?|ativar( o)? microfone|desmutar( o)? microfone|ligar( o)? microfone)\b/.test(
      normalized
    ) ||
    /^(activate microphone|unmute microphone|ativar microfone|ligar microfone)$/.test(normalized)
  ) {
    return 'unmute_mic';
  }

  if (
    /\btropa\s+(stop( speaking| talking)?|pare( de falar)?|silencio|cala( a)? boca)\b/.test(
      normalized
    ) ||
    /^(stop speaking|pare de falar)$/.test(normalized)
  ) {
    return 'stop_speaking';
  }

  return null;
}
