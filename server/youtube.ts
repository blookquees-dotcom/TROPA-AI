export interface YouTubeCandidate {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  views: string;
  url: string;
  thumbnailUrl?: string;
  matchScore: number;
  matchReason: string;
}

export interface YouTubeSearchResult {
  query: string;
  bestMatch: YouTubeCandidate | null;
  candidates: YouTubeCandidate[];
  searchUrl: string;
  source: 'youtube_direct' | 'fallback_link';
  note?: string;
}

function normalize(text: string): string {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const PENALTY_TERMS = [
  'cover',
  'karaoke',
  'instrumental',
  'remix',
  'slowed',
  'reverb',
  'sped up',
  'nightcore',
  'reaction',
  'react',
  'tutorial',
  'lesson',
  'aula',
  'parody',
  'parodia',
  'ao vivo',
  'live',
  'acoustic',
  'acustico',
  '8d audio',
];

export function scoreYouTubeCandidate(
  query: string,
  title: string,
  channel: string,
  artist?: string,
  requestedVersion?: string
): { score: number; reason: string } {
  const qNorm = normalize(query);
  const tNorm = normalize(title);
  const cNorm = normalize(channel);
  const aNorm = normalize(artist || '');
  const vNorm = normalize(requestedVersion || '');
  const fullMeta = `${tNorm} ${cNorm}`;

  let score = 0;
  const reasons: string[] = [];

  const qTokens = qNorm.split(' ').filter((w) => w.length > 1);
  if (qTokens.length > 0) {
    const matched = qTokens.filter((w) => fullMeta.includes(w));
    const ratio = matched.length / qTokens.length;
    score += Math.round(ratio * 45);
    if (ratio >= 0.8) reasons.push('alta correspondência no título');
  }

  if (aNorm) {
    const aTokens = aNorm.split(' ').filter((w) => w.length > 1);
    const artistInChannel = cNorm.includes(aNorm) || aTokens.every((w) => cNorm.includes(w));
    const artistInTitle = tNorm.includes(aNorm) || aTokens.every((w) => tNorm.includes(w));
    if (artistInChannel) {
      score += 28;
      reasons.push('canal corresponde ao artista');
    } else if (artistInTitle) {
      score += 20;
      reasons.push('artista presente no título');
    } else {
      score -= 12;
    }
  }

  if (tNorm.includes('official') || tNorm.includes('oficial') || cNorm.includes('vevo')) {
    score += 14;
    reasons.push('versão oficial/VEVO');
  }

  if (vNorm) {
    if (tNorm.includes(vNorm)) {
      score += 18;
      reasons.push(`versão "${requestedVersion}" confirmada`);
    } else {
      score -= 10;
    }
  }

  const wantedText = `${qNorm} ${vNorm}`;
  for (const term of PENALTY_TERMS) {
    if (tNorm.includes(term) && !wantedText.includes(term)) {
      score -= 16;
      reasons.push(`penalizado por "${term}"`);
      break;
    }
  }

  if (cNorm.includes('topic')) {
    score += 10;
    reasons.push('faixa oficial de álbum (Topic)');
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    reason: reasons.slice(0, 2).join(', ') || 'resultado relevante',
  };
}

function readTextRuns(obj: any): string {
  if (!obj) return '';
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) {
    return obj.runs.map((r: any) => r?.text || '').join('');
  }
  return '';
}

function collectVideoRenderers(node: any, out: any[], limit = 15): void {
  if (!node || typeof node !== 'object' || out.length >= limit) return;
  if (node.videoRenderer && node.videoRenderer.videoId) {
    out.push(node.videoRenderer);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      collectVideoRenderers(item, out, limit);
      if (out.length >= limit) break;
    }
    return;
  }
  for (const key of Object.keys(node)) {
    if (key === 'videoRenderer' || key === 'contents' || key === 'itemSectionRenderer' || key === 'sectionListRenderer' || key === 'twoColumnSearchResultsRenderer' || key === 'primaryContents') {
      collectVideoRenderers(node[key], out, limit);
      if (out.length >= limit) break;
    }
  }
}

