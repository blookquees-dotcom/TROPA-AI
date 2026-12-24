import { Component, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  MessageSquare,
  Phone,
  Settings,
  Mic,
  ArrowLeft,
  Terminal,
  Mail,
  Eye,
  Cpu,
  OctagonX,
  BellRing,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { initAuth, googleSignIn, logout, translateFirebaseAuthError } from './lib/auth';
import { redactSecrets } from './lib/security';
import {
  executeBridgeAction,
  fetchBridgeTelemetry,
  stopBridgeExecution,
} from './lib/bridge';
import {
  isSpeechRecognitionSupported,
  startVoiceRecognition,
  type SpeechHandle,
} from './lib/speech';
import { universalVoice } from './lib/universalVoice';
import {
  DEFAULT_BACKGROUND_SETTINGS,
  DEFAULT_COMPANION_SETTINGS,
  DEFAULT_CURSOR_SETTINGS,
  loadTropaSettings,
  saveTropaSettings,
} from './lib/settings';
import { runAutonomousPlanLoop } from './lib/autonomousAgent';
import { runUnifiedAgentRequest } from './lib/unifiedAgent';
import { companionSounds } from './lib/companionSounds';
import {
  broadcastPillWake,
  formatLocalDateIso,
  formatLocalTimeHm,
  loadLocalAlarms,
  saveLocalAlarms,
  shouldAlarmFireAt,
} from './lib/alarmEngine';
import {
  applyPermissionResolution,
  loadPermissionStore,
  mapActionCategoryToPermission,
  revokePermissionEntry,
  syncPermissionsFromDesktop,
} from './lib/permissions';
import type {
  ActionCategory,
  AgentPlan,
  AgentStep,
  AuditEntry,
  AuditSeverity,
  AuthorizedFolderEntry,
  BackgroundTask,
  BridgeConfig,
  BridgeTelemetry,
  PendingConfirmation,
  PermissionCapability,
  PermissionRequest,
  PermissionResolution,
  PermissionStore,
  TaskProgressStep,
  TropaPersistentSettings,
  UnifiedExecutionResult,
} from './types';
import { SignedOutLanding } from './components/SignedOutLanding';
import { ChatView } from './components/ChatView';
import { LiveCallStage } from './components/LiveCallStage';
import { SimpleSettingsView } from './components/SimpleSettingsView';
import { LiveCallFloatingPanel } from './components/LiveCallFloatingPanel';
import { ConfirmationModal } from './components/ConfirmationModal';
import { PermissionPromptModal } from './components/PermissionPromptModal';
import { CommandConsole } from './components/CommandConsole';
import { GmailPanel } from './components/GmailPanel';
import { VisionScreenPanel } from './components/VisionScreenPanel';
import { BridgeSetupPanel } from './components/BridgeSetupPanel';
import { ActivityTimeline } from './components/ActivityTimeline';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { InteractiveBackground } from './components/InteractiveBackground';
import { CustomCursorOverlay } from './components/CustomCursorOverlay';
import { TropaPill } from './components/TropaPill';
import { startDesktopRemoteAgent } from './lib/desktopRemoteAgent';

const TROPA_ICON = '/src/assets/images/tropa_app_icon_1797724086505.jpg';
const AUDIT_STORAGE_KEY = 'tropa_ai_audit_v2';
const DEV_MODE_KEY = 'tropa_ai_dev_mode_v2';

type PrimaryArea = 'chat' | 'live' | 'settings';
type DevTab = 'console' | 'vision' | 'gmail' | 'bridge';

class PillErrorBoundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(err: Error) {
    return { error: err?.message || 'Erro inesperado no painel flutuante.' };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="m-3 rounded-2xl border border-red-500/60 bg-[#0B0B0D] px-3 py-2.5 text-xs text-white shadow-xl">
          <p className="font-bold text-red-400">TROPA — Painel Flutuante</p>
          <p className="mt-1 text-[11px] text-zinc-300">{this.state.error}</p>
        </div>
      );
    }
    return this.props.children;
  }
}

function loadAuditEntries(): AuditEntry[] {
  try {
    const raw = window.localStorage.getItem(AUDIT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 120) : [];
  } catch {
    return [];
  }
}

