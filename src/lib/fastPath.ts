/**
 * Fast-path intent router for TROPA AI 5.0 Desktop Companion.
 * Handles simple questions and immediate OS controls locally with zero API latency
 * so the user gets instant replies while reserving LLM calls for complex tasks.
 */

export type FastPathResult =
  | { matched: false }
  | {
      matched: true;
      kind: 'instant_reply';
      reply: string;
      action?: 'toggle_vision_on' | 'toggle_vision_off' | 'mute_sounds' | 'unmute_sounds' | 'stop_all' | 'take_screenshot';
    }
  | {
      matched: true;
      kind: 'quick_desktop_action';
      desktopAction: 'launch_app' | 'media_control' | 'open_browser_url' | 'system_power';
      target: string;
      reply: string;
      needsPowerCheck?: 'restart' | 'shutdown';
    };

function normalizeText(input: string): string {
  return String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/[!?.,]+$/g, '');
}

const APP_ALIASES: Array<{ match: RegExp; app: string; label: string }> = [
  { match: /\b(bloco de notas|notepad|nota pad)\b/, app: 'notepad', label: 'Bloco de Notas' },
  { match: /\b(calculadora|calc)\b/, app: 'calc', label: 'Calculadora' },
  { match: /\b(vs code|vscode|visual studio code)\b/, app: 'code', label: 'VS Code' },
  { match: /\b(brackets)\b/, app: 'brackets', label: 'Brackets' },
  { match: /\b(roblox studio)\b/, app: 'roblox studio', label: 'Roblox Studio' },
  { match: /\b(roblox)\b/, app: 'roblox', label: 'Roblox' },
  { match: /\b(spotify|espotifai)\b/, app: 'spotify', label: 'Spotify' },
  { match: /\b(chrome|google chrome|cromi)\b/, app: 'chrome', label: 'Google Chrome' },
  { match: /\b(edge|microsoft edge)\b/, app: 'msedge', label: 'Microsoft Edge' },
  { match: /\b(whatsapp|zap|wpp)\b/, app: 'whatsapp', label: 'WhatsApp' },
  { match: /\b(explorador de arquivos|explorer|meus arquivos)\b/, app: 'explorer', label: 'Explorador de Arquivos' },
];

