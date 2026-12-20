import dns from 'dns/promises';
import net from 'net';

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 127) return true; // loopback
    if (parts[0] === 10) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 169 && parts[1] === 254) return true; // link-local / cloud metadata
    if (parts[0] === 0) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:')
    );
  }
  return true;
}

export async function validatePublicWebUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new Error('URL inválida. Informe um endereço completo com https:// ou http://.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Apenas páginas HTTP e HTTPS são permitidas.');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host === 'metadata.google.internal') {
    throw new Error('Endereços locais ou internos não são permitidos para leitura remota.');
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) {
      throw new Error('Endereço IP privado ou de metadados bloqueado por segurança.');
    }
  } else {
    const records = await dns.lookup(host, { all: true }).catch(() => []);
    if (records.length === 0) {
      throw new Error(`Não foi possível resolver o host "${host}".`);
    }
    for (const rec of records) {
      if (isPrivateOrBlockedIp(rec.address)) {
        throw new Error('O endereço resolve para uma rede privada ou local bloqueada.');
      }
    }
  }
  return parsed;
}

export function extractReadableText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || '')
    .replace(/\s+/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

  return { title: title.slice(0, 200), text: stripped.slice(0, 12_000) };
}

export async function readPublicWebPage(rawUrl: string): Promise<{
  url: string;
  title: string;
  text: string;
}> {
  const safeUrl = await validatePublicWebUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(safeUrl.toString(), {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TropaAI/4.2)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
      },
      redirect: 'manual',
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (loc) {
        const nextUrl = new URL(loc, safeUrl.toString()).toString();
        const checked = await validatePublicWebUrl(nextUrl);
        const res2 = await fetch(checked.toString(), {
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; TropaAI/4.2)',
            Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9',
          },
          redirect: 'error',
          signal: controller.signal,
        });
        if (!res2.ok) throw new Error(`Falha ao ler página (HTTP ${res2.status}).`);
        const html2 = await res2.text();
        return { url: checked.toString(), ...extractReadableText(html2) };
      }
    }
    if (!res.ok) throw new Error(`Falha ao ler página (HTTP ${res.status}).`);
    const html = await res.text();
    return { url: safeUrl.toString(), ...extractReadableText(html) };
  } finally {
    clearTimeout(timer);
  }
}