export default function App() {
  // Firebase Auth
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [gmailToken, setGmailToken] = useState<string | null>(null);
  const [isGoogleSigningIn, setIsGoogleSigningIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Persistent settings (no API keys stored here)
  const [settings, setSettings] = useState<TropaPersistentSettings>(() => {
    const initial = loadTropaSettings();
    universalVoice.setPlaybackRate(initial.voiceSpeed ?? 1);
    return initial;
  });
  const handleUpdateSettings = useCallback((next: TropaPersistentSettings) => {
    universalVoice.setPlaybackRate(next.voiceSpeed ?? 1);
    setSettings(next);
    saveTropaSettings(next);
  }, []);

  // Persistent Permission Manager (synced with Electron userData when available)
  const [permissions, setPermissions] = useState<PermissionStore>(loadPermissionStore);
  const [authorizedFolders, setAuthorizedFolders] = useState<AuthorizedFolderEntry[]>([]);
  const [activeSteps, setActiveSteps] = useState<TaskProgressStep[]>([]);
  const [activePermissionRequest, setActivePermissionRequest] = useState<PermissionRequest | null>(null);
  const permissionsRef = useRef<PermissionStore>(permissions);
  permissionsRef.current = permissions;
  const authorizedFoldersRef = useRef<AuthorizedFolderEntry[]>(authorizedFolders);
  const settingsRef = useRef<TropaPersistentSettings>(settings);
  useEffect(() => {
    authorizedFoldersRef.current = authorizedFolders;
  }, [authorizedFolders]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    void syncPermissionsFromDesktop().then((synced) => {
      if (synced) setPermissions(synced);
    });
    if (window.tropaDesktop?.getAuthorizedFolders) {
      void window.tropaDesktop
        .getAuthorizedFolders()
        .then((list) => {
          if (Array.isArray(list)) setAuthorizedFolders(list);
        })
        .catch(() => {});
    }
  }, []);

  // ONLY THREE PRIMARY AREAS
  const [area, setArea] = useState<PrimaryArea>('chat');
  const [liveAutoStartSignal, setLiveAutoStartSignal] = useState(0);
  const [floatingCallOpen, setFloatingCallOpen] = useState(false);
  const [floatingGreet, setFloatingGreet] = useState(false);

  // Separate Developer Mode (hidden from normal user UI)
  const [developerMode, setDeveloperMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(DEV_MODE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [devViewOpen, setDevViewOpen] = useState(false);
  const [devTab, setDevTab] = useState<DevTab>('console');

  const handleToggleDevMode = (enabled: boolean) => {
    setDeveloperMode(enabled);
    if (!enabled) setDevViewOpen(false);
    try {
      window.localStorage.setItem(DEV_MODE_KEY, enabled ? 'true' : 'false');
    } catch {
      // Ignore
    }
  };

  // Wake word state
  const wakeRecRef = useRef<any>(null);
  const [wakeActive, setWakeActive] = useState(false);

  // Developer Mode desktop agent state (preserved cleanly)
  const [instruction, setInstruction] = useState('');
  const [pendingScreenAttach, setPendingScreenAttach] = useState<string | null>(null);
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [isPlanning, setIsPlanning] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [activeTaskLabel, setActiveTaskLabel] = useState<string | null>(null);
  const [consoleError, setConsoleError] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [isListeningDev, setIsListeningDev] = useState(false);
  const speechHandleRef = useRef<SpeechHandle | null>(null);

  const [bridgeConfig, setBridgeConfig] = useState<BridgeConfig>({
    url: 'http://127.0.0.1:8765',
    pairingToken: '',
  });
  const [bridgeTelemetry, setBridgeTelemetry] = useState<BridgeTelemetry | null>(null);
  const bridgeConfigRef = useRef<BridgeConfig>(bridgeConfig);
  const bridgeConnectedRef = useRef<boolean>(Boolean(bridgeTelemetry?.connected));
  useEffect(() => {
    bridgeConfigRef.current = bridgeConfig;
  }, [bridgeConfig]);
  useEffect(() => {
    bridgeConnectedRef.current = Boolean(bridgeTelemetry?.connected);
  }, [bridgeTelemetry]);
  const [bridgeConnecting, setBridgeConnecting] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);

  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>(loadAuditEntries);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const stopFlagRef = useRef(false);
  const pendingConfirmResolveRef = useRef<((accepted: boolean) => void) | null>(null);

  const pushAudit = useCallback(
    (
      title: string,
      detail: string,
      severity: AuditSeverity = 'info',
      category: ActionCategory | 'system' | 'auth' = 'system'
    ) => {
      const entry: AuditEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toISOString(),
        category,
        title: redactSecrets(title),
        detail: redactSecrets(detail),
        severity,
      };
      setAuditEntries((prev) => {
        const next = [entry, ...prev].slice(0, 120);
        try {
          window.localStorage.setItem(AUDIT_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore
        }
        return next;
      });
    },
    []
  );

  // Non-blocking background tasks (TROPA AI 4.3 Task Center)
  const [tasks, setTasks] = useState<BackgroundTask[]>([]);
  const taskControllersRef = useRef<Map<string, { controller: AbortController; stopped: boolean }>>(
    new Map()
  );
  const fileLocksRef = useRef<Map<string, string>>(new Map());

  const updateTaskById = useCallback(
    (taskId: string, updater: (prev: BackgroundTask) => BackgroundTask) => {
      setTasks((prev) => prev.map((t) => (t.id === taskId ? updater(t) : t)));
    },
    []
  );

  const acquireFileLock = useCallback((filePath: string, ownerTaskId: string): boolean => {
    const key = filePath.trim().toLowerCase().replace(/\\/g, '/');
    const holder = fileLocksRef.current.get(key);
    if (holder && holder !== ownerTaskId) return false;
    fileLocksRef.current.set(key, ownerTaskId);
    return true;
  }, []);

  const releaseFileLock = useCallback((filePath: string, ownerTaskId: string) => {
    const key = filePath.trim().toLowerCase().replace(/\\/g, '/');
    if (fileLocksRef.current.get(key) === ownerTaskId) {
      fileLocksRef.current.delete(key);
    }
  }, []);

  const handleStopTask = useCallback(
    (taskId: string) => {
      const entry = taskControllersRef.current.get(taskId);
      if (entry) {
        entry.stopped = true;
        entry.controller.abort();
      }
      updateTaskById(taskId, (t) =>
        t.status === 'running'
          ? {
              ...t,
              status: 'aborted',
              finishedAt: new Date().toISOString(),
              summary: 'Tarefa interrompida pelo usuário.',
            }
          : t
      );
      void window.tropaDesktop?.stopCommand?.();
      pushAudit('Tarefa interrompida', `ID ${taskId}`, 'security', 'system');
    },
    [pushAudit, updateTaskById]
  );

  const handleStopAllTasks = useCallback(() => {
    taskControllersRef.current.forEach((entry) => {
      entry.stopped = true;
      entry.controller.abort();
    });
    setTasks((prev) =>
      prev.map((t) =>
        t.status === 'running'
          ? {
              ...t,
              status: 'aborted',
              finishedAt: new Date().toISOString(),
              summary: 'Interrompida pelo botão STOP.',
            }
          : t
      )
    );
  }, []);

  const requestPermission = useCallback(
    (
      capability: PermissionCapability,
      reason: string,
      operationDetail?: string,
      requiresElevation?: boolean
    ): Promise<PermissionResolution> => {
      const current = permissionsRef.current[capability];
      if (current?.decision === 'always_allow') {
        return Promise.resolve('always_allow');
      }
      if (current?.decision === 'deny') {
        return Promise.resolve('deny');
      }
      return new Promise<PermissionResolution>((resolve) => {
        setActivePermissionRequest({
          id: `perm-${capability}-${Date.now()}`,
          capability,
          reason,
          operationDetail,
          requiresElevation,
          onResolve: (resolution) => {
            setPermissions((prev) => applyPermissionResolution(prev, capability, resolution));
            setActivePermissionRequest(null);
            pushAudit(
              `Permissão ${capability}`,
              resolution === 'always_allow'
                ? 'Permitido sempre pelo usuário.'
                : resolution === 'allow_once'
                  ? 'Permitido uma vez.'
                  : 'Negado pelo usuário.',
              resolution === 'deny' ? 'warning' : 'security',
              'system'
            );
            resolve(resolution);
          },
        });
      });
    },
    [pushAudit]
  );

  const handleRevokePermission = useCallback(
    (capability: PermissionCapability) => {
      setPermissions((prev) => revokePermissionEntry(prev, capability));
      pushAudit('Permissão revogada', `${capability} voltou para perguntar sempre.`, 'security', 'system');
    },
    [pushAudit]
  );

  // Firebase Auth listener
  useEffect(() => {
    return initAuth(
      (signedInUser, accessToken) => {
        setUser(signedInUser);
        setGmailToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        setUser(null);
        setGmailToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      }
    );
  }, []);

  // Electron System Tray "Iniciar Live Call" listener
  useEffect(() => {
    if (!window.tropaDesktop?.onOpenLiveCall) return;
    return window.tropaDesktop.onOpenLiveCall(() => {
      setDevViewOpen(false);
      setArea('live');
      setLiveAutoStartSignal((n) => n + 1);
    });
  }, []);

  // Windows Desktop Remote Agent Worker (executes authorized commands from paired Android phone in real time)
  useEffect(() => {
    if (needsAuth || !user || !window.tropaDesktop?.isDesktopApp) return;
    const accountId = user.uid || user.email || 'default-account';
    return startDesktopRemoteAgent({
      accountId,
      getSettings: () => settingsRef.current,
      getBridgeConfig: () => bridgeConfigRef.current,
      isBridgeConnected: () => bridgeConnectedRef.current,
      getAuthorizedFolders: () => authorizedFoldersRef.current,
      onRequestPermission: requestPermission,
      onAuditLog: (title, detail, severity) => pushAudit(title, detail, severity, 'system'),
    });
  }, [needsAuth, user, requestPermission, pushAudit]);

  // Opt-in Wake Word ("Tropa") — activates floating pill in background without opening full window
  useEffect(() => {
    const micAllowed = settings.companion?.micEnabled !== false;
    if (needsAuth || !settings.wakeWord.enabled || !micAllowed || floatingCallOpen || area === 'live') {
      if (wakeRecRef.current) {
        try {
          wakeRecRef.current.onend = null;
          wakeRecRef.current.abort();
        } catch {
          // Ignore
        }
        wakeRecRef.current = null;
      }
      setWakeActive(false);
      return;
    }

    if (!isSpeechRecognitionSupported()) {
      setWakeActive(false);
      return;
    }

    const RecognitionCtor =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    let disposed = false;

    const startWake = () => {
      if (disposed) return;
      try {
        const rec = new RecognitionCtor();
        rec.lang = settings.language || 'pt-BR';
        rec.continuous = true;
        rec.interimResults = true;
        rec.onstart = () => setWakeActive(true);
        rec.onresult = (event: any) => {
          const phrase = (settings.wakeWord.phrase || 'tropa').trim().toLowerCase();
          for (let i = event.resultIndex; i < event.results.length; i++) {
            const transcript = String(event.results[i][0]?.transcript || '').toLowerCase();
            if (transcript.includes(phrase)) {
              try {
                rec.onend = null;
                rec.abort();
              } catch {
                // Ignore
              }
              // Keep the main window untouched — illuminate & listen in the floating pill!
              if (window.tropaDesktop?.isDesktopApp || settings.companion?.enabled !== false) {
                broadcastPillWake('wake_word');
              } else {
                setDevViewOpen(false);
                setArea('live');
                setLiveAutoStartSignal((n) => n + 1);
              }
              pushAudit('Wake word detectada', `Ativado em segundo plano por "${phrase}".`, 'info', 'voice');
              return;
            }
          }
        };
        rec.onerror = (event: any) => {
          if (event?.error === 'not-allowed') {
            handleUpdateSettings({
              ...settings,
              wakeWord: { ...settings.wakeWord, enabled: false },
            });
            setWakeActive(false);
          }
        };
        rec.onend = () => {
          setWakeActive(false);
          if (!disposed) window.setTimeout(startWake, 650);
        };
        wakeRecRef.current = rec;
        rec.start();
      } catch {
        setWakeActive(false);
      }
    };

    startWake();
    return () => {
      disposed = true;
      if (wakeRecRef.current) {
        try {
          wakeRecRef.current.onend = null;
          wakeRecRef.current.abort();
        } catch {
          // Ignore
        }
        wakeRecRef.current = null;
      }
      setWakeActive(false);
    };
  }, [
    needsAuth,
    settings.wakeWord.enabled,
    settings.wakeWord.phrase,
    settings.companion?.micEnabled,
    settings.companion?.enabled,
    settings.language,
    floatingCallOpen,
    area,
    pushAudit,
    handleUpdateSettings,
  ]);

  const googleAuthLockRef = useRef(false);

  const handleAuthSuccess = useCallback((signedInUser: User) => {
    setUser(signedInUser);
    setAuthNotice(null);
    setNeedsAuth(false);
    setIsCheckingAuth(false);
  }, []);

  const handleGoogleSignIn = async () => {
    if (googleAuthLockRef.current) return;
    googleAuthLockRef.current = true;
    setIsGoogleSigningIn(true);
    setAuthNotice(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setUser(result.user);
        setGmailToken(result.accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      }
    } catch (err: any) {
      setAuthNotice(translateFirebaseAuthError(err));
    } finally {
      googleAuthLockRef.current = false;
      setIsGoogleSigningIn(false);
    }
  };

  const handleEmergencyStop = useCallback(() => {
    stopFlagRef.current = true;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    speechHandleRef.current?.stop();
    speechHandleRef.current = null;
    setIsListeningDev(false);
    universalVoice.stop();
    setIsPlanning(false);
    setIsExecuting(false);
    setActiveTaskLabel(null);
    setActiveSteps([]);
    if (pendingConfirmResolveRef.current) {
      const resolvePending = pendingConfirmResolveRef.current;
      pendingConfirmResolveRef.current = null;
      resolvePending(false);
    }
    setPendingConfirmation(null);
    handleStopAllTasks();
    void window.tropaDesktop?.stopCommand?.();
    if (bridgeTelemetry?.connected) {
      void stopBridgeExecution(bridgeConfig);
    }
    pushAudit('Interrupção imediata', 'Execução e áudio abortados.', 'security', 'system');
  }, [bridgeConfig, bridgeTelemetry?.connected, handleStopAllTasks, pushAudit]);

  const handleLogout = async () => {
    handleEmergencyStop();
    await logout();
    setUser(null);
    setGmailToken(null);
    setNeedsAuth(true);
    setFloatingCallOpen(false);
    setDevViewOpen(false);
  };

  const handleConnectBridge = async () => {
    setBridgeConnecting(true);
    setBridgeError(null);
    try {
      const data = await fetchBridgeTelemetry(bridgeConfig);
      setBridgeTelemetry(data);
      pushAudit('Ponte Windows 11 conectada', data.hostname, 'success', 'processes');
    } catch (err: any) {
      setBridgeTelemetry(null);
      setBridgeError(err?.message || 'Não foi possível conectar.');
    } finally {
      setBridgeConnecting(false);
    }
  };

  const updateStepState = useCallback((stepId: string, patch: Partial<AgentStep>) => {
    setPlan((prev) =>
      prev ? { ...prev, steps: prev.steps.map((s) => (s.id === stepId ? { ...s, ...patch } : s)) } : null
    );
  }, []);

  const runSingleBridgeStep = useCallback(
    async (step: AgentStep, approvedByUser: boolean): Promise<boolean> => {
      if (stopFlagRef.current) return false;
      setActiveTaskLabel(step.title);
      updateStepState(step.id, { status: 'running', error: undefined });
      const controller = new AbortController();
      abortControllerRef.current = controller;
      try {
        const result = await executeBridgeAction(
          bridgeConfig,
          { category: step.category, command: step.command, approvedByUser },
          controller.signal
        );
        if (result.ok) {
          updateStepState(step.id, {
            status: 'completed',
            output: redactSecrets(result.stdout || 'Etapa concluída.'),
          });
          return true;
        }
        updateStepState(step.id, {
          status: 'failed',
          error: redactSecrets(result.stderr || result.error || 'Falha.'),
        });
        return false;
      } catch (err: any) {
        updateStepState(step.id, { status: 'failed', error: redactSecrets(err?.message || 'Erro.') });
        return false;
      } finally {
        if (abortControllerRef.current === controller) abortControllerRef.current = null;
        setActiveTaskLabel(null);
      }
    },
    [bridgeConfig, updateStepState]
  );

  const requestStepExecution = useCallback(
    (step: AgentStep) => {
      if (!bridgeTelemetry?.connected) {
        setDevTab('bridge');
        return;
      }
      stopFlagRef.current = false;

      const capability = mapActionCategoryToPermission(step.category);
      const needsAdmin =
        /runas|administrator|administrador|set-executionpolicy|netsh|reg\s+(add|delete)|sc\s+(config|delete)|diskpart/i.test(
          step.command || ''
        );

      void (async () => {
        const permRes = await requestPermission(
          capability,
          `A etapa "${step.title}" solicitou acesso a ${capability}.`,
          step.command,
          needsAdmin
        );
        if (permRes === 'deny') {
          updateStepState(step.id, {
            status: 'aborted',
            error: 'Permissão negada pelo usuário.',
          });
          return;
        }

        if (step.requiresApproval || step.riskLevel === 'high' || !step.reversible || needsAdmin) {
          setPendingConfirmation({
            id: `step-${step.id}-${Date.now()}`,
            kind: 'step',
            title: `Autorizar etapa: ${step.title}?`,
            description: step.description,
            riskLabel: needsAdmin
              ? 'Pode exigir UAC do Windows'
              : step.reversible
                ? 'Requer autorização'
                : 'Ação irreversível',
            details: [
              { label: 'Ferramenta', value: step.tool },
              { label: 'Comando', value: step.command },
            ],
            confirmLabel: 'Executar',
            onConfirm: async () => {
              setIsExecuting(true);
              await runSingleBridgeStep(step, true);
              setIsExecuting(false);
            },
          });
          return;
        }

        setIsExecuting(true);
        await runSingleBridgeStep(step, true);
        setIsExecuting(false);
      })();
    },
    [bridgeTelemetry?.connected, requestPermission, runSingleBridgeStep, updateStepState]
  );

  const executeAutonomousPlan = useCallback(
    async (targetPlan: AgentPlan): Promise<string> => {
      if (!bridgeTelemetry?.connected) {
        return 'A ponte local do Windows ainda não está conectada.';
      }
      stopFlagRef.current = false;
      setIsExecuting(true);
      try {
        const result = await runAutonomousPlanLoop({
          plan: targetPlan,
          bridgeConfig,
          thinkingLevel: settings.thinkingLevel,
          isStopped: () => stopFlagRef.current,
          onStepUpdate: updateStepState,
          onActiveLabel: setActiveTaskLabel,
          onRequestPermission: requestPermission,
          onLog: (t, d, s) => pushAudit(t, d, s, 'processes'),
          onSignalRef: (ctrl) => {
            abortControllerRef.current = ctrl;
          },
          maxRetriesPerStep: 1,
        });
        pushAudit('Loop autônomo finalizado', result.summary, result.failed ? 'warning' : 'success', 'system');
        return result.summary;
      } finally {
        setIsExecuting(false);
      }
    },
    [bridgeConfig, bridgeTelemetry?.connected, pushAudit, requestPermission, settings.thinkingLevel, updateStepState]
  );

  const confirmActionAsync = useCallback(
    (conf: Omit<PendingConfirmation, 'onConfirm' | 'onCancel'>): Promise<boolean> => {
      return new Promise<boolean>((resolve) => {
        pendingConfirmResolveRef.current = resolve;
        setPendingConfirmation({
          ...conf,
          onConfirm: () => {
            pendingConfirmResolveRef.current = null;
            setPendingConfirmation(null);
            resolve(true);
          },
          onCancel: () => {
            pendingConfirmResolveRef.current = null;
            setPendingConfirmation(null);
            resolve(false);
          },
        });
      });
    },
    []
  );

  const handleRunUnifiedRequest = useCallback(
    async (params: {
      message: string;
      attachedPaths: string[];
      conversationId?: string;
      history: Array<{ role: 'user' | 'assistant'; text: string }>;
      onStepsUpdate?: (steps: TaskProgressStep[]) => void;
    }): Promise<UnifiedExecutionResult> => {
      const taskId = `task-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const controller = new AbortController();
      const entry = { controller, stopped: false };
      taskControllersRef.current.set(taskId, entry);

      const initialTitle =
        params.message.length > 52 ? `${params.message.slice(0, 52)}…` : params.message || 'Nova tarefa';
      const initialTask: BackgroundTask = {
        id: taskId,
        title: initialTitle,
        goal: params.message,
        status: 'running',
        startedAt: new Date().toISOString(),
        modifiedFiles: [],
        createdFiles: [],
        backups: [],
        steps: [],
        screenshots: [],
        artifacts: [],
        errors: [],
        testsPassed: [],
        testsFailed: [],
        pendingUserActions: [],
        openedUrls: [],
      };

      setTasks((prev) => [initialTask, ...prev].slice(0, 30));
      stopFlagRef.current = false;
      setIsExecuting(true);
      setActiveTaskLabel(initialTitle);
      setActiveSteps([]);

      try {
        const result = await runUnifiedAgentRequest({
          message: params.message,
          attachedPaths: params.attachedPaths,
          conversationId: params.conversationId || 'main-chat',
          taskId,
          history: params.history,
          settings,
          bridgeConfig,
          bridgeConnected: Boolean(bridgeTelemetry?.connected),
          authorizedFolders: authorizedFoldersRef.current,
          isStopped: () => entry.stopped || stopFlagRef.current,
          signal: controller.signal,
          acquireFileLock,
          releaseFileLock,
          onActiveLabel: (label) => {
            setActiveTaskLabel(label);
          },
          onTaskTitle: (title) => {
            updateTaskById(taskId, (t) => ({ ...t, title }));
          },
          onAppChange: (appName) => {
            updateTaskById(taskId, (t) => ({ ...t, currentApp: appName }));
          },
          onFileModified: (filePath) => {
            updateTaskById(taskId, (t) => ({
              ...t,
              modifiedFiles: t.modifiedFiles.includes(filePath)
                ? t.modifiedFiles
                : [...t.modifiedFiles, filePath],
            }));
          },
          onCreatedFile: (filePath) => {
            updateTaskById(taskId, (t) => ({
              ...t,
              createdFiles: t.createdFiles.includes(filePath)
                ? t.createdFiles
                : [...t.createdFiles, filePath],
            }));
          },
          onBackup: (backupPath) => {
            updateTaskById(taskId, (t) => ({
              ...t,
              backups: t.backups.includes(backupPath) ? t.backups : [...t.backups, backupPath],
            }));
          },
          onScreenshot: (shot) => {
            updateTaskById(taskId, (t) => ({
              ...t,
              screenshots: [...t.screenshots, shot],
            }));
          },
          onArtifact: (artifact) => {
            updateTaskById(taskId, (t) => ({
              ...t,
              artifacts: [...t.artifacts, artifact],
            }));
          },
          onTokenUsage: (usage) => {
            updateTaskById(taskId, (t) => ({ ...t, tokenUsage: usage }));
          },
          onTestResult: (passed, label) => {
            updateTaskById(taskId, (t) => ({
              ...t,
              testsPassed: passed ? [...t.testsPassed, label] : t.testsPassed,
              testsFailed: !passed ? [...t.testsFailed, label] : t.testsFailed,
            }));
          },
          onPendingUserAction: (note) => {
            updateTaskById(taskId, (t) => ({
              ...t,
              pendingUserActions: t.pendingUserActions.includes(note)
                ? t.pendingUserActions
                : [...t.pendingUserActions, note],
            }));
          },
          onStepsUpdate: (nextSteps) => {
            setActiveSteps(nextSteps);
            params.onStepsUpdate?.(nextSteps);
            const errs = nextSteps
              .filter((s) => s.status === 'failed' && s.error)
              .map((s) => ({ stepTitle: s.title, message: s.error! }));
            updateTaskById(taskId, (t) => ({ ...t, steps: nextSteps, errors: errs }));
          },
          onRequestPermission: requestPermission,
          onConfirmAction: confirmActionAsync,
          onLog: (t, d, s) => pushAudit(t, d, s, 'system'),
        });

        const hasFailed = result.steps.some((s) => s.status === 'failed');
        const finalStatus: BackgroundTask['status'] = result.aborted
          ? 'aborted'
          : hasFailed
            ? 'failed'
            : 'completed';

        updateTaskById(taskId, (t) => ({
          ...t,
          status: finalStatus,
          title: result.taskTitle || t.title,
          finishedAt: new Date().toISOString(),
          steps: result.steps,
          artifacts: result.artifacts,
          screenshots: result.screenshots,
          modifiedFiles: result.modifiedFiles,
          createdFiles: result.createdFiles,
          backups: result.backups,
          testsPassed: result.testsPassed,
          testsFailed: result.testsFailed,
          pendingUserActions: result.pendingUserActions,
          currentApp: result.currentApp || t.currentApp,
          tokenUsage: result.usage || t.tokenUsage,
          summary: result.summary,
          assistantMessage: result.assistantMessage,
          youtubeResult: result.youtubeResult,
          openedUrls: result.openedUrls,
        }));

        return result;
      } catch (err: any) {
        const isAbort = err?.name === 'AbortError' || entry.stopped;
        updateTaskById(taskId, (t) => ({
          ...t,
          status: isAbort ? 'aborted' : 'failed',
          finishedAt: new Date().toISOString(),
          errors: isAbort
            ? t.errors
            : [...t.errors, { stepTitle: 'Execução', message: err?.message || 'Erro.' }],
          summary: isAbort ? 'Interrompida pelo usuário.' : err?.message || 'Falha na tarefa.',
        }));
        throw err;
      } finally {
        taskControllersRef.current.delete(taskId);
        const stillRunning = taskControllersRef.current.size > 0;
        setIsExecuting(stillRunning);
        if (!stillRunning) setActiveTaskLabel(null);
      }
    },
    [
      acquireFileLock,
      bridgeConfig,
      bridgeTelemetry?.connected,
      confirmActionAsync,
      pushAudit,
      releaseFileLock,
      requestPermission,
      settings,
      updateTaskById,
    ]
  );

  const executeVoiceTask = useCallback(
    async (
      voiceInstruction: string,
      callHistory?: Array<{ role: 'user' | 'assistant'; text: string }>
    ): Promise<string | null> => {
      const effectiveHistory =
        Array.isArray(callHistory) && callHistory.length > 0 ? callHistory : history;
      const result = await handleRunUnifiedRequest({
        message: voiceInstruction,
        attachedPaths: [],
        history: effectiveHistory,
      });
      setHistory((prev) => [
        ...prev.slice(-14),
        { role: 'user', text: voiceInstruction },
        { role: 'assistant', text: result.assistantMessage },
      ]);
      return result.spokenSummary || result.summary || result.assistantMessage || null;
    },
    [handleRunUnifiedRequest, history]
  );

  const handleSubmitDevPlan = async (text: string) => {
    stopFlagRef.current = false;
    setConsoleError(null);
    setIsPlanning(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    try {
      const res = await fetch('/api/agent/plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instruction: text,
          aiProvider: settings.selectedAiProvider,
          aiModel: settings.selectedAiModel,
          thinkingLevel: settings.thinkingLevel,
          autonomyMode: settings.autonomyMode,
          bridgeConnected: Boolean(bridgeTelemetry?.connected),
          history,
          screenCaptureBase64: pendingScreenAttach,
        }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro ao gerar plano.');
      setPlan({
        id: `plan-${Date.now()}`,
        goal: text,
        createdAt: new Date().toISOString(),
        thinkingLevel: data.thinkingLevel || settings.thinkingLevel,
        modelUsed: data.modelUsed || settings.selectedAiModel,
        assistantMessage: data.assistantMessage || '',
        reasoningSummary: data.reasoningSummary || '',
        needsUserApproval: Boolean(data.needsUserApproval),
        errorRecoveryNote: data.errorRecoveryNote || '',
        steps: (Array.isArray(data.steps) ? data.steps : []).map((s: AgentStep) => ({
          ...s,
          status: bridgeTelemetry?.connected ? 'pending' : 'ready_for_bridge',
        })),
      });
      setInstruction('');
      setPendingScreenAttach(null);
      setHistory((prev) => [...prev.slice(-6), { role: 'user', text }]);
    } catch (err: any) {
      if (err?.name !== 'AbortError') setConsoleError(err?.message || 'Falha.');
    } finally {
      setIsPlanning(false);
    }
  };

  const handleRecoverStep = async (failedStep: AgentStep) => {
    if (!plan) return;
    try {
      const res = await fetch('/api/agent/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          step: failedStep,
          errorOutput: failedStep.error || 'Erro',
          originalGoal: plan.goal,
          thinkingLevel: settings.thinkingLevel,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Erro.');
      setPlan((prev) =>
        prev
          ? {
              ...prev,
              steps: [
                ...prev.steps,
                {
                  id: `fix-${Date.now()}`,
                  title: `Correção: ${failedStep.title}`,
                  category: failedStep.category,
                  description: `${data.diagnosis} — ${data.explanation}`,
                  tool: failedStep.tool,
                  command: data.suggestedFixCommand,
                  riskLevel: data.riskLevel || 'medium',
                  requiresApproval: Boolean(data.requiresApproval),
                  reversible: data.riskLevel !== 'high',
                  expectedOutcome: 'Corrigir falha anterior.',
                  fallbackHint: 'Revise manualmente se necessário.',
                  status: bridgeTelemetry?.connected ? 'pending' : 'ready_for_bridge',
                },
              ],
            }
          : null
      );
    } catch (err: any) {
      setConsoleError(err?.message || 'Falha na autocorreção.');
    }
  };

  const isPillWindow =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('mode') === 'pill';

  const companionSettings = {
    ...DEFAULT_COMPANION_SETTINGS,
    ...(settings.companion || {}),
    sounds: {
      ...DEFAULT_COMPANION_SETTINGS.sounds,
      ...(settings.companion?.sounds || {}),
      events: {
        ...DEFAULT_COMPANION_SETTINGS.sounds.events,
        ...(settings.companion?.sounds?.events || {}),
      },
    },
    powerPrefs: {
      ...DEFAULT_COMPANION_SETTINGS.powerPrefs,
      ...(settings.companion?.powerPrefs || {}),
    },
  };

  const handlePillUpdateSettings = useCallback(
    (patch: Partial<typeof DEFAULT_COMPANION_SETTINGS>) => {
      handleUpdateSettings({
        ...settings,
        companion: {
          ...companionSettings,
          ...patch,
          sounds: patch.sounds
            ? {
                ...companionSettings.sounds,
                ...patch.sounds,
                events: {
                  ...companionSettings.sounds.events,
                  ...(patch.sounds.events || {}),
                },
              }
            : companionSettings.sounds,
          powerPrefs: patch.powerPrefs
            ? { ...companionSettings.powerPrefs, ...patch.powerPrefs }
            : companionSettings.powerPrefs,
        },
      });
    },
    [companionSettings, handleUpdateSettings, settings]
  );

  const handlePillRunCommand = useCallback(
    async (prompt: string): Promise<string | void> => {
      const result = await handleRunUnifiedRequest({
        message: prompt,
        attachedPaths: [],
        history,
      });
      setHistory((prev) => [
        ...prev.slice(-14),
        { role: 'user', text: prompt },
        { role: 'assistant', text: result.assistantMessage },
      ]);
      return result.spokenSummary || result.summary || result.assistantMessage;
    },
    [handleRunUnifiedRequest, history]
  );

  const handlePillCaptureScreenshot = useCallback(async () => {
    if (window.tropaDesktop?.captureScreenshot) {
      return window.tropaDesktop.captureScreenshot({ target: 'screen', label: 'TROPA PILL' });
    }
    return {
      ok: false,
      error:
        'Captura real de desktop requer o app Windows (Electron). No navegador use a aba Visão em Ferramentas Desenvolvedor.',
    };
  }, []);

  const handlePillAnalyzeScreen = useCallback(
    async (dataUrl: string, question?: string) => {
      try {
        const localVisionId =
          settings.localModels?.defaultVisionModelId ||
          (settings.selectedAiProvider === 'local' ? settings.selectedAiModel : '');

        if (localVisionId) {
          const res = await fetch('/api/local-models/analyze-vision', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              modelId: localVisionId,
              imageBase64: dataUrl,
              question: question || 'Descreva brevemente o que está visível na tela e possíveis ações úteis.',
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) {
            return { ok: false, error: data?.error || 'Falha ao analisar tela localmente.' };
          }
          return {
            ok: true,
            analysis: `[Local · ${data.model || 'Ollama'}] ${data.analysis || 'Análise concluída.'}`,
          };
        }

        const res = await fetch('/api/agent/analyze-screen', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: dataUrl,
            question: question || 'Descreva brevemente o que está visível na tela e possíveis ações úteis.',
            thinkingLevel: settings.thinkingLevel,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, error: data?.error || 'Falha ao analisar captura.' };
        return { ok: true, analysis: data?.analysis || data?.summary || 'Análise concluída.' };
      } catch (err: any) {
        return { ok: false, error: err?.message || 'Erro ao enviar captura para análise.' };
      }
    },
    [settings.localModels?.defaultVisionModelId, settings.selectedAiModel, settings.selectedAiProvider, settings.thinkingLevel]
  );

  useEffect(() => {
    if (!isPillWindow) return;
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, [isPillWindow]);

  const [firedAlarmBanner, setFiredAlarmBanner] = useState<{
    id: string;
    label: string;
    timeHm: string;
  } | null>(null);

  useEffect(() => {
    if (isPillWindow) return;
    const handleFired = (alarm: any) => {
      setFiredAlarmBanner({
        id: String(alarm?.id || 'alarm'),
        label: String(alarm?.label || 'Alarme TROPA AI'),
        timeHm: String(alarm?.timeHm || ''),
      });
      companionSounds.playAlarmChime(3);
      pushAudit('Alarme disparado', `${alarm?.label || 'Alarme'} (${alarm?.timeHm || ''})`, 'info', 'system');
    };
    const offIpc = window.tropaDesktop?.onAlarmFired?.(handleFired);
    const interval = window.tropaDesktop?.isDesktopApp
      ? null
      : window.setInterval(() => {
          const list = loadLocalAlarms();
          if (!list.length) return;
          const now = new Date();
          const key = `${formatLocalDateIso(now)} ${formatLocalTimeHm(now)}`;
          let changed = false;
          for (const alarm of list) {
            if (!shouldAlarmFireAt(alarm, now)) continue;
            alarm.lastTriggeredKey = key;
            if (alarm.repeat === 'once') alarm.enabled = false;
            changed = true;
            handleFired(alarm);
          }
          if (changed) saveLocalAlarms(list);
        }, 15000);
    return () => {
      offIpc?.();
      if (interval) window.clearInterval(interval);
    };
  }, [isPillWindow, pushAudit]);

  // Keep renderer companion.enabled synced with Electron floating pill & ensure startup auto-open
  useEffect(() => {
    if (isPillWindow || !window.tropaDesktop?.isDesktopApp) return;
    let cancelled = false;
    const ensureStartupPill = async () => {
      const enabledInSettings = settingsRef.current.companion?.enabled !== false;
      if (!window.tropaDesktop?.getPillStatus || !window.tropaDesktop?.setPillVisible) return;
      try {
        const status = await window.tropaDesktop.getPillStatus();
        if (cancelled || !status) return;
        if (enabledInSettings && (!status.visible || !status.loaded)) {
          await window.tropaDesktop.setPillVisible(true, { persist: true });
        }
      } catch {
        // Ignore IPC startup timing issues
      }
    };
    const timer = window.setTimeout(() => void ensureStartupPill(), 650);
    const offVis = window.tropaDesktop.onPillVisibilityChanged?.((visible) => {
      if (cancelled) return;
      setSettings((prev) => {
        const currentEnabled = prev.companion?.enabled !== false;
        if (currentEnabled === visible) return prev;
        const next = {
          ...prev,
          companion: {
            ...DEFAULT_COMPANION_SETTINGS,
            ...(prev.companion || {}),
            enabled: visible,
          },
        };
        saveTropaSettings(next);
        return next;
      });
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      offVis?.();
    };
  }, [isPillWindow]);

  const activeModelMode: 'local' | 'online' =
    settings.selectedAiProvider === 'local' ? 'local' : 'online';
  const activeModelName = settings.selectedAiModel || settings.selectedAiProvider;

  if (isPillWindow) {
    return (
      <div className="w-screen h-screen bg-transparent overflow-hidden">
        <PillErrorBoundary>
          <TropaPill
            standaloneMode
            settings={companionSettings}
            wakePhrase={settings.wakeWord.phrase}
            language={settings.language}
            isExecutingTask={isExecuting}
            activeTaskLabel={activeTaskLabel}
            activeModelMode={activeModelMode}
            activeModelName={activeModelName}
            activeModelProvider={settings.selectedAiProvider}
            selectedMicDeviceId={settings.selectedMicDeviceId}
            onUpdateSettings={handlePillUpdateSettings}
            onRunCommand={handlePillRunCommand}
            onStopAll={() => {
              handleStopAllTasks();
              handleEmergencyStop();
            }}
            onCaptureScreenshot={handlePillCaptureScreenshot}
            onAnalyzeScreen={handlePillAnalyzeScreen}
            onOpenMainWindow={() => {
              void window.tropaDesktop?.restoreWindow?.();
            }}
          />
        </PillErrorBoundary>
      </div>
    );
  }

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#000000] flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-zinc-800 border-t-red-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (needsAuth) {
    return (
      <SignedOutLanding
        onGoogleSignIn={handleGoogleSignIn}
        onAuthSuccess={handleAuthSuccess}
        isGoogleSigningIn={isGoogleSigningIn}
        notice={authNotice}
      />
    );
  }

  // Separate Developer Diagnostics Workspace (only when explicitly enabled in Settings)
  if (developerMode && devViewOpen) {
    return (
      <div className="h-screen flex flex-col bg-[#050505] text-zinc-100 overflow-hidden">
        <header className="h-14 px-4 sm:px-6 border-b border-zinc-800 bg-[#0A0A0B] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDevViewOpen(false)}
              className="px-3 py-1.5 rounded-lg border border-zinc-800 hover:bg-zinc-900 text-xs text-zinc-200 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Voltar ao TROPA AI</span>
            </button>
            <div className="flex items-center gap-1">
              {[
                { id: 'console' as DevTab, label: 'Console', icon: Terminal },
                { id: 'vision' as DevTab, label: 'Visão', icon: Eye },
                { id: 'gmail' as DevTab, label: 'Gmail', icon: Mail },
                { id: 'bridge' as DevTab, label: 'Ponte .EXE', icon: Cpu },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDevTab(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
                      devTab === t.id ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={handleEmergencyStop}
            className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <OctagonX className="w-3.5 h-3.5" />
            <span>Interromper</span>
          </button>
        </header>

        <div className="flex-1 flex overflow-hidden">
          <main className="flex-1 overflow-y-auto">
            {devTab === 'console' && (
              <CommandConsole
                plan={plan}
                isPlanning={isPlanning}
                isExecuting={isExecuting}
                isListening={isListeningDev}
                voiceEnabled={settings.autoSpeakResponses}
                thinkingLevel={settings.thinkingLevel}
                autonomyMode={settings.autonomyMode}
                bridgeConnected={Boolean(bridgeTelemetry?.connected)}
                pendingScreenAttach={pendingScreenAttach}
                instruction={instruction}
                errorMessage={consoleError}
                onInstructionChange={setInstruction}
                onThinkingLevelChange={(level) => handleUpdateSettings({ ...settings, thinkingLevel: level })}
                onAutonomyModeChange={(mode) => handleUpdateSettings({ ...settings, autonomyMode: mode })}
                onToggleVoiceInput={() => {
                  if (isListeningDev) {
                    speechHandleRef.current?.stop();
                    setIsListeningDev(false);
                    return;
                  }
                  const h = startVoiceRecognition({
                    onTranscript: (t) => setInstruction(t),
                    onEnd: () => setIsListeningDev(false),
                    onError: (m) => {
                      setConsoleError(m);
                      setIsListeningDev(false);
                    },
                  });
                  if (h) {
                    speechHandleRef.current = h;
                    setIsListeningDev(true);
                  }
                }}
                onToggleVoiceOutput={() =>
                  handleUpdateSettings({ ...settings, autoSpeakResponses: !settings.autoSpeakResponses })
                }
                onClearScreenAttach={() => setPendingScreenAttach(null)}
                onSubmitInstruction={(t) => void handleSubmitDevPlan(t)}
                onExecuteAllSteps={() => plan && void executeAutonomousPlan(plan)}
                onExecuteStep={requestStepExecution}
                onRecoverStep={handleRecoverStep}
                onOpenBridgeTab={() => setDevTab('bridge')}
              />
            )}
            {devTab === 'vision' && (
              <VisionScreenPanel
                thinkingLevel={settings.thinkingLevel}
                onSendImageToConsole={(img, promptText) => {
                  setPendingScreenAttach(img);
                  setInstruction(promptText);
                  setDevTab('console');
                }}
                onAuditLog={(t, d, s) => pushAudit(t, d, s, 'vision')}
              />
            )}
            {devTab === 'gmail' &&
              (gmailToken ? (
                <GmailPanel
                  token={gmailToken}
                  onAuthExpired={() => setGmailToken(null)}
                  onRequestConfirmation={setPendingConfirmation}
                  onAuditLog={(t, d, s) => pushAudit(t, d, s, 'gmail')}
                />
              ) : (
                <div className="max-w-md mx-auto py-16 px-6 text-center space-y-4">
                  <p className="text-sm text-zinc-300">Conecte sua conta Google para acessar o Gmail.</p>
                  <div className="flex justify-center">
                    <GoogleSignInButton onClick={handleGoogleSignIn} disabled={isGoogleSigningIn} />
                  </div>
                </div>
              ))}
            {devTab === 'bridge' && (
              <BridgeSetupPanel
                config={bridgeConfig}
                telemetry={bridgeTelemetry}
                connecting={bridgeConnecting}
                connectError={bridgeError}
                onConfigChange={setBridgeConfig}
                onConnect={handleConnectBridge}
                onDisconnect={() => setBridgeTelemetry(null)}
                onAuditLog={(t, d, s) => pushAudit(t, d, s, 'processes')}
              />
            )}
          </main>
          <div className="hidden xl:block w-80 shrink-0 h-full">
            <ActivityTimeline
              entries={auditEntries}
              activeTaskLabel={activeTaskLabel}
              onClear={() => setAuditEntries([])}
            />
          </div>
        </div>
        <ConfirmationModal confirmation={pendingConfirmation} onClose={() => setPendingConfirmation(null)} />
        <PermissionPromptModal
          request={activePermissionRequest}
          onResolve={(res) => activePermissionRequest?.onResolve(res)}
        />
      </div>
    );
  }

  // PRIMARY USER-FACING APP: ONLY 3 CLEAN AREAS (CHAT · LIVE CALL · SETTINGS)
  return (
    <div className="relative h-screen flex flex-col bg-transparent text-white overflow-hidden">
      <InteractiveBackground settings={settings.background || DEFAULT_BACKGROUND_SETTINGS} />
      <CustomCursorOverlay settings={settings.cursor || DEFAULT_CURSOR_SETTINGS} />
      <header className="relative z-20 h-16 px-5 sm:px-8 border-b border-zinc-900/90 bg-[#050505]/85 backdrop-blur-sm flex items-center justify-between gap-6 shrink-0">
        {/* Brand */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-8 h-8 rounded-lg overflow-hidden border border-red-900/70 bg-black">
            <img src={TROPA_ICON} alt="TROPA AI" className="w-full h-full object-cover" />
          </div>
          <span className="font-display text-base font-bold tracking-tight text-white whitespace-nowrap">
            TROPA AI
          </span>
        </div>

        {/* ONLY THREE PRIMARY NAV TABS */}
        <nav className="flex items-center gap-1 p-1 rounded-full bg-[#0F0F12] border border-zinc-800/80">
          <button
            type="button"
            onClick={() => setArea('chat')}
            className={`px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              area === 'chat' ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chat</span>
          </button>
          <button
            type="button"
            onClick={() => setArea('live')}
            className={`px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              area === 'live' ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Phone className="w-3.5 h-3.5" />
            <span>Live Call</span>
          </button>
          <button
            type="button"
            onClick={() => setArea('settings')}
            className={`px-4 py-1.5 rounded-full text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              area === 'settings' ? 'bg-red-600 text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Settings</span>
          </button>
        </nav>

        {/* Right indicator: emergency STOP during task execution, otherwise wake word */}
        <div className="min-w-[84px] flex justify-end shrink-0">
          {isExecuting ? (
            <button
              type="button"
              onClick={handleEmergencyStop}
              className="px-3 py-1.5 rounded-full bg-red-600 hover:bg-red-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shadow-[0_0_20px_rgba(220,38,38,0.45)]"
            >
              <OctagonX className="w-3.5 h-3.5" />
              <span>STOP</span>
            </button>
          ) : wakeActive ? (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-red-400 whitespace-nowrap">
              <Mic className="w-3.5 h-3.5" />
              <span>“{settings.wakeWord.phrase}”</span>
            </span>
          ) : null}
        </div>
      </header>

      <main className="relative z-10 flex-1 overflow-y-auto bg-transparent">
        {area === 'chat' && (
          <ChatView
            settings={settings}
            activeTaskLabel={activeTaskLabel}
            activeSteps={activeSteps}
            isExecutingTask={isExecuting}
            tasks={tasks}
            onStopTask={handleStopTask}
            onStopAllTasks={handleStopAllTasks}
            onStartLiveCall={() => {
              setArea('live');
              setLiveAutoStartSignal((n) => n + 1);
            }}
            onOpenSettings={() => setArea('settings')}
            onStopExecution={handleEmergencyStop}
            accountId={user?.uid || user?.email || undefined}
            onRunUnifiedRequest={handleRunUnifiedRequest}
          />
        )}

        {area === 'live' && (
          <LiveCallStage
            settings={settings}
            autoStartSignal={liveAutoStartSignal}
            bridgeConnected={Boolean(bridgeTelemetry?.connected)}
            onRequestPermission={requestPermission}
            onExecuteVoiceTask={executeVoiceTask}
          />
        )}

        {area === 'settings' && (
          <SimpleSettingsView
            user={user}
            hasGmailToken={Boolean(gmailToken)}
            settings={settings}
            permissions={permissions}
            authorizedFolders={authorizedFolders}
            developerMode={developerMode}
            onChangeSettings={handleUpdateSettings}
            onAuthorizedFoldersChange={setAuthorizedFolders}
            onRevokePermission={handleRevokePermission}
            onRequestPermission={requestPermission}
            onToggleDeveloperMode={handleToggleDevMode}
            onConnectGmail={handleGoogleSignIn}
            onLogout={handleLogout}
            onOpenDevConsole={() => setDevViewOpen(true)}
            onAuditLog={(t, d, s) => pushAudit(t, d, s, 'system')}
          />
        )}
      </main>

      <LiveCallFloatingPanel
        open={floatingCallOpen}
        settings={settings}
        initialGreeting={floatingGreet}
        onClose={() => {
          setFloatingCallOpen(false);
          setFloatingGreet(false);
        }}
        onToggleStayOnTop={() =>
          handleUpdateSettings({
            ...settings,
            avatar: { ...settings.avatar, stayOnTop: !settings.avatar.stayOnTop },
          })
        }
        onAuditLog={(t, d, s) => pushAudit(t, d, s, 'voice')}
      />

      <ConfirmationModal
        confirmation={pendingConfirmation}
        onClose={() => setPendingConfirmation(null)}
      />

      <PermissionPromptModal
        request={activePermissionRequest}
        onResolve={(res) => activePermissionRequest?.onResolve(res)}
      />

      {firedAlarmBanner && (
        <div className="fixed bottom-4 right-4 z-[60] max-w-sm rounded-2xl border border-amber-500/70 bg-[#141008]/95 backdrop-blur-xl shadow-2xl p-4 flex items-center gap-3">
          <BellRing className="w-6 h-6 text-amber-300 animate-bounce shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-amber-100 truncate">{firedAlarmBanner.label}</p>
            <p className="text-xs text-amber-300/80">Alarme · {firedAlarmBanner.timeHm}</p>
          </div>
          <button
            type="button"
            onClick={() => setFiredAlarmBanner(null)}
            className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold shrink-0"
          >
            Parar
          </button>
        </div>
      )}

      {!window.tropaDesktop?.isDesktopApp && (
        <TropaPill
          settings={companionSettings}
          wakePhrase={settings.wakeWord.phrase}
          language={settings.language}
          isExecutingTask={isExecuting}
          activeTaskLabel={activeTaskLabel}
          activeModelMode={activeModelMode}
          activeModelName={activeModelName}
          activeModelProvider={settings.selectedAiProvider}
          selectedMicDeviceId={settings.selectedMicDeviceId}
          onUpdateSettings={handlePillUpdateSettings}
          onRunCommand={handlePillRunCommand}
          onStopAll={() => {
            handleStopAllTasks();
            handleEmergencyStop();
          }}
          onCaptureScreenshot={handlePillCaptureScreenshot}
          onAnalyzeScreen={handlePillAnalyzeScreen}
          onOpenMainWindow={() => setArea('chat')}
        />
      )}
    </div>
  );
}