export function matchFastPathIntent(rawInput: string, wakePhrase = 'tropa'): FastPathResult {
  const original = String(rawInput || '').trim();
  if (!original) return { matched: false };

  let text = normalizeText(original);
  const normWake = normalizeText(wakePhrase || 'tropa');
  if (normWake && text.startsWith(normWake)) {
    text = text.slice(normWake.length).replace(/^[,:\s-]+/, '').trim();
  }

  // Pure wake call
  if (!text || text === 'oi' || text === 'ola' || text === 'ei') {
    return {
      matched: true,
      kind: 'instant_reply',
      reply: 'O que posso fazer por você?',
    };
  }

  // Instant stop / cancel
  if (/^(para|pare|stop|cancelar?|interrompe|silencio|cala a boca|fica quieto)$/.test(text)) {
    return {
      matched: true,
      kind: 'instant_reply',
      reply: 'Tudo interrompido.',
      action: 'stop_all',
    };
  }

  // Time & Date (zero API call!)
  if (/\b(que horas sao|me diz as horas|hora atual|horas agora|que hora e)\b/.test(text)) {
    const now = new Date();
    const hhmm = now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return {
      matched: true,
      kind: 'instant_reply',
      reply: `Agora são ${hhmm}.`,
    };
  }
  if (/\b(que dia e hoje|data de hoje|qual a data|dia da semana)\b/.test(text)) {
    const now = new Date();
    const full = now.toLocaleDateString('pt-BR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    return {
      matched: true,
      kind: 'instant_reply',
      reply: `Hoje é ${full}.`,
    };
  }

  // Instant Companion controls
  if (/^(liga|ativa|abre)\s+(os\s+)?(olhos|visao)$/.test(text)) {
    return {
      matched: true,
      kind: 'instant_reply',
      reply: 'Visão ativada. Você verá o indicador verde enquanto a captura estiver ligada.',
      action: 'toggle_vision_on',
    };
  }
  if (/^(desliga|pausa|fecha)\s+(os\s+)?(olhos|visao)$/.test(text)) {
    return {
      matched: true,
      kind: 'instant_reply',
      reply: 'Visão pausada.',
      action: 'toggle_vision_off',
    };
  }
  if (/\b(tira(r)?\s+(um\s+)?(print|screenshot|captura)|captura(r)?\s+a\s+tela)\b/.test(text) && text.length < 40) {
    return {
      matched: true,
      kind: 'instant_reply',
      reply: 'Capturando a tela agora.',
      action: 'take_screenshot',
    };
  }
  if (/^(muta|desativa|desliga)\s+(os\s+)?sons?$/.test(text)) {
    return { matched: true, kind: 'instant_reply', reply: 'Sons da barra desativados.', action: 'mute_sounds' };
  }
  if (/^(ativa|liga)\s+(os\s+)?sons?$/.test(text)) {
    return { matched: true, kind: 'instant_reply', reply: 'Sons da barra ativados.', action: 'unmute_sounds' };
  }

  // Ambiguous music requests specifying YouTube or Spotify WITHOUT a track title
  if (/^(toca|toque|coloca|coloque|abre.*toca).*?\b(uma\s+)?musica\b.*\byoutube\b/.test(text) && text.split(/\s+/).length <= 8) {
    return {
      matched: true,
      kind: 'instant_reply',
      reply: 'Claro! Qual música você quer que eu abra no YouTube?',
    };
  }
  if (/^(toca|toque|coloca|coloque|abre.*toca).*?\b(uma\s+)?musica\b.*\bspotify\b/.test(text) && text.split(/\s+/).length <= 8) {
    return {
      matched: true,
      kind: 'instant_reply',
      reply: 'Claro! Qual música, artista ou playlist você quer ouvir no Spotify?',
    };
  }

  // Quick media controls
  if (/^(pausa|pause|pausar)(\s+a\s+musica|\s+o\s+video|\s+o\s+youtube|\s+o\s+spotify)?$/.test(text)) {
    return { matched: true, kind: 'quick_desktop_action', desktopAction: 'media_control', target: 'play_pause', reply: 'Alternando pausa da mídia.' };
  }
  if (/^(continua|continuar|toca|retoma|resume)(\s+a\s+musica|\s+o\s+video|\s+minha\s+musica|\s+o\s+spotify)?$/.test(text)) {
    return { matched: true, kind: 'quick_desktop_action', desktopAction: 'media_control', target: 'play_pause', reply: 'Continuando reprodução.' };
  }
  if (/\b(aumenta|subir|sobe)\s+(o\s+)?volume\b/.test(text) && text.length < 48) {
    return { matched: true, kind: 'quick_desktop_action', desktopAction: 'media_control', target: 'volume_up', reply: 'Aumentando o volume.' };
  }
  if (/\b(diminui|abaixa|baixa)\s+(o\s+)?volume\b/.test(text) && text.length < 48) {
    return { matched: true, kind: 'quick_desktop_action', desktopAction: 'media_control', target: 'volume_down', reply: 'Diminuindo o volume.' };
  }
  if (/^(muta|mutar|silenciar)\s+(o\s+)?volume$/.test(text)) {
    return { matched: true, kind: 'quick_desktop_action', desktopAction: 'media_control', target: 'mute', reply: 'Alternando mudo.' };
  }

  // Quick single-step open app (only when it's NOT a complex multi-step prompt with "e cria", "e faz", etc.)
  const isSingleOpen = /^(abre|abrir|inicia|iniciar|executa|executar)\s+(o\s+|a\s+)?/.test(text) && !/\b(e\s+cria|e\s+faz|e\s+programa|e\s+escreve|e\s+manda|e\s+envia|e\s+analisa|e\s+pesquisa|e\s+monta|e\s+continua|e\s+entra|e\s+toca)\b/.test(text);
  if (isSingleOpen) {
    if (/\byoutube\b/.test(text)) {
      return {
        matched: true,
        kind: 'quick_desktop_action',
        desktopAction: 'open_browser_url',
        target: 'https://www.youtube.com',
        reply: 'Abrindo o YouTube no seu navegador.',
      };
    }
    for (const item of APP_ALIASES) {
      if (item.match.test(text)) {
        return {
          matched: true,
          kind: 'quick_desktop_action',
          desktopAction: 'launch_app',
          target: item.app,
          reply: `Tentando abrir ${item.label}.`,
        };
      }
    }
  }

  // Power commands (handled with explicit countdown & persistent revocable preferences!)
  if (/^(reinicia|reiniciar)\s+(o\s+)?(pc|computador|windows)$/.test(text)) {
    return {
      matched: true,
      kind: 'quick_desktop_action',
      desktopAction: 'system_power',
      target: 'restart',
      needsPowerCheck: 'restart',
      reply: 'Preparando reinicialização do Windows.',
    };
  }
  if (/^(desliga|desligar)\s+(o\s+)?(pc|computador|windows)$/.test(text)) {
    return {
      matched: true,
      kind: 'quick_desktop_action',
      desktopAction: 'system_power',
      target: 'shutdown',
      needsPowerCheck: 'shutdown',
      reply: 'Preparando desligamento do Windows.',
    };
  }

  return { matched: false };
}
