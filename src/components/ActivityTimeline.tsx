import { useMemo, useState } from 'react';
import { Download, Trash2, Search } from 'lucide-react';
import type { AuditEntry, AuditSeverity } from '../types';
import { formatTimePtBr } from '../lib/security';
import { downloadTextFile } from '../lib/bridge';

interface ActivityTimelineProps {
  entries: AuditEntry[];
  activeTaskLabel: string | null;
  onClear: () => void;
}

const SEVERITY_LABEL: Record<AuditSeverity, string> = {
  info: 'Info',
  success: 'Concluído',
  warning: 'Atenção',
  error: 'Erro',
  security: 'Segurança',
};

const SEVERITY_CLASS: Record<AuditSeverity, string> = {
  info: 'text-sky-400',
  success: 'text-emerald-400',
  warning: 'text-amber-400',
  error: 'text-rose-400',
  security: 'text-amber-300',
};

export function ActivityTimeline({ entries, activeTaskLabel, onClear }: ActivityTimelineProps) {
  const [filter, setFilter] = useState<'all' | 'security' | 'error'>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filter === 'security' && entry.severity !== 'security' && entry.severity !== 'warning') {
        return false;
      }
      if (filter === 'error' && entry.severity !== 'error') {
        return false;
      }
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.detail.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q)
      );
    });
  }, [entries, filter, query]);

  const handleExport = () => {
    downloadTextFile(
      `lenovo-agent-auditoria-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(entries, null, 2)
    );
  };

  return (
    <aside className="flex flex-col h-full bg-[#0A1017] border-l border-slate-800/80">
      <div className="px-4 py-4 border-b border-slate-800/80 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-100 truncate">Atividade e auditoria</h2>
          <p className="text-xs text-slate-400 tabular-nums">{entries.length} registros locais</p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleExport}
            disabled={entries.length === 0}
            className="p-2 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 disabled:opacity-40 transition-colors"
            title="Exportar log JSON"
            aria-label="Exportar log JSON"
          >
            <Download className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClear}
            disabled={entries.length === 0}
            className="p-2 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-slate-800 disabled:opacity-40 transition-colors"
            title="Limpar registros"
            aria-label="Limpar registros"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {activeTaskLabel && (
        <div className="px-4 py-2.5 bg-sky-950/40 border-b border-sky-900/60">
          <p className="text-xs font-medium text-sky-300">Em execução agora</p>
          <p className="text-xs text-slate-200 mt-0.5 truncate">{activeTaskLabel}</p>
        </div>
      )}

      <div className="px-4 py-3 border-b border-slate-800/80 space-y-2.5">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar ações..."
            className="w-full bg-[#070B10] border border-slate-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
          />
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 bg-[#070B10] rounded-lg border border-slate-800/80">
          <button
            type="button"
            onClick={() => setFilter('all')}
            className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              filter === 'all' ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Tudo
          </button>
          <button
            type="button"
            onClick={() => setFilter('security')}
            className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              filter === 'security' ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Alertas
          </button>
          <button
            type="button"
            onClick={() => setFilter('error')}
            className={`px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              filter === 'error' ? 'bg-slate-800 text-slate-50' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Erros
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {filtered.length === 0 ? (
          <div className="p-6 text-center space-y-1">
            <p className="text-sm text-slate-300">Nenhuma ação registrada</p>
            <p className="text-xs text-slate-500">
              Cada comando planejado, aprovado, interrompido ou concluído aparece aqui sem expor segredos.
            </p>
          </div>
        ) : (
          filtered.map((entry) => (
            <div key={entry.id} className="px-4 py-3 hover:bg-slate-900/40 transition-colors">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className={`font-medium ${SEVERITY_CLASS[entry.severity]}`}>
                  {SEVERITY_LABEL[entry.severity]}
                </span>
                <span className="font-mono text-slate-500 tabular-nums shrink-0">
                  {formatTimePtBr(entry.timestamp)}
                </span>
              </div>
              <p className="text-xs font-medium text-slate-100 mt-1">{entry.title}</p>
              {entry.detail && (
                <p className="text-xs text-slate-400 mt-0.5 line-clamp-3 break-words">
                  {entry.detail}
                </p>
              )}
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
