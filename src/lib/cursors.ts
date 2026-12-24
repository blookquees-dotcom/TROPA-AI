import type { BackgroundEffectId, CursorPresetId } from '../types';

export interface CursorPresetDefinition {
  id: Exclude<CursorPresetId, 'system' | 'custom'>;
  name: string;
  shortDesc: string;
  hotspotX: number; // percentage 0..100
  hotspotY: number; // percentage 0..100
  animation: 'none' | 'pulse' | 'glow' | 'flicker' | 'spin' | 'spark' | 'float';
  accentColor: string;
  svg: string; // clean 32x32 SVG markup (safe static literal, never untrusted)
}

export const CURSOR_PRESETS: CursorPresetDefinition[] = [
  {
    id: 'classic_modern',
    name: 'Flecha Clássica Moderna',
    shortDesc: 'Precisão limpa com borda grafite e ponta nítida.',
    hotspotX: 12,
    hotspotY: 8,
    animation: 'none',
    accentColor: '#e4e4e7',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M5 3L24 15.5L15 17.5L19.5 27L15.8 28.7L11.3 19.2L5 25V3Z" fill="#0d0d0f" stroke="#f4f4f5" stroke-width="1.8" stroke-linejoin="round"/></svg>`,
  },
  {
    id: 'neon_red',
    name: 'Flecha Neon Vermelha',
    shortDesc: 'Assinatura TROPA AI com contorno laser vermelho.',
    hotspotX: 12,
    hotspotY: 8,
    animation: 'glow',
    accentColor: '#ef4444',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><filter id="nr" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="1.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs><path filter="url(#nr)" d="M5 3L24 15.5L15 17.5L19.5 27L15.8 28.7L11.3 19.2L5 25V3Z" fill="#180507" stroke="#ff2a2a" stroke-width="2" stroke-linejoin="round"/><path d="M7.5 6.8L18.2 14L12.6 15.4L7.5 20.1V6.8Z" fill="#ef4444" fill-opacity="0.35"/></svg>`,
  },
  {
    id: 'futuristic_blue',
    name: 'Flecha Azul Futurista',
    shortDesc: 'Geometria angular cibernética em azul ciano.',
    hotspotX: 12,
    hotspotY: 8,
    animation: 'glow',
    accentColor: '#38bdf8',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M5 3L25 14L15.5 16.5L21 26.5L17.5 28L12.2 18.2L5 23.5V3Z" fill="#041524" stroke="#38bdf8" stroke-width="1.9" stroke-linejoin="round"/><path d="M8 7L18 12.6L11.5 14.3L8 7Z" fill="#7dd3fc"/></svg>`,
  },
  {
    id: 'sword',
    name: 'Espada',
    shortDesc: 'Lâmina medieval apontada para o clique.',
    hotspotX: 10,
    hotspotY: 10,
    animation: 'float',
    accentColor: '#d4d4d8',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M4 4L9.5 6L21 17.5L17.5 21L6 9.5L4 4Z" fill="#e4e4e7" stroke="#52525b" stroke-width="1.2" stroke-linejoin="round"/><path d="M5 5L19 19" stroke="#ffffff" stroke-width="1.1"/><path d="M14 23L23 14L25 16L16 25L14 23Z" fill="#ef4444" stroke="#7f1d1d" stroke-width="1"/><path d="M20.5 20.5L26 26" stroke="#a1a1aa" stroke-width="3.2" stroke-linecap="round"/><circle cx="27" cy="27" r="2.2" fill="#ef4444"/></svg>`,
  },
  {
    id: 'katana',
    name: 'Katana',
    shortDesc: 'Fio curvo japonês com guarda escura e punho vermelho.',
    hotspotX: 8,
    hotspotY: 8,
    animation: 'glow',
    accentColor: '#f87171',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M3 3C9 6 16 12 22 19L19.5 21.5C13 15 6.8 9.2 3 3Z" fill="#f4f4f5" stroke="#dc2626" stroke-width="1.1" stroke-linejoin="round"/><rect x="17.8" y="19" width="7" height="2.4" rx="1" transform="rotate(-45 21 20)" fill="#18181b" stroke="#ef4444" stroke-width="1"/><path d="M21.5 21.5L27.8 27.8" stroke="#991b1b" stroke-width="3.4" stroke-linecap="round"/><path d="M22.5 22.5L26.8 26.8" stroke="#18181b" stroke-width="1.4" stroke-dasharray="1.8 1.8"/></svg>`,
  },
  {
    id: 'energy_ball',
    name: 'Bola de Energia',
    shortDesc: 'Núcleo plasmático pulsante com anéis orbitais.',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'spin',
    accentColor: '#fb7185',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><radialGradient id="eb"><stop offset="0%" stop-color="#ffffff"/><stop offset="40%" stop-color="#ff3b3b"/><stop offset="100%" stop-color="#ef4444" stop-opacity="0"/></radialGradient></defs><circle cx="16" cy="16" r="12" fill="url(#eb)"/><ellipse cx="16" cy="16" rx="11" ry="4.5" transform="rotate(-35 16 16)" fill="none" stroke="#fca5a5" stroke-width="1.2"/><ellipse cx="16" cy="16" rx="11" ry="4.5" transform="rotate(35 16 16)" fill="none" stroke="#ef4444" stroke-width="1.2"/><circle cx="16" cy="16" r="3.6" fill="#fff"/></svg>`,
  },
  {
    id: 'red_orb',
    name: 'Pequena Esfera Vermelha',
    shortDesc: 'Mini orbe oficial da TROPA com brilho suave.',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'pulse',
    accentColor: '#dc2626',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><defs><radialGradient id="ro" cx="38%" cy="35%" r="65%"><stop offset="0%" stop-color="#fecaca"/><stop offset="35%" stop-color="#ef4444"/><stop offset="85%" stop-color="#7f1d1d"/><stop offset="100%" stop-color="#180202"/></radialGradient></defs><circle cx="16" cy="16" r="9.5" fill="url(#ro)" stroke="#ff3b3b" stroke-width="1.1"/><circle cx="13" cy="12.5" r="2.2" fill="#fff" fill-opacity="0.7"/></svg>`,
  },
  {
    id: 'custom_emoji',
    name: 'Emoji Personalizado',
    shortDesc: 'Use qualquer emoji (🔥, ⚡, 🎯, 💀, 🤖...).',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'float',
    accentColor: '#f59e0b',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><text x="16" y="23" text-anchor="middle" font-size="22">🔥</text></svg>`,
  },
  {
    id: 'futuristic_hand',
    name: 'Mão Futurista',
    shortDesc: 'Manopla cibernética com linhas de circuito.',
    hotspotX: 34,
    hotspotY: 12,
    animation: 'none',
    accentColor: '#ef4444',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M11 4C12.7 4 13.5 5 13.5 6.8V14L15 13.2C16.5 12.6 17.8 13.5 17.8 14.8L19.4 14.4C20.8 14 22 14.9 22 16.3L23.5 16.1C24.9 16 26 17.1 26 18.6V22.5C26 26.2 22.8 29 18.5 29H14.5C11.2 29 8.7 26.8 7.5 23.7L4.7 16.6C4.2 15.2 5 13.8 6.4 13.6C7.6 13.4 8.7 14.1 9.2 15.3L10 17.2V6.8C10 5 10.3 4 11 4Z" fill="#0e0e11" stroke="#ef4444" stroke-width="1.6" stroke-linejoin="round"/><line x1="12" y1="21" x2="21" y2="21" stroke="#f87171" stroke-width="1.2" stroke-linecap="round"/><circle cx="16.5" cy="24.5" r="1.4" fill="#ef4444"/></svg>`,
  },
  {
    id: 'gaming',
    name: 'Cursor Estilo Gaming',
    shortDesc: 'Mira tática afiada com retículo vermelho.',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'pulse',
    accentColor: '#ff2a2a',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="9" fill="none" stroke="#ef4444" stroke-width="1.7"/><path d="M16 3V10M16 22V29M3 16H10M22 16H29" stroke="#f4f4f5" stroke-width="1.8" stroke-linecap="round"/><path d="M9 9L12 12M23 9L20 12M9 23L12 20M23 23L20 20" stroke="#ef4444" stroke-width="1.4" stroke-linecap="round"/><circle cx="16" cy="16" r="2" fill="#ff2a2a"/></svg>`,
  },
  {
    id: 'pixel',
    name: 'Cursor Pixelado',
    shortDesc: 'Retrô 8-bit em blocos nítidos preto e vermelho.',
    hotspotX: 10,
    hotspotY: 10,
    animation: 'none',
    accentColor: '#ef4444',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges"><path d="M4 4h4v20H4zm4 4h4v12H8zm4 4h4v8h-4zm4 4h4v4h-4zm4 4h4v4h-4z" fill="#ef4444"/><path d="M6 6h2v16H6zm2 4h2v10H8zm2 4h2v6h-2zm2 4h2v4h-2zm4 4h2v6h-2z" fill="#18181b"/><rect x="4" y="4" width="2" height="2" fill="#fff"/></svg>`,
  },
  {
    id: 'fire',
    name: 'Cursor de Fogo',
    shortDesc: 'Chama viva incandescente com ponta superior.',
    hotspotX: 50,
    hotspotY: 14,
    animation: 'flicker',
    accentColor: '#f97316',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M16 3C16 3 25 10.5 25 19C25 24.5 21 29 16 29C11 29 7 24.5 7 19C7 14 10 10.5 11.5 9C11.2 12 13 13 13 13C12 9 16 3 16 3Z" fill="#ea580c" stroke="#fef08a" stroke-width="1.2"/><path d="M16 11C16 11 21 15.5 21 20C21 23 18.8 25.5 16 25.5C13.2 25.5 11 23 11 20C11 17 13 15 16 11Z" fill="#facc15"/><circle cx="16" cy="21" r="2.6" fill="#fff7ed"/></svg>`,
  },
  {
    id: 'electric',
    name: 'Cursor Elétrico',
    shortDesc: 'Raio de alta voltagem com faísca pulsante.',
    hotspotX: 56,
    hotspotY: 8,
    animation: 'spark',
    accentColor: '#38bdf8',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M19 3L7 17H15L12 29L25 14H17L19 3Z" fill="#38bdf8" stroke="#e0f2fe" stroke-width="1.5" stroke-linejoin="round"/><path d="M18 7L11 16H16.5L14.5 24L21.8 15H16.3L18 7Z" fill="#0ea5e9"/></svg>`,
  },
  {
    id: 'space',
    name: 'Cursor Espacial',
    shortDesc: 'Nave triangular orbital com propulsor vermelho.',
    hotspotX: 16,
    hotspotY: 8,
    animation: 'float',
    accentColor: '#c084fc',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M5 3L26 16L16 18L11 27L5 3Z" fill="#1e1b4b" stroke="#c084fc" stroke-width="1.8" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.4" fill="#e9d5ff"/><path d="M19 20L25 26" stroke="#ef4444" stroke-width="2" stroke-linecap="round"/><circle cx="26" cy="27" r="1.4" fill="#fca5a5"/></svg>`,
  },
  {
    id: 'minimal_white',
    name: 'Cursor Minimalista Branco',
    shortDesc: 'Design ultrafino em branco puro para máximo contraste.',
    hotspotX: 12,
    hotspotY: 8,
    animation: 'none',
    accentColor: '#ffffff',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M5 3L23 15.2L14.5 17L18.5 25.8L15.6 27.1L11.6 18.3L5 23.6V3Z" fill="#ffffff" stroke="#09090b" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  },
  // ---- TROPA AI 5.0: 21 new distinct cursor styles ----
  {
    id: 'neon_green',
    name: 'Neon Esmeralda',
    shortDesc: 'Seta cyberpunk com brilho verde matrix.',
    hotspotX: 12,
    hotspotY: 8,
    animation: 'glow',
    accentColor: '#22c55e',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M5 3L24 15L15 17.2L19.5 26.8L16 28.4L11.4 18.8L5 24.5V3Z" fill="#052e16" stroke="#22c55e" stroke-width="2" stroke-linejoin="round"/><path d="M8 7L17.5 13.5L11.5 15L8 7Z" fill="#86efac"/></svg>`,
  },
  {
    id: 'neon_purple',
    name: 'Neon Ultravioleta',
    shortDesc: 'Brilho roxo elétrico em silhueta afiada.',
    hotspotX: 12,
    hotspotY: 8,
    animation: 'glow',
    accentColor: '#a855f7',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M5 3L24 15L15 17.2L19.5 26.8L16 28.4L11.4 18.8L5 24.5V3Z" fill="#1e0b36" stroke="#c084fc" stroke-width="2" stroke-linejoin="round"/><path d="M8 7L17.5 13.5L11.5 15L8 7Z" fill="#e9d5ff"/></svg>`,
  },
  {
    id: 'neon_gold',
    name: 'Neon Dourado',
    shortDesc: 'Contorno ouro premium com reflexo luminoso.',
    hotspotX: 12,
    hotspotY: 8,
    animation: 'pulse',
    accentColor: '#f59e0b',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M5 3L24 15L15 17.2L19.5 26.8L16 28.4L11.4 18.8L5 24.5V3Z" fill="#1c1202" stroke="#facc15" stroke-width="2" stroke-linejoin="round"/><path d="M8 7L17.5 13.5L11.5 15L8 7Z" fill="#fef08a"/></svg>`,
  },
  {
    id: 'cyber_arrow',
    name: 'Flecha Cyber Mecânica',
    shortDesc: 'Ponteiro industrial com detalhe de circuito vermelho.',
    hotspotX: 10,
    hotspotY: 8,
    animation: 'none',
    accentColor: '#ef4444',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M4 3L25 14L17 17L21 27L16.5 29L12.5 19L4 23V3Z" fill="#18181b" stroke="#71717a" stroke-width="1.6" stroke-linejoin="round"/><path d="M7 7L19 13.2L13 15.6L7 7Z" fill="#ef4444"/><circle cx="14" cy="18" r="1.4" fill="#fca5a5"/></svg>`,
  },
  {
    id: 'laser_crimson',
    name: 'Laser Carmesim',
    shortDesc: 'Fio de luz vermelha fina e precisa.',
    hotspotX: 10,
    hotspotY: 8,
    animation: 'spark',
    accentColor: '#ff2a2a',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M4 3L23 15L14 16.5L18 27L15 28L11 17.5L4 22V3Z" fill="#09090b" stroke="#ff2a2a" stroke-width="2.1" stroke-linejoin="round"/><line x1="5.5" y1="5.5" x2="18.5" y2="14" stroke="#ffffff" stroke-width="1.1"/></svg>`,
  },
  {
    id: 'holo_triangle',
    name: 'Triângulo Holográfico',
    shortDesc: 'Delta translúcido estilo HUD espacial.',
    hotspotX: 12,
    hotspotY: 10,
    animation: 'float',
    accentColor: '#06b6d4',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><polygon points="4,4 27,13 14,17 10,27" fill="rgba(6,182,212,0.28)" stroke="#22d3ee" stroke-width="1.8" stroke-linejoin="round"/><polygon points="8,8 19,12.8 12.6,14.8" fill="#cffafe"/></svg>`,
  },
  {
    id: 'plasma_sword',
    name: 'Espada de Plasma',
    shortDesc: 'Lâmina energética ciano com núcleo branco.',
    hotspotX: 10,
    hotspotY: 10,
    animation: 'spark',
    accentColor: '#38bdf8',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M4 4L9 5.5L22 18.5L18.5 22L5.5 9L4 4Z" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.4" stroke-linejoin="round"/><path d="M16 24L24 16L26 18L18 26Z" fill="#27272a" stroke="#38bdf8" stroke-width="1"/><path d="M21 21L27 27" stroke="#a1a1aa" stroke-width="3" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'lightsaber_red',
    name: 'Sabre Vermelho',
    shortDesc: 'Feixe carmesim brilhante com cabo metálico.',
    hotspotX: 8,
    hotspotY: 8,
    animation: 'glow',
    accentColor: '#ef4444',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><line x1="4" y1="4" x2="21" y2="21" stroke="#ef4444" stroke-width="6" stroke-linecap="round" stroke-opacity="0.45"/><line x1="4" y1="4" x2="21" y2="21" stroke="#ff2a2a" stroke-width="3.2" stroke-linecap="round"/><line x1="4" y1="4" x2="21" y2="21" stroke="#fff5f5" stroke-width="1.2" stroke-linecap="round"/><path d="M20.5 20.5L27.5 27.5" stroke="#3f3f46" stroke-width="4.2" stroke-linecap="round"/><circle cx="23" cy="23" r="1.2" fill="#ef4444"/></svg>`,
  },
  {
    id: 'scythe_shadow',
    name: 'Foice Sombria',
    shortDesc: 'Lâmina curva escura com fio vermelho.',
    hotspotX: 10,
    hotspotY: 12,
    animation: 'float',
    accentColor: '#dc2626',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M4 10C10 3 22 4 27 11C21 9 14 10 9 15L4 10Z" fill="#18181b" stroke="#ef4444" stroke-width="1.5" stroke-linejoin="round"/><line x1="7" y1="12" x2="26" y2="29" stroke="#52525b" stroke-width="2.6" stroke-linecap="round"/><circle cx="9" cy="14" r="2" fill="#dc2626"/></svg>`,
  },
  {
    id: 'trident_cyber',
    name: 'Tridente Cyber',
    shortDesc: 'Ponta tripla futurista de alta precisão.',
    hotspotX: 16,
    hotspotY: 8,
    animation: 'pulse',
    accentColor: '#f43f5e',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M16 3V29" stroke="#f43f5e" stroke-width="2.2" stroke-linecap="round"/><path d="M9 7V13C9 16 12 17 16 17C20 17 23 16 23 13V7" fill="none" stroke="#fda4af" stroke-width="2" stroke-linecap="round"/><polygon points="16,2 19,8 13,8" fill="#ffffff"/><circle cx="9" cy="6.5" r="1.6" fill="#f43f5e"/><circle cx="23" cy="6.5" r="1.6" fill="#f43f5e"/></svg>`,
  },
  {
    id: 'plasma_orb',
    name: 'Orbe de Plasma Azul',
    shortDesc: 'Esfera de energia ionizada giratória.',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'spin',
    accentColor: '#3b82f6',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="10" fill="rgba(59,130,246,0.28)" stroke="#60a5fa" stroke-width="1.6"/><ellipse cx="16" cy="16" rx="11" ry="4" fill="none" stroke="#93c5fd" stroke-width="1.2" transform="rotate(40 16 16)"/><ellipse cx="16" cy="16" rx="11" ry="4" fill="none" stroke="#3b82f6" stroke-width="1.2" transform="rotate(-40 16 16)"/><circle cx="16" cy="16" r="3.4" fill="#eff6ff"/></svg>`,
  },
  {
    id: 'void_sphere',
    name: 'Esfera do Vazio',
    shortDesc: 'Núcleo negro com horizonte de eventos violeta.',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'pulse',
    accentColor: '#8b5cf6',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="11" fill="none" stroke="#8b5cf6" stroke-width="2" stroke-opacity="0.65"/><circle cx="16" cy="16" r="7.5" fill="#05030a" stroke="#e9d5ff" stroke-width="1.2"/><circle cx="13" cy="12" r="1.4" fill="#c4b5fd"/></svg>`,
  },
  {
    id: 'solar_flare',
    name: 'Explosão Solar',
    shortDesc: 'Estrela incandescente pulsante em âmbar e branco.',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'spin',
    accentColor: '#f59e0b',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M16 2L19 12L29 16L19 20L16 30L13 20L3 16L13 12Z" fill="#f59e0b" stroke="#fef08a" stroke-width="1.2"/><circle cx="16" cy="16" r="4.2" fill="#fffbeb"/></svg>`,
  },
  {
    id: 'phoenix_flame',
    name: 'Chama Fênix',
    shortDesc: 'Fogo carmesim vivo com ponta dourada.',
    hotspotX: 50,
    hotspotY: 12,
    animation: 'flicker',
    accentColor: '#ef4444',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M16 2C20 8 27 12 25 21C23 26 19.5 29 16 29C12.5 29 9 26 7 21C5 12 12 8 16 2Z" fill="#dc2626" stroke="#fb923c" stroke-width="1.3"/><path d="M16 10C18.5 14 21 17 20 22C19.2 25 17.5 26 16 26C14.5 26 12.8 25 12 22C11 17 13.5 14 16 10Z" fill="#fde047"/></svg>`,
  },
  {
    id: 'storm_bolt',
    name: 'Raio de Tempestade',
    shortDesc: 'Descarga elétrica roxa e branca animada.',
    hotspotX: 55,
    hotspotY: 8,
    animation: 'spark',
    accentColor: '#a855f7',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M19 3L7 17H15L12 29L25 14H17L19 3Z" fill="#9333ea" stroke="#f3e8ff" stroke-width="1.6" stroke-linejoin="round"/></svg>`,
  },
  {
    id: 'pixel_sword',
    name: 'Espada Pixel 8-Bit',
    shortDesc: 'Lâmina retrô estilo RPG clássico.',
    hotspotX: 10,
    hotspotY: 10,
    animation: 'none',
    accentColor: '#22d3ee',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" shape-rendering="crispEdges"><path d="M3 3h6v3H9v3h3v3h3v3h3v3h-3v3h-3v-3H9v-3H6v-3H3z" fill="#22d3ee"/><path d="M5 5h4v2h2v2h2v2h2v2h2v2h-2v-2h-2v-2h-2V9H9V7H7V5z" fill="#ecfeff"/><path d="M15 21h6v-6h3v6h3v3h-3v3h-3v-3h-6z" fill="#ef4444"/><rect x="24" y="24" width="5" height="5" fill="#18181b"/></svg>`,
  },
  {
    id: 'pixel_heart',
    name: 'Coração Pixelado',
    shortDesc: 'Ícone gamer 8-bit com batida suave.',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'pulse',
    accentColor: '#ef4444',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32" shape-rendering="crispEdges"><path d="M6 8h6v3h8V8h6v9h-3v3h-3v3h-3v3h-2v-3H9v-3H6v-3H3V11h3z" fill="#dc2626"/><rect x="9" y="11" width="3" height="3" fill="#fecaca"/><rect x="6" y="8" width="6" height="3" fill="#ef4444"/></svg>`,
  },
  {
    id: 'radar_crosshair',
    name: 'Mira Radar Tático',
    shortDesc: 'Retículo gamer de alta visibilidade com anel rotativo.',
    hotspotX: 50,
    hotspotY: 50,
    animation: 'spin',
    accentColor: '#ef4444',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><circle cx="16" cy="16" r="11" fill="none" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="6 4"/><circle cx="16" cy="16" r="5" fill="none" stroke="#ffffff" stroke-width="1.2"/><line x1="16" y1="2" x2="16" y2="9" stroke="#ef4444" stroke-width="1.6"/><line x1="16" y1="23" x2="16" y2="30" stroke="#ef4444" stroke-width="1.6"/><line x1="2" y1="16" x2="9" y2="16" stroke="#ef4444" stroke-width="1.6"/><line x1="23" y1="16" x2="30" y2="16" stroke="#ef4444" stroke-width="1.6"/><circle cx="16" cy="16" r="1.6" fill="#ff2a2a"/></svg>`,
  },
  {
    id: 'diamond_sharp',
    name: 'Diamante Minimalista',
    shortDesc: 'Geometria limpa em cristal branco e carmesim.',
    hotspotX: 50,
    hotspotY: 16,
    animation: 'float',
    accentColor: '#e4e4e7',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><polygon points="16,3 27,16 16,29 5,16" fill="#09090b" stroke="#f4f4f5" stroke-width="1.8" stroke-linejoin="round"/><polygon points="16,8 22,16 16,24 10,16" fill="#ef4444" fill-opacity="0.7"/></svg>`,
  },
  {
    id: 'rocket_cursor',
    name: 'Foguete Espacial',
    shortDesc: 'Mini foguete orbital pronto para decolar.',
    hotspotX: 18,
    hotspotY: 12,
    animation: 'float',
    accentColor: '#f97316',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M5 4C11 5 18 9 22 16L16 22C9 18 5 11 5 4Z" fill="#f4f4f5" stroke="#18181b" stroke-width="1.3"/><circle cx="13" cy="12" r="2.2" fill="#38bdf8"/><path d="M22 16L25 23L18 20Z" fill="#ef4444"/><path d="M20 20L27 27" stroke="#f97316" stroke-width="3" stroke-linecap="round"/></svg>`,
  },
  {
    id: 'phantom_claw',
    name: 'Garra Phantom',
    shortDesc: 'Três lâminas paralelas vermelhas com brilho.',
    hotspotX: 16,
    hotspotY: 10,
    animation: 'glow',
    accentColor: '#dc2626',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path d="M6 4C11 9 14 17 15 28" fill="none" stroke="#ef4444" stroke-width="2.6" stroke-linecap="round"/><path d="M13 3C18 9 21 17 21 27" fill="none" stroke="#ff2a2a" stroke-width="2.6" stroke-linecap="round"/><path d="M20 6C24 11 26 17 26 25" fill="none" stroke="#fca5a5" stroke-width="2" stroke-linecap="round"/></svg>`,
  },
];

export const BACKGROUND_EFFECT_PRESETS: Array<{
  id: BackgroundEffectId;
  name: string;
  description: string;
  previewClass: string;
}> = [
  {
    id: 'minimal_black',
    name: 'Preto Minimalista',
    description: 'Fundo puro de baixo consumo com vinheta escura discreta.',
    previewClass: 'bg-gradient-to-br from-[#0a0a0c] via-[#000000] to-[#120405]',
  },
  {
    id: 'red_particles',
    name: 'Partículas Vermelhas',
    description: 'Brasas carmesim flutuantes que reagem suavemente ao mouse.',
    previewClass: 'bg-[radial-gradient(circle_at_30%_30%,rgba(220,38,38,0.45),#000_65%)]',
  },
  {
    id: 'space',
    name: 'Espacial',
    description: 'Nebulosa profunda com campo estelar em paralaxe real.',
    previewClass: 'bg-[radial-gradient(ellipse_at_70%_20%,rgba(127,29,29,0.5),#05050a_55%,#000_100%)]',
  },
  {
    id: 'stars',
    name: 'Estrelas',
    description: 'Céu estrelado nítido com cintilação leve e baixa CPU.',
    previewClass: 'bg-[radial-gradient(circle_at_50%_50%,rgba(244,244,245,0.12),#030306_70%)]',
  },
  {
    id: 'energy_waves',
    name: 'Ondas de Energia',
    description: 'Linhas harmônicas vermelhas que acompanham a altura do cursor.',
    previewClass: 'bg-[linear-gradient(135deg,#050505_0%,#2b060a_50%,#050505_100%)]',
  },
  {
    id: 'futuristic_lines',
    name: 'Linhas Futuristas',
    description: 'Malha geométrica que curva delicadamente perto do ponteiro.',
    previewClass: 'bg-[linear-gradient(to_right,rgba(239,68,68,0.22)_1px,transparent_1px),linear-gradient(to_bottom,rgba(239,68,68,0.22)_1px,transparent_1px)] bg-[size:14px_14px] bg-[#050507]',
  },
  {
    id: 'smoke',
    name: 'Efeito de Fumaça',
    description: 'Bruma vermelha e grafite em deriva contínua suave.',
    previewClass: 'bg-[radial-gradient(circle_at_25%_75%,rgba(153,27,27,0.42),transparent_55%),radial-gradient(circle_at_80%_20%,rgba(63,63,70,0.4),#000_70%)]',
  },
  {
    id: 'luminous_particles',
    name: 'Partículas Luminosas',
    description: 'Pontos de luz difusa atraídos pela posição real do mouse.',
    previewClass: 'bg-[radial-gradient(circle_at_60%_45%,rgba(251,113,133,0.38),rgba(239,68,68,0.1)_40%,#020204_80%)]',
  },
  {
    id: 'custom_image',
    name: 'Fundo Personalizado',
    description: 'Envie uma imagem própria (PNG, JPG ou WEBP).',
    previewClass: 'bg-zinc-900 border-dashed',
  },
];

export function getCursorPreset(id: CursorPresetId): CursorPresetDefinition | undefined {
  return CURSOR_PRESETS.find((c) => c.id === id);
}

export function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function buildEmojiSvg(emoji: string): string {
  const safe = String(emoji || '🔥').slice(0, 4).replace(/[<>]/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><text x="16" y="23.5" text-anchor="middle" font-size="22">${safe}</text></svg>`;
}

export function ensureSvgDimensions(svg: string, size = 32): string {
  const clamped = Math.min(64, Math.max(20, Math.round(size || 32)));
  const openTagMatch = svg.match(/<svg\b[^>]*>/i);
  if (!openTagMatch) return svg;
  const openTag = openTagMatch[0];
  let updated = openTag;
  if (!/\swidth\s*=/.test(openTag)) {
    updated = updated.replace('<svg ', `<svg width="${clamped}" `);
  }
  if (!/\sheight\s*=/.test(openTag)) {
    updated = updated.replace('<svg ', `<svg height="${clamped}" `);
  }
  return updated === openTag ? svg : svg.replace(openTag, updated);
}

/**
 * Generates a real CSS cursor: url(...) value so buttons, tabs, scrollbars,
 * and OS widgets keep a working visible custom cursor even before pointermove
 * or when the overlay is hidden.
 */
export function buildNativeCssCursor(params: {
  presetId: CursorPresetId;
  emojiChar?: string;
  importedDataUrl?: string | null;
  importedFormat?: string;
  size?: number;
  hotspotX: number;
  hotspotY: number;
}): string {
  const size = Math.min(48, Math.max(20, Math.round(params.size || 32)));
  const hx = Math.min(size - 1, Math.max(0, Math.round((params.hotspotX / 100) * size)));
  const hy = Math.min(size - 1, Math.max(0, Math.round((params.hotspotY / 100) * size)));

  if (params.presetId === 'system') return 'auto';
  if (params.presetId === 'custom') {
    if (!params.importedDataUrl) return 'auto';
    // .ani files are Windows-only binary animations; fall back cleanly in CSS
    if (params.importedFormat === 'ani') return 'auto';
    return `url("${params.importedDataUrl}") ${hx} ${hy}, auto`;
  }
  if (params.presetId === 'custom_emoji') {
    const svg = ensureSvgDimensions(buildEmojiSvg(params.emojiChar || '🔥'), size);
    return `url("${svgToDataUrl(svg)}") ${hx} ${hy}, auto`;
  }
  const preset = getCursorPreset(params.presetId);
  if (!preset) return 'auto';
  const svg = ensureSvgDimensions(preset.svg, size);
  return `url("${svgToDataUrl(svg)}") ${hx} ${hy}, auto`;
}

export const CURSOR_DOWNLOAD_SITES: Array<{
  id: string;
  name: string;
  url: string;
  formats: string;
  description: string;
}> = [
  {
    id: 'rw_designer',
    name: 'RealWorld Graphics (Open Cursor Library)',
    url: 'https://www.rw-designer.com/cursor-library',
    formats: '.CUR · .ANI',
    description:
      'Maior biblioteca gratuita com mais de 200.000 cursores estáticos e animados para Windows, com download direto sem precisar instalar outros programas.',
  },
  {
    id: 'cursors_4u',
    name: 'Cursors-4U',
    url: 'https://www.cursors-4u.com/',
    formats: '.CUR · .ANI',
    description:
      'Coleção clássica de cursores animados, pixel art, neon e temas variados gratuitos.',
  },
  {
    id: 'custom_cursor',
    name: 'Custom Cursor',
    url: 'https://custom-cursor.com/',
    formats: 'Packs / .PNG',
    description:
      'Milhares de temas modernos de jogos, anime e minimalistas para inspiração ou download de imagens.',
  },
];

/**
 * Renders any cursor preset SVG or custom image into a crisp square PNG dataURL
 * so Electron can build a real Windows .CUR binary with proper hotspot coordinates.
 */
export async function renderCursorToPngDataUrl(params: {
  presetId: CursorPresetId;
  emojiChar?: string;
  importedDataUrl?: string | null;
  size?: number;
}): Promise<string> {
  const size = Math.min(128, Math.max(16, Math.round(params.size || 32)));
  let src = '';
  if (params.presetId === 'custom' && params.importedDataUrl) {
    src = params.importedDataUrl;
  } else if (params.presetId === 'custom_emoji') {
    src = svgToDataUrl(buildEmojiSvg(params.emojiChar || '🔥'));
  } else {
    const preset = getCursorPreset(params.presetId) || CURSOR_PRESETS[1];
    src = svgToDataUrl(preset.svg);
  }

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas 2D indisponível.'));
        return;
      }
      ctx.clearRect(0, 0, size, size);
      // Preserve aspect ratio without distortion
      const ratio = Math.min(size / (img.width || size), size / (img.height || size));
      const drawW = (img.width || size) * ratio;
      const drawH = (img.height || size) * ratio;
      const offsetX = (size - drawW) / 2;
      const offsetY = (size - drawH) / 2;
      ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Não foi possível converter o cursor para PNG.'));
    img.src = src;
  });
}