export function extractYouTubeVideosFromHtml(
  html: string,
  query: string,
  artist?: string,
  version?: string
): YouTubeCandidate[] {
  const markers = ['var ytInitialData = ', 'window["ytInitialData"] = '];
  let jsonStart = -1;
  for (const marker of markers) {
    const idx = html.indexOf(marker);
    if (idx !== -1) {
      jsonStart = idx + marker.length;
      break;
    }
  }
  if (jsonStart === -1) return [];

  const scriptEnd = html.indexOf(';</script>', jsonStart);
  if (scriptEnd === -1) return [];

  const rawJson = html.slice(jsonStart, scriptEnd).trim();
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }

  const renderers: any[] = [];
  collectVideoRenderers(parsed, renderers, 12);

  const candidates: YouTubeCandidate[] = [];
  const seen = new Set<string>();

  for (const vr of renderers) {
    const videoId = String(vr.videoId || '').trim();
    if (!videoId || !/^[A-Za-z0-9_-]{6,20}$/.test(videoId) || seen.has(videoId)) continue;
    seen.add(videoId);

    const title = readTextRuns(vr.title);
    const channel = readTextRuns(vr.ownerText) || readTextRuns(vr.longBylineText);
    const duration = readTextRuns(vr.lengthText) || 'Ao vivo / n/d';
    const views = readTextRuns(vr.shortViewCountText) || readTextRuns(vr.viewCountText);
    const thumbs = vr.thumbnail?.thumbnails;
    const thumbnailUrl = Array.isArray(thumbs) && thumbs.length > 0 ? thumbs[thumbs.length - 1]?.url : undefined;

    if (!title) continue;

    const { score, reason } = scoreYouTubeCandidate(query, title, channel, artist, version);
    candidates.push({
      videoId,
      title,
      channel,
      duration,
      views,
      url: `https://www.youtube.com/watch?v=${videoId}`,
      thumbnailUrl: typeof thumbnailUrl === 'string' && thumbnailUrl.startsWith('https://') ? thumbnailUrl : undefined,
      matchScore: score,
      matchReason: reason,
    });
  }

  candidates.sort((a, b) => b.matchScore - a.matchScore);
  return candidates.slice(0, 6);
}

export async function searchYouTube(params: {
  query: string;
  artist?: string;
  version?: string;
}): Promise<YouTubeSearchResult> {
  const fullQuery = [params.query, params.artist, params.version]
    .map((s) => String(s || '').trim())
    .filter(Boolean)
    .join(' ')
    .trim();

  const searchUrl = `https://www.youtube.com/results?search_query=${encodeURIComponent(fullQuery)}`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(searchUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!response.ok) {
      return {
        query: fullQuery,
        bestMatch: null,
        candidates: [],
        searchUrl,
        source: 'fallback_link',
        note: `Não foi possível consultar os resultados diretamente (HTTP ${response.status}). Link de busca pronto para abrir no YouTube.`,
      };
    }

    const html = await response.text();
    const candidates = extractYouTubeVideosFromHtml(html, params.query, params.artist, params.version);

    if (candidates.length === 0) {
      return {
        query: fullQuery,
        bestMatch: null,
        candidates: [],
        searchUrl,
        source: 'fallback_link',
        note: 'Nenhum vídeo estruturado retornado pelo YouTube neste ambiente. Abra o link de busca direta abaixo.',
      };
    }

    return {
      query: fullQuery,
      bestMatch: candidates[0],
      candidates,
      searchUrl,
      source: 'youtube_direct',
    };
  } catch (err: any) {
    return {
      query: fullQuery,
      bestMatch: null,
      candidates: [],
      searchUrl,
      source: 'fallback_link',
      note: `Consulta direta ao YouTube indisponível (${err?.name === 'AbortError' ? 'tempo esgotado' : 'rede restrita'}). Use o link de busca direta.`,
    };
  }
}
