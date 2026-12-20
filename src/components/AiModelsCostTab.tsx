import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  ExternalLink,
  RefreshCw,
  Eye,
  EyeOff,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  Crown,
  Check,
  Loader2,
  KeyRound,
} from 'lucide-react';
import type {
  AiModelOption,
  AiProviderId,
  CatalogProviderEntry,
  ProviderStatusInfo,
  TropaPersistentSettings,
  UsageSummaryResponse,
} from '../types';

interface AiModelsCostTabProps {
  settings: TropaPersistentSettings;
  onChangeSettings: (next: TropaPersistentSettings) => void;
  onAuditLog?: (
    title: string,
    detail: string,
    severity: 'info' | 'success' | 'warning' | 'error' | 'security'
  ) => void;
}

type ModelSubTab = 'free' | 'paid';

export function AiModelsCostTab({
  settings,
  onChangeSettings,
  onAuditLog,
}: AiModelsCostTabProps) {
  const [subTab, setSubTab] = useState<ModelSubTab>('free');
  const [catalog, setCatalog] = useState<CatalogProviderEntry[]>([]);
  const [providers, setProviders] = useState<Record<string, ProviderStatusInfo>>({});
  const [authorizedPaid, setAuthorizedPaid] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [liveModelsMap, setLiveModelsMap] = useState<Record<string, AiModelOption[]>>({});
  const [refreshingProv, setRefreshingProv] = useState<string | null>(null);

  // Per-card local drafts
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [showKeyMap, setShowKeyMap] = useState<Record<string, boolean>>({});
  const [chosenModelMap, setChosenModelMap] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/providers/catalog');
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (Array.isArray(data.catalog)) setCatalog(data.catalog);
        if (data.providers && typeof data.providers === 'object') {
          setProviders(data.providers);
        }
        if (data.usage) {
          const u = data.usage as UsageSummaryResponse;
          setAuthorizedPaid(Array.isArray(u.budget?.authorizedPaidProviders) ? u.budget.authorizedPaidProviders : []);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const freeEntries = useMemo(() => catalog.filter((c) => c.category === 'free'), [catalog]);
  const paidEntries = useMemo(() => catalog.filter((c) => c.category === 'paid'), [catalog]);

  const getModelsForEntry = useCallback(
    (entry: CatalogProviderEntry): AiModelOption[] => {
      const live = liveModelsMap[entry.vaultProvider];
      if (live && live.length > 0) {
        if (entry.id === 'google_pro') {
          const filtered = live.filter((m) => /pro/i.test(m.id));
          return filtered.length > 0 ? filtered : entry.models;
        }
        if (entry.id === 'google_flash') {
          const filtered = live.filter((m) => /flash/i.test(m.id));
          return filtered.length > 0 ? filtered : entry.models;
        }
        return live;
      }
      return entry.models;
    },
    [liveModelsMap]
  );

  // Determine the single active model shown in the top summary card
  const activeSummary = useMemo(() => {
    for (const entry of catalog) {
      if (entry.vaultProvider !== settings.selectedAiProvider) continue;
      const models = getModelsForEntry(entry);
      const found = models.find((m) => m.id === settings.selectedAiModel);
      if (found) {
        return {
          providerName: entry.name,
          modelName: found.name || found.id,
          modelId: found.id,
          isFree: entry.category === 'free',
        };
      }
    }
    const fallbackEntry = catalog.find((c) => c.vaultProvider === settings.selectedAiProvider);
    return {
      providerName: fallbackEntry?.name || settings.selectedAiProvider,
      modelName: settings.selectedAiModel || 'Padrão',
      modelId: settings.selectedAiModel || '',
      isFree: fallbackEntry ? fallbackEntry.category === 'free' : true,
    };
  }, [catalog, getModelsForEntry, settings.selectedAiModel, settings.selectedAiProvider]);

  const isPaidAuthorized = (entryId: string, vaultProvider: string) =>
    authorizedPaid.includes(entryId) || authorizedPaid.includes(vaultProvider);

  const handleTogglePaidAuth = async (entryId: string, vaultProvider: string, nextValue: boolean) => {
    const key = entryId === 'google_pro' ? 'google_pro' : vaultProvider;
    const nextList = nextValue
      ? Array.from(new Set([...authorizedPaid, key]))
      : authorizedPaid.filter((p) => p !== key && (entryId === 'google_pro' ? true : p !== entryId));
    setBusyId(entryId);
    setFeedback(null);
    try {
      const res = await fetch('/api/usage/budget', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ authorizedPaidProviders: nextList }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const updated = data?.usage?.budget?.authorizedPaidProviders;
        setAuthorizedPaid(Array.isArray(updated) ? updated : nextList);
        setFeedback({
          id: entryId,
          ok: true,
          text: nextValue ? 'Uso pago autorizado.' : 'Uso pago bloqueado.',
        });
        onAuditLog?.('Autorização de provedor', `${entryId}: ${nextValue ? 'autorizado' : 'bloqueado'}`, 'security');
      } else {
        setFeedback({ id: entryId, ok: false, text: 'Não foi possível atualizar a permissão.' });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveAndVerify = async (entry: CatalogProviderEntry) => {
    const draft = (keyDrafts[entry.id] || '').trim();
    const meta = providers[entry.vaultProvider];
    if (!draft && !meta?.configured) {
      setFeedback({ id: entry.id, ok: false, text: 'Cole uma API key antes de verificar.' });
      return;
    }

    setBusyId(entry.id);
    setFeedback(null);
    try {
      // Save new key if pasted
      if (draft.length >= 8) {
        const saveRes = await fetch(`/api/providers/${encodeURIComponent(entry.vaultProvider)}/key`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ apiKey: draft }),
        });
        const saveData = await saveRes.json().catch(() => ({}));
        if (!saveRes.ok) {
          setFeedback({ id: entry.id, ok: false, text: saveData?.error || 'Falha ao salvar a chave.' });
          return;
        }
        setKeyDrafts((prev) => ({ ...prev, [entry.id]: '' }));
      } else if (draft.length > 0) {
        setFeedback({ id: entry.id, ok: false, text: 'A API key parece curta demais.' });
        return;
      }

      // Immediately verify connection
      const verifyRes = await fetch(`/api/providers/${encodeURIComponent(entry.vaultProvider)}/verify`, {
        method: 'POST',
      });
      const verifyData = await verifyRes.json().catch(() => ({}));
      const ok = Boolean(verifyData?.ok);
      setFeedback({
        id: entry.id,
        ok,
        text: verifyData?.message || verifyData?.error || (ok ? 'Chave verificada e conectada!' : 'Falha na verificação.'),
      });
      if (ok) {
        await handleRefreshModels(entry.vaultProvider, true);
      }
      await loadAll();
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveKey = async (entry: CatalogProviderEntry) => {
    setBusyId(entry.id);
    setFeedback(null);
    try {
      await fetch(`/api/providers/${encodeURIComponent(entry.vaultProvider)}/key`, { method: 'DELETE' });
      setFeedback({ id: entry.id, ok: true, text: 'Chave removida.' });
      await loadAll();
    } finally {
      setBusyId(null);
    }
  };

  const handleRefreshModels = async (vaultProvider: string, silent = false) => {
    setRefreshingProv(vaultProvider);
    try {
      const res = await fetch(`/api/providers/${encodeURIComponent(vaultProvider)}/models`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.models) && data.models.length > 0) {
        setLiveModelsMap((prev) => ({ ...prev, [vaultProvider]: data.models }));
      } else if (!silent) {
        setFeedback({
          id: vaultProvider,
          ok: false,
          text: data?.error || 'Salve e verifique a chave para atualizar a lista.',
        });
      }
    } finally {
      setRefreshingProv(null);
    }
  };

  const handleUseModel = (entry: CatalogProviderEntry, modelId: string) => {
    if (!modelId) return;
    onChangeSettings({
      ...settings,
      selectedAiProvider: entry.vaultProvider as AiProviderId,
      selectedAiModel: modelId,
      liveCallAiProvider: entry.vaultProvider as AiProviderId,
      liveCallAiModel: modelId,
    });
    setFeedback({
      id: entry.id,
      ok: true,
      text: `Modelo ativo alterado para ${modelId}.`,
    });
    onAuditLog?.('Modelo de IA alterado', `${entry.name} · ${modelId}`, 'success');
  };

  const openKeyPage = (url: string) => {
    if (window.tropaDesktop?.openExternalUrl) {
      void window.tropaDesktop.openExternalUrl(url, { external: true });
      return;
    }
  };

  const visibleEntries = subTab === 'free' ? freeEntries : paidEntries;

  return (
    <div className="space-y-5">
      {/* Single Clean Active Model Bar */}
      <section className="rounded-2xl border border-red-900/60 bg-[#0E0E10] px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-medium">
            Modelo em uso agora
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm sm:text-base font-bold text-white truncate">
              {activeSummary.providerName}
            </span>
            <span className="text-zinc-600">·</span>
            <span className="text-xs sm:text-sm font-mono text-red-300 truncate">
              {activeSummary.modelName}
            </span>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                activeSummary.isFree
                  ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-300'
                  : 'bg-amber-950/50 border-amber-700/70 text-amber-300'
              }`}
            >
              {activeSummary.isFree ? 'Grátis' : 'Pago'}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="px-3 py-1.5 rounded-xl border border-zinc-800 bg-[#050505] hover:bg-zinc-900 text-xs text-zinc-300 inline-flex items-center gap-1.5 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
      </section>

      {/* ONLY 2 CLEAN SUB-TABS: GRÁTIS / PAGOS */}
      <div className="flex items-center gap-2 p-1 rounded-2xl bg-[#0A0A0C] border border-zinc-800/90 w-fit">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'free'}
          onClick={() => setSubTab('free')}
          className={`px-5 py-2 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
            subTab === 'free'
              ? 'bg-red-600 text-white'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Grátis ({freeEntries.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'paid'}
          onClick={() => setSubTab('paid')}
          className={`px-5 py-2 rounded-xl text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors ${
            subTab === 'paid'
              ? 'bg-red-600 text-white'
              : 'text-zinc-400 hover:text-white'
          }`}
        >
          <Crown className="w-3.5 h-3.5" />
          <span>Pagos ({paidEntries.length})</span>
        </button>
      </div>

      {/* Provider Cards for Active Sub-Tab */}
      {loading && visibleEntries.length === 0 ? (
        <div className="rounded-2xl border border-zinc-800/80 bg-[#0E0E10] p-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-red-500" />
          <span>Carregando modelos...</span>
        </div>
      ) : (
        <div className="space-y-3">
          {visibleEntries.map((entry) => {
            const meta = providers[entry.vaultProvider];
            const isFree = entry.category === 'free';
            const isPaidAuth = isPaidAuthorized(entry.id, entry.vaultProvider);
            const models = getModelsForEntry(entry);
            const selectedHere =
              settings.selectedAiProvider === entry.vaultProvider &&
              models.some((m) => m.id === settings.selectedAiModel);

            const currentDropdownValue =
              chosenModelMap[entry.id] ||
              (selectedHere ? settings.selectedAiModel : models[0]?.id || '');

            const isThisExactModelInUse =
              settings.selectedAiProvider === entry.vaultProvider &&
              settings.selectedAiModel === currentDropdownValue &&
              Boolean(currentDropdownValue);

            const isBusy = busyId === entry.id;
            const draft = keyDrafts[entry.id] || '';
            const statusLabel =
              meta?.status === 'connected'
                ? 'Conectado'
                : meta?.status === 'error'
                  ? 'Erro na chave'
                  : meta?.configured
                    ? 'Chave salva'
                    : 'Sem chave';

            const statusClass =
              meta?.status === 'connected'
                ? 'text-emerald-400 border-emerald-800/70 bg-emerald-950/30'
                : meta?.status === 'error'
                  ? 'text-red-400 border-red-800/70 bg-red-950/30'
                  : meta?.configured
                    ? 'text-amber-300 border-amber-800/70 bg-amber-950/30'
                    : 'text-zinc-400 border-zinc-800 bg-[#050505]';

            return (
              <div
                key={entry.id}
                className={`rounded-2xl border bg-[#0E0E10] p-4 sm:p-5 space-y-3.5 transition-colors ${
                  selectedHere ? 'border-red-600/80' : 'border-zinc-800/90'
                }`}
              >
                {/* Row 1: Provider name + Status + Get Key button */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <h4 className="text-sm font-bold text-white">{entry.name}</h4>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${statusClass}`}>
                      {statusLabel}
                    </span>
                    {selectedHere && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-red-600 text-white inline-flex items-center gap-1">
                        <Check className="w-2.5 h-2.5" />
                        Em uso
                      </span>
                    )}
                    {meta?.configured && meta.maskedKey && (
                      <span className="text-[11px] font-mono text-zinc-500">{meta.maskedKey}</span>
                    )}
                  </div>

                  <a
                    href={entry.officialDocsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      if (window.tropaDesktop?.openExternalUrl) {
                        e.preventDefault();
                        openKeyPage(entry.officialDocsUrl);
                      }
                    }}
                    className="px-3 py-1.5 rounded-xl border border-zinc-700 bg-[#050505] hover:border-red-600/70 hover:text-white text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-red-400" />
                    <span>Pegar Key</span>
                    <ExternalLink className="w-3 h-3 text-zinc-500" />
                  </a>
                </div>

                {/* Row 2: API Key paste + Save & Verify */}
                <div className="flex flex-col sm:flex-row gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showKeyMap[entry.id] ? 'text' : 'password'}
                      value={draft}
                      onChange={(e) =>
                        setKeyDrafts((prev) => ({ ...prev, [entry.id]: e.target.value }))
                      }
                      placeholder={
                        meta?.configured
                          ? `Nova API key para substituir (${entry.vendor})`
                          : `Cole a API key de ${entry.vendor}`
                      }
                      className="w-full bg-[#050505] border border-zinc-800 rounded-xl pl-3.5 pr-9 py-2 text-xs font-mono text-white placeholder:text-zinc-600 focus:outline-none focus:border-red-600"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setShowKeyMap((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
                      aria-label="Mostrar ou ocultar chave"
                    >
                      {showKeyMap[entry.id] ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy || (!draft.trim() && !meta?.configured)}
                    onClick={() => void handleSaveAndVerify(entry)}
                    className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-45 text-xs font-semibold text-white inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{draft.trim() ? 'Salvar e Verificar' : 'Verificar'}</span>
                  </button>

                  {meta?.configured && !meta.usesServerDefault && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleRemoveKey(entry)}
                      className="p-2 rounded-xl border border-zinc-800 hover:bg-red-950/50 text-zinc-400 hover:text-red-300 shrink-0 self-start sm:self-auto"
                      title="Remover chave"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Row 3: Model version dropdown + Use This Model */}
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                  <div className="flex-1 flex items-center gap-1.5">
                    <select
                      value={currentDropdownValue}
                      onChange={(e) =>
                        setChosenModelMap((prev) => ({ ...prev, [entry.id]: e.target.value }))
                      }
                      aria-label={`Escolher versão de ${entry.name}`}
                      className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-600"
                    >
                      {models.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.id})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void handleRefreshModels(entry.vaultProvider)}
                      title="Atualizar versões disponíveis"
                      className="p-2 rounded-xl border border-zinc-800 bg-[#050505] hover:bg-zinc-900 text-zinc-400 hover:text-white shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          refreshingProv === entry.vaultProvider ? 'animate-spin' : ''
                        }`}
                      />
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={!currentDropdownValue}
                    onClick={() => handleUseModel(entry, currentDropdownValue)}
                    className={`px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition-colors ${
                      isThisExactModelInUse
                        ? 'bg-emerald-700 text-white'
                        : 'bg-red-600 hover:bg-red-500 text-white'
                    }`}
                  >
                    {isThisExactModelInUse && <Check className="w-3.5 h-3.5" />}
                    <span>{isThisExactModelInUse ? 'Em uso' : 'Usar este modelo'}</span>
                  </button>
                </div>

                {/* Paid authorization toggle (compact single line, no money clutter) */}
                {!isFree && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/70 text-[11px]">
                    <span className="inline-flex items-center gap-1.5 text-zinc-400">
                      {isPaidAuth ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-amber-300" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 text-red-400" />
                      )}
                      <span>
                        {isPaidAuth
                          ? 'Uso pago autorizado neste provedor.'
                          : 'Uso pago bloqueado até você autorizar.'}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void handleTogglePaidAuth(entry.id, entry.vaultProvider, !isPaidAuth)
                      }
                      className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                        isPaidAuth
                          ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                          : 'bg-amber-600/90 hover:bg-amber-500 text-black'
                      }`}
                    >
                      {isPaidAuth ? 'Bloquear' : 'Autorizar'}
                    </button>
                  </div>
                )}

                {feedback?.id === entry.id && (
                  <p
                    className={`text-xs inline-flex items-center gap-1.5 ${
                      feedback.ok ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {feedback.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{feedback.text}</span>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