export const CURSOR_ANIMATION_KEYFRAMES = `
@keyframes tropaCursorPulse {
  0%, 100% { transform: scale(1); filter: drop-shadow(0 0 6px rgba(239,68,68,0.65)); }
  50% { transform: scale(1.1); filter: drop-shadow(0 0 12px rgba(239,68,68,0.95)); }
}
@keyframes tropaCursorGlow {
  0%, 100% { filter: drop-shadow(0 0 4px rgba(239,68,68,0.55)); }
  50% { filter: drop-shadow(0 0 11px rgba(239,68,68,0.95)); }
}
@keyframes tropaCursorFlicker {
  0%, 100% { transform: scale(1) rotate(-2deg); filter: drop-shadow(0 0 7px rgba(249,115,22,0.85)); }
  25% { transform: scale(1.06, 1.12) rotate(2deg); filter: drop-shadow(0 0 12px rgba(250,204,21,0.95)); }
  50% { transform: scale(0.98, 1.04) rotate(-1deg); }
  75% { transform: scale(1.04, 1.08) rotate(3deg); }
}
@keyframes tropaCursorSpin {
  0% { transform: rotate(0deg); }
  100% { transform: rotate(360deg); }
}
@keyframes tropaCursorSpark {
  0%, 100% { filter: drop-shadow(0 0 5px rgba(56,189,248,0.75)); transform: scale(1); }
  30% { filter: drop-shadow(0 0 14px rgba(224,242,254,1)); transform: scale(1.08); }
  60% { filter: drop-shadow(0 0 3px rgba(56,189,248,0.5)); transform: scale(0.97); }
}
@keyframes tropaCursorFloat {
  0%, 100% { transform: translateY(0px); }
  50% { transform: translateY(-2.5px); }
}
`;
