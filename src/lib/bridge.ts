import type { ActionCategory, BridgeConfig, BridgeTelemetry } from '../types';
import { isLoopbackBridgeUrl, redactSecrets } from './security';

export interface BridgeExecResult {
  ok: boolean;
  returnCode?: number;
  stdout?: string;
  stderr?: string;
  error?: string;
  imageDataUrl?: string;
  response?: unknown;
}

function validateConfig(config: BridgeConfig): string {
  const cleanUrl = config.url.trim().replace(/\/+$/, '');
  if (!isLoopbackBridgeUrl(cleanUrl)) {
    throw new Error('Por segurança, a ponte local aceita apenas endereços 127.0.0.1 ou localhost.');
  }
  return cleanUrl;
}

export async function fetchBridgeTelemetry(config: BridgeConfig): Promise<BridgeTelemetry> {
  const baseUrl = validateConfig(config);
  if (!config.pairingToken.trim()) {
    throw new Error('Informe o token de pareamento exibido pelo LenovoAIAgent.exe.');
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(`${baseUrl}/telemetry`, {
      headers: { 'X-Agent-Token': config.pairingToken.trim() },
      signal: controller.signal,
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data?.error || 'Falha ao autenticar na ponte local.');
    }
    return data as BridgeTelemetry;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function executeBridgeAction(
  config: BridgeConfig,
  params: { category: ActionCategory; command: string; approvedByUser: boolean },
  signal?: AbortSignal
): Promise<BridgeExecResult> {
  const baseUrl = validateConfig(config);
  const res = await fetch(`${baseUrl}/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Agent-Token': config.pairingToken.trim(),
    },
    body: JSON.stringify(params),
    signal,
  });
  const data = await res.json();
  if (!res.ok) {
    return {
      ok: false,
      error: redactSecrets(data?.error || `Erro HTTP ${res.status}`),
    };
  }
  return data as BridgeExecResult;
}

export async function stopBridgeExecution(config: BridgeConfig): Promise<void> {
  if (!config.pairingToken.trim() || !isLoopbackBridgeUrl(config.url)) return;
  try {
    await fetch(`${config.url.trim().replace(/\/+$/, '')}/stop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Agent-Token': config.pairingToken.trim(),
      },
    });
  } catch {
    // Ignore network errors during emergency stop
  }
}

export async function executeBlenderCode(
  config: BridgeConfig,
  code: string
): Promise<BridgeExecResult> {
  const baseUrl = validateConfig(config);
  const res = await fetch(`${baseUrl}/blender`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Agent-Token': config.pairingToken.trim(),
    },
    body: JSON.stringify({ code }),
  });
  return (await res.json()) as BridgeExecResult;
}

export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
