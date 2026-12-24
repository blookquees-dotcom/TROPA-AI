/**
 * Centralized cross-platform configuration for TROPA AI (Web, Windows Desktop, and shared API).
 * Keep the official domain here instead of scattering URLs across components.
 */
export const OFFICIAL_SITE_URL = (
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_TROPA_SITE_URL) ||
  'https://tropa-ai.up.railway.app'
)
  .trim()
  .replace(/\/+$/, '');

export const APP_VERSION = '5.2.0';
export const CURRENT_TERMS_VERSION = '2026-12-23-v1';

export function isDesktopRuntime(): boolean {
  return Boolean(typeof window !== 'undefined' && (window as any).tropaDesktop?.isDesktopApp);
}

/**
 * Returns the base URL for shared cross-platform relay endpoints
 * (/api/devices/*, /api/alarms*, /api/terms/*):
 * - On the official website (same origin), returns '' to use relative paths.
 * - Inside the packaged Electron Windows app (running locally on 127.0.0.1:3000),
 *   returns the official Railway backend so PC and Android stay synchronized.
 */
export function getSharedApiBaseUrl(): string {
  if (isDesktopRuntime()) {
    return OFFICIAL_SITE_URL;
  }
  return '';
}

export function sharedApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getSharedApiBaseUrl()}${normalized}`;
}
