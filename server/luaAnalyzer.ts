import luaparse from 'luaparse';
import type { ModScriptLanguage } from './modStore.ts';

export type ModDiagnosticCategory =
  | 'syntax_error'
  | 'quality_warning'
  | 'unknown_api'
  | 'roblox_env_dep'
  | 'security_notice';

export interface ModDiagnostic {
  category: ModDiagnosticCategory;
  severity: 'error' | 'warning' | 'info';
  line: number;
  column: number;
  message: string;
  symbol?: string;
}

export interface ModAnalysisResult {
  detectedLanguage: ModScriptLanguage;
  languageReasons: string[];
  status: 'valid' | 'warnings' | 'errors' | 'inconclusive';
  parserUsed: string;
  parseSucceeded: boolean;
  summary: string;
  diagnostics: ModDiagnostic[];
  counts: {
    syntaxErrors: number;
    qualityWarnings: number;
    unknownApis: number;
    robloxEnvDeps: number;
    securityNotices: number;
  };
  robloxApisUsed: string[];
  unknownApis: string[];
  canRunInSandbox: boolean;
  sandboxReason: string;
  staticDisclaimer: string;
}

const LUA_STD_GLOBALS = new Set([
  '_G',
  '_VERSION',
  'assert',
  'collectgarbage',
  'coroutine',
  'debug',
  'dofile',
  'error',
  'getmetatable',
  'io',
  'ipairs',
  'load',
  'loadfile',
  'loadstring',
  'math',
  'next',
  'os',
  'package',
  'pairs',
  'pcall',
  'print',
  'rawequal',
  'rawget',
  'rawlen',
  'rawset',
  'require',
  'select',
  'setmetatable',
  'string',
  'table',
  'tonumber',
  'tostring',
  'type',
  'unpack',
  'utf8',
  'xpcall',
  'bit32',
  'buffer',
  'vector',
  'self',
  'arg',
]);

const ROBLOX_GLOBALS = new Set([
  'game',
  'Game',
  'workspace',
  'Workspace',
  'script',
  'plugin',
  'shared',
  'Instance',
  'Vector2',
  'Vector2int16',
  'Vector3',
  'Vector3int16',
  'CFrame',
  'Color3',
  'BrickColor',
  'UDim',
  'UDim2',
  'Rect',
  'Region3',
  'Region3int16',
  'Ray',
  'RaycastParams',
  'OverlapParams',
  'TweenInfo',
  'NumberSequence',
  'NumberSequenceKeypoint',
  'ColorSequence',
  'ColorSequenceKeypoint',
  'NumberRange',
  'PhysicalProperties',
  'Faces',
  'Axes',
  'Font',
  'DateTime',
  'Enum',
  'Random',
  'PathWaypoint',
  'CatalogSearchParams',
  'FloatCurveKey',
  'RotationCurveKey',
  'SharedTable',
  'task',
  'wait',
  'spawn',
  'delay',
  'tick',
  'time',
  'elapsedTime',
  'ElapsedTime',
  'warn',
  'typeof',
  'settings',
  'UserSettings',
  'Version',
  'version',
  'newproxy',
  'getfenv',
  'setfenv',
  'printidentity',
  'ypcall',
  'LoadLibrary',
]);

const ROBLOX_SERVICE_NAMES = new Set([
  'Players',
  'ReplicatedStorage',
  'ReplicatedFirst',
  'ServerScriptService',
  'ServerStorage',
  'StarterGui',
  'StarterPack',
  'StarterPlayer',
  'Lighting',
  'SoundService',
  'TweenService',
  'RunService',
  'UserInputService',
  'ContextActionService',
  'HttpService',
  'DataStoreService',
  'MemoryStoreService',
  'MessagingService',
  'MarketplaceService',
  'TeleportService',
  'PhysicsService',
  'PathfindingService',
  'CollectionService',
  'ProximityPromptService',
  'BadgeService',
  'GamePassService',
  'TextService',
  'TextChatService',
  'Debris',
  'GuiService',
  'SocialService',
  'PolicyService',
  'GroupService',
  'InsertService',
  'KeyframeSequenceProvider',
  'ContentProvider',
  'VRService',
  'LocalizationService',
]);

/**
 * Strips comments and string literals while keeping exact line breaks and character count,
 * so lexical/language detection never triggers on words inside comments or quotes.
 */
function maskStringsAndComments(source: string): string {
  const out = source.split('');
  let i = 0;
  const n = source.length;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) {
      if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' ';
    }
  };

  while (i < n) {
    // Long comment --[=[ ... ]=]
    if (source[i] === '-' && source[i + 1] === '-') {
      const longMatch = source.slice(i + 2).match(/^\[(=*)\[/);
      if (longMatch) {
        const eq = longMatch[1];
        const closeToken = `]${eq}]`;
        const closeIdx = source.indexOf(closeToken, i + 2 + longMatch[0].length);
        const end = closeIdx === -1 ? n : closeIdx + closeToken.length;
        blank(i, end);
        i = end;
        continue;
      }
      const nl = source.indexOf('\n', i);
      const end = nl === -1 ? n : nl;
      blank(i, end);
      i = end;
      continue;
    }

    // Long string [=[ ... ]=]
    if (source[i] === '[') {
      const longMatch = source.slice(i).match(/^\[(=*)\[/);
      if (longMatch) {
        const eq = longMatch[1];
        const closeToken = `]${eq}]`;
        const closeIdx = source.indexOf(closeToken, i + longMatch[0].length);
        const end = closeIdx === -1 ? n : closeIdx + closeToken.length;
        blank(i, end);
        i = end;
        continue;
      }
    }

    // Single/double quoted strings or Luau interpolated backtick strings
    if (source[i] === '"' || source[i] === "'" || source[i] === '`') {
      const quote = source[i];
      let j = i + 1;
      while (j < n) {
        if (source[j] === '\\') {
          j += 2;
          continue;
        }
        if (source[j] === quote) {
          j += 1;
          break;
        }
        if (source[j] === '\n' && quote !== '`') break;
        j += 1;
      }
      blank(i, j);
      i = j;
      continue;
    }

    i += 1;
  }
  return out.join('');
}

/**
 * Lowers well-defined Luau constructs into length- and newline-preserving Lua 5.3 equivalents
 * so `luaparse` performs genuine AST parsing on Luau scripts without false syntax errors.
 */
function normalizeLuauForParser(source: string): { normalized: string; luauFeatures: string[] } {
  const luauFeatures = new Set<string>();
  const chars = source.split('');
  const masked = maskStringsAndComments(source);

  const blankRange = (start: number, end: number) => {
    for (let k = start; k < end; k++) {
      if (chars[k] !== '\n' && chars[k] !== '\r') chars[k] = ' ';
    }
  };

  // Helper to replace slice preserving exact length
  const replaceSameLen = (start: number, end: number, replacement: string) => {
    const len = end - start;
    const padded = replacement.slice(0, len).padEnd(len, ' ');
    for (let k = 0; k < len; k++) {
      if (chars[start + k] !== '\n' && chars[start + k] !== '\r') {
        chars[start + k] = padded[k];
      }
    }
  };

  // 1) Backtick interpolated strings -> valid double-quoted string placeholders
  {
    let i = 0;
    while (i < chars.length) {
      if (source[i] === '`' && masked[i] === ' ') {
        let j = i + 1;
        while (j < chars.length && !(source[j] === '`' && source[j - 1] !== '\\')) j++;
        if (j < chars.length) {
          luauFeatures.add('string interpolada (`...{expr}...`)');
          chars[i] = '"';
          chars[j] = '"';
          for (let k = i + 1; k < j; k++) {
            if (chars[k] === '"' || chars[k] === '\n' || chars[k] === '\r') chars[k] = ' ';
          }
          i = j + 1;
          continue;
        }
      }
      i++;
    }
  }

  // 2) Numeric underscores (e.g., 1_000_000) & binary literals (0b1010)
  {
    const numSepRe = /\b\d[\d_]*\b/g;
    let m: RegExpExecArray | null;
    while ((m = numSepRe.exec(masked))) {
      if (m[0].includes('_')) {
        luauFeatures.add('separador numérico (ex.: 1_000)');
        replaceSameLen(m.index, m.index + m[0].length, m[0].replace(/_/g, ''));
      }
    }
    const binRe = /\b0[bB][01_]+\b/g;
    while ((m = binRe.exec(masked))) {
      luauFeatures.add('literal binário (0b...)');
      replaceSameLen(m.index, m.index + m[0].length, '0');
    }
  }

  // 3) `export type Name = ...` and `type Name = ...` statements
  {
    const typeDeclRe = /(^|[\n;])[ \t]*(?:export[ \t]+)?type[ \t]+[A-Za-z_]\w*(?:<[^>\n]*>)?[ \t]*=/g;
    let m: RegExpExecArray | null;
    while ((m = typeDeclRe.exec(masked))) {
      luauFeatures.add('declaração de tipo (type/export type)');
      const start = m.index + m[1].length;
      let i = m.index + m[0].length;
      let depth = 0;
      while (i < masked.length) {
        const ch = masked[i];
        if (ch === '{' || ch === '(' || ch === '<' || ch === '[') depth++;
        else if (ch === '}' || ch === ')' || ch === '>' || ch === ']') {
          if (depth > 0) depth--;
        } else if (depth === 0 && (ch === '\n' || ch === ';')) {
          break;
        }
        i++;
      }
      blankRange(start, i);
    }
  }

  // 4) `continue` keyword inside loops -> valid Lua break placeholder for AST parsing
  {
    const contRe = /\bcontinue\b/g;
    let m: RegExpExecArray | null;
    while ((m = contRe.exec(masked))) {
      luauFeatures.add('palavra-chave continue');
      replaceSameLen(m.index, m.index + 8, 'break');
    }
  }

  // 5) Compound assignment operators: += -= *= /= //= %= ^= ..=
  {
    const compRe = /([A-Za-z_]\w*(?:\.[A-Za-z_]\w*|\[[^\]\n]+\])*)[ \t]*(\+=|-=|\*=|\/\/=|\/=|%=|\^=|\.\.=)/g;
    let m: RegExpExecArray | null;
    while ((m = compRe.exec(masked))) {
      luauFeatures.add(`atribuição composta (${m[2]})`);
      const opStart = m.index + m[0].lastIndexOf(m[2]);
      replaceSameLen(opStart, opStart + m[2].length, '=');
    }
  }

  // 6) Type assertions `:: Type`
  {
    const castRe = /::[ \t]*(?:\([^)\n]+\)|\{[^}\n]*\}|[A-Za-z_][\w.]*(?:<[^>\n]*>)?\??)/g;
    let m: RegExpExecArray | null;
    while ((m = castRe.exec(masked))) {
      luauFeatures.add('conversão de tipo (::)');
      blankRange(m.index, m.index + m[0].length);
    }
  }

  // 7) Parameter & variable type annotations: `local x: Type = ...` and `(a: string, b: number?): boolean`
  {
    const localTypedRe = /\b(local[ \t]+[A-Za-z_]\w*)[ \t]*:[ \t]*([A-Za-z_][\w.<>, \t|?&()]*?)(?=[ \t]*[=,\n;)])/g;
    let m: RegExpExecArray | null;
    while ((m = localTypedRe.exec(masked))) {
      luauFeatures.add('anotação de tipo em variável');
      const colonStart = m.index + m[1].length;
      const colonEnd = m.index + m[0].length;
      blankRange(colonStart, colonEnd);
    }
  }

  // 8) Return type annotations on functions: `function foo(...) : RetType`
  {
    const retTypedRe = /\)[ \t]*:[ \t]*(?:\([^)\n]*\)|\{[^}\n]*\}|[A-Za-z_][\w.]*(?:<[^>\n]*>)?(?:\s*\|\s*[A-Za-z_][\w.]*)*\??)/g;
    let m: RegExpExecArray | null;
    while ((m = retTypedRe.exec(masked))) {
      const before = masked.slice(Math.max(0, m.index - 120), m.index);
      if (/\bfunction\b/.test(before)) {
        luauFeatures.add('anotação de tipo de retorno');
        blankRange(m.index + 1, m.index + m[0].length);
      }
    }
  }

  // 9) Function parameter type annotations inside `(...)`
  {
    const fnHeadRe = /\bfunction(?:[ \t]+[A-Za-z_][\w.:]*)?[ \t]*\(([^)\n]*)\)/g;
    let m: RegExpExecArray | null;
    while ((m = fnHeadRe.exec(masked))) {
      const paramList = m[1];
      const listOffset = m.index + m[0].indexOf('(') + 1;
      const paramTypedRe = /([A-Za-z_]\w*)[ \t]*:[ \t]*([^,)]+)/g;
      let pm: RegExpExecArray | null;
      while ((pm = paramTypedRe.exec(paramList))) {
        luauFeatures.add('anotação de tipo em parâmetro');
        const colStart = listOffset + pm.index + pm[1].length;
        const colEnd = listOffset + pm.index + pm[0].length;
        blankRange(colStart, colEnd);
      }
    }
  }

  // 10) Inline Luau if-expressions (`local x = if cond then a else b`)
  {
    const ifExprRe = /(=|\breturn\b|\(|,)[ \t]*if[ \t]+([^\n]+?)[ \t]+then[ \t]+([^\n]+?)[ \t]+else[ \t]+([^\n;),]+)/g;
    let m: RegExpExecArray | null;
    while ((m = ifExprRe.exec(masked))) {
      luauFeatures.add('expressão if-then-else');
      const exprStart = m.index + m[1].length;
      const exprEnd = m.index + m[0].length;
      replaceSameLen(exprStart, exprEnd, ' (nil)');
    }
  }

  return { normalized: chars.join(''), luauFeatures: Array.from(luauFeatures) };
}

function collectDeclaredAndGlobalRefs(ast: any): {
  globalsUsed: Array<{ name: string; line: number; column: number }>;
  robloxServices: string[];
  qualityIssues: ModDiagnostic[];
  securityNotices: ModDiagnostic[];
} {
  const globalsUsed: Array<{ name: string; line: number; column: number }> = [];
  const seenGlobal = new Set<string>();
  const robloxServices = new Set<string>();
  const qualityIssues: ModDiagnostic[] = [];
  const securityNotices: ModDiagnostic[] = [];

  const scopeStack: Array<Set<string>> = [new Set()];
  const isLocal = (name: string) => {
    for (let i = scopeStack.length - 1; i >= 0; i--) {
      if (scopeStack[i].has(name)) return true;
    }
    return false;
  };
  const declareLocal = (name: string) => {
    scopeStack[scopeStack.length - 1].add(name);
  };

  const checkBlock = (body: any[]) => {
    if (!Array.isArray(body)) return;
    let terminated = false;
    for (const stmt of body) {
      if (terminated) {
        qualityIssues.push({
          category: 'quality_warning',
          severity: 'warning',
          line: stmt?.loc?.start?.line || 1,
          column: (stmt?.loc?.start?.column || 0) + 1,
          message: 'Código inalcançável após return ou break.',
        });
        break;
      }
      visit(stmt);
      if (stmt?.type === 'ReturnStatement' || stmt?.type === 'BreakStatement') {
        terminated = true;
      }
    }
  };

  const hasYieldOrBreak = (node: any): boolean => {
    if (!node || typeof node !== 'object') return false;
    if (node.type === 'BreakStatement' || node.type === 'ReturnStatement') return true;
    if (node.type === 'CallExpression') {
      const base = node.base;
      if (base?.type === 'Identifier' && (base.name === 'wait' || base.name === 'yield')) return true;
      if (base?.type === 'MemberExpression' && base.identifier?.name === 'wait') return true;
      if (base?.type === 'MemberExpression' && base.identifier?.name === 'Wait') return true;
    }
    for (const k of Object.keys(node)) {
      if (k === 'loc' || k === 'range') continue;
      const val = node[k];
      if (Array.isArray(val)) {
        if (val.some(hasYieldOrBreak)) return true;
      } else if (val && typeof val === 'object' && hasYieldOrBreak(val)) {
        return true;
      }
    }
    return false;
  };

  const visit = (node: any) => {
    if (!node || typeof node !== 'object') return;
    switch (node.type) {
      case 'Chunk':
        checkBlock(node.body);
        return;

      case 'LocalStatement':
        for (const init of node.init || []) visit(init);
        for (const v of node.variables || []) {
          if (v?.name) declareLocal(v.name);
        }
        return;

      case 'FunctionDeclaration': {
        if (node.isLocal && node.identifier?.name) {
          declareLocal(node.identifier.name);
        } else if (node.identifier) {
          visit(node.identifier);
        }
        scopeStack.push(new Set());
        if (node.identifier?.type === 'MemberExpression' && node.identifier.indexer === ':') {
          declareLocal('self');
        }
        for (const p of node.parameters || []) {
          if (p?.name) declareLocal(p.name);
        }
        checkBlock(node.body);
        scopeStack.pop();
        return;
      }

      case 'ForNumericStatement':
        visit(node.start);
        visit(node.end);
        if (node.step) visit(node.step);
        scopeStack.push(new Set());
        if (node.variable?.name) declareLocal(node.variable.name);
        checkBlock(node.body);
        scopeStack.pop();
        return;

      case 'ForGenericStatement':
        for (const it of node.iterators || []) visit(it);
        scopeStack.push(new Set());
        for (const v of node.variables || []) {
          if (v?.name) declareLocal(v.name);
        }
        checkBlock(node.body);
        scopeStack.pop();
        return;

      case 'DoStatement':
        scopeStack.push(new Set());
        checkBlock(node.body);
        scopeStack.pop();
        return;

      case 'WhileStatement': {
        visit(node.condition);
        if (
          node.condition?.type === 'BooleanLiteral' &&
          node.condition.value === true &&
          !hasYieldOrBreak(node.body)
        ) {
          securityNotices.push({
            category: 'security_notice',
            severity: 'warning',
            line: node.loc?.start?.line || 1,
            column: (node.loc?.start?.column || 0) + 1,
            message: 'Loop `while true do` sem `break`, `return` ou `task.wait()` detectado — risco de travamento / consumo alto de CPU.',
          });
        }
        scopeStack.push(new Set());
        checkBlock(node.body);
        scopeStack.pop();
        return;
      }

      case 'RepeatStatement':
        scopeStack.push(new Set());
        checkBlock(node.body);
        visit(node.condition);
        scopeStack.pop();
        return;

      case 'IfStatement':
        for (const cl of node.clauses || []) {
          if (cl.condition) visit(cl.condition);
          scopeStack.push(new Set());
          checkBlock(cl.body);
          scopeStack.pop();
        }
        return;

      case 'CallExpression': {
        visit(node.base);
        const args = node.arguments || [];
        // Check GetService("...")
        if (
          node.base?.type === 'MemberExpression' &&
          node.base.identifier?.name === 'GetService' &&
          args[0]?.type === 'StringLiteral'
        ) {
          const svc = String(args[0].raw || args[0].value || '').replace(/^["']|["']$/g, '');
          if (ROBLOX_SERVICE_NAMES.has(svc)) {
            robloxServices.add(svc);
          }
        }
        // Static security heuristics (NOT an absolute security guarantee)
        const baseName =
          node.base?.type === 'Identifier'
            ? node.base.name
            : node.base?.type === 'MemberExpression' && node.base.base?.type === 'Identifier'
              ? `${node.base.base.name}.${node.base.identifier?.name}`
              : '';
        if (['loadstring', 'load', 'dofile', 'loadfile'].includes(baseName)) {
          securityNotices.push({
            category: 'security_notice',
            severity: 'warning',
            line: node.loc?.start?.line || 1,
            column: (node.loc?.start?.column || 0) + 1,
            symbol: baseName,
            message: `Uso de \`${baseName}()\` carrega código dinâmico em tempo de execução — revise a origem antes de executar.`,
          });
        }
        if (['os.execute', 'io.popen', 'os.remove', 'os.rename'].includes(baseName)) {
          securityNotices.push({
            category: 'security_notice',
            severity: 'warning',
            line: node.loc?.start?.line || 1,
            column: (node.loc?.start?.column || 0) + 1,
            symbol: baseName,
            message: `Chamada de sistema \`${baseName}()\` detectada — bloqueada no sandbox seguro do TROPA.`,
          });
        }
        if (baseName === 'getfenv' || baseName === 'setfenv') {
          securityNotices.push({
            category: 'security_notice',
            severity: 'warning',
            line: node.loc?.start?.line || 1,
            column: (node.loc?.start?.column || 0) + 1,
            symbol: baseName,
            message: `\`${baseName}()\` altera ambientes de execução (desencorajado no Luau moderno).`,
          });
        }
        if (baseName === 'require' && args[0]?.type === 'NumericLiteral') {
          securityNotices.push({
            category: 'security_notice',
            severity: 'warning',
            line: node.loc?.start?.line || 1,
            column: (node.loc?.start?.column || 0) + 1,
            symbol: 'require(assetId)',
            message: 'Uso de `require(idNumérico)` carrega módulos externos do Roblox — valide o ID antes de usar no Studio.',
          });
        }
        if (baseName === 'wait' || baseName === 'spawn' || baseName === 'delay') {
          qualityIssues.push({
            category: 'quality_warning',
            severity: 'info',
            line: node.loc?.start?.line || 1,
            column: (node.loc?.start?.column || 0) + 1,
            symbol: baseName,
            message: `Função legada \`${baseName}()\`: no Roblox Luau moderno, prefira \`task.${baseName}()\`.`,
          });
        }
        for (const a of args) visit(a);
        return;
      }

      case 'MemberExpression':
        visit(node.base);
        return;

      case 'Identifier':
        if (node.name && !isLocal(node.name) && !seenGlobal.has(node.name)) {
          seenGlobal.add(node.name);
          globalsUsed.push({
            name: node.name,
            line: node.loc?.start?.line || 1,
            column: (node.loc?.start?.column || 0) + 1,
          });
        }
        return;

      default:
        for (const key of Object.keys(node)) {
          if (key === 'loc' || key === 'range' || key === 'raw') continue;
          const val = node[key];
          if (Array.isArray(val)) {
            for (const item of val) visit(item);
          } else if (val && typeof val === 'object' && val.type) {
            visit(val);
          }
        }
    }
  };

  visit(ast);
  return {
    globalsUsed,
    robloxServices: Array.from(robloxServices),
    qualityIssues,
    securityNotices,
  };
}

export function analyzeLuaOrLuau(codeRaw: string): ModAnalysisResult {
  const code = String(codeRaw ?? '');
  const trimmed = code.trim();
  const staticDisclaimer =
    'A análise estática identifica erros sintáticos, APIs e padrões de risco conhecidos, mas NÃO constitui garantia absoluta de segurança.';

  if (!trimmed) {
    return {
      detectedLanguage: 'lua',
      languageReasons: ['Arquivo vazio.'],
      status: 'inconclusive',
      parserUsed: 'luaparse 0.3.1 + normalizador Luau',
      parseSucceeded: false,
      summary: 'Nenhum código informado para análise.',
      diagnostics: [],
      counts: { syntaxErrors: 0, qualityWarnings: 0, unknownApis: 0, robloxEnvDeps: 0, securityNotices: 0 },
      robloxApisUsed: [],
      unknownApis: [],
      canRunInSandbox: false,
      sandboxReason: 'Escreva ou cole código Lua antes de executar.',
      staticDisclaimer,
    };
  }

  const diagnostics: ModDiagnostic[] = [];
  const { normalized, luauFeatures } = normalizeLuauForParser(code);
  const languageReasons: string[] = [...luauFeatures];

  let ast: any = null;
  let parseSucceeded = false;
  let usedLuauNormalization = false;

  // Attempt 1: strict Lua 5.3 AST parse first
  try {
    ast = luaparse.parse(code, { luaVersion: '5.3', locations: true, scope: true });
    parseSucceeded = true;
  } catch (luaErr: any) {
    // Attempt 2: if Luau constructs were detected, parse normalized Luau AST
    if (luauFeatures.length > 0) {
      try {
        ast = luaparse.parse(normalized, { luaVersion: '5.3', locations: true, scope: true });
        parseSucceeded = true;
        usedLuauNormalization = true;
      } catch (luauErr: any) {
        const errObj = luauErr || luaErr;
        diagnostics.push({
          category: 'syntax_error',
          severity: 'error',
          line: Number(errObj?.line) || 1,
          column: Number(errObj?.column ?? 0) + 1,
          message: `Erro sintático real: ${String(errObj?.message || 'estrutura Lua/Luau inválida').replace(/^\[\d+:\d+\]\s*/, '')}`,
        });
      }
    } else {
      diagnostics.push({
        category: 'syntax_error',
        severity: 'error',
        line: Number(luaErr?.line) || 1,
        column: Number(luaErr?.column ?? 0) + 1,
        message: `Erro sintático real: ${String(luaErr?.message || 'estrutura Lua inválida').replace(/^\[\d+:\d+\]\s*/, '')}`,
      });
    }
  }

  const robloxApisUsed = new Set<string>();
  const unknownApis = new Set<string>();

  if (parseSucceeded && ast) {
    const inspected = collectDeclaredAndGlobalRefs(ast);
    diagnostics.push(...inspected.qualityIssues, ...inspected.securityNotices);
    for (const svc of inspected.robloxServices) robloxApisUsed.add(svc);

    for (const g of inspected.globalsUsed) {
      if (ROBLOX_GLOBALS.has(g.name)) {
        robloxApisUsed.add(g.name);
        diagnostics.push({
          category: 'roblox_env_dep',
          severity: 'info',
          line: g.line,
          column: g.column,
          symbol: g.name,
          message: `Recurso do ambiente Roblox (\`${g.name}\`) — válido no Roblox Studio, não executável diretamente no sandbox Lua puro.`,
        });
      } else if (!LUA_STD_GLOBALS.has(g.name)) {
        unknownApis.add(g.name);
        diagnostics.push({
          category: 'unknown_api',
          severity: 'warning',
          line: g.line,
          column: g.column,
          symbol: g.name,
          message: `Análise inconclusiva: API ou variável global \`${g.name}\` não reconhecida nesta inspeção (pode ser definida em outro módulo ou script).`,
        });
      }
    }
  }

  let detectedLanguage: ModScriptLanguage = 'lua';
  if (robloxApisUsed.size > 0) {
    detectedLanguage = 'roblox_luau';
    languageReasons.unshift(`APIs Roblox detectadas: ${Array.from(robloxApisUsed).slice(0, 6).join(', ')}`);
  } else if (usedLuauNormalization || luauFeatures.length > 0) {
    detectedLanguage = 'luau';
  } else {
    languageReasons.push('Compatível com Lua padrão (5.1/5.3).');
  }

  const counts = {
    syntaxErrors: diagnostics.filter((d) => d.category === 'syntax_error').length,
    qualityWarnings: diagnostics.filter((d) => d.category === 'quality_warning').length,
    unknownApis: diagnostics.filter((d) => d.category === 'unknown_api').length,
    robloxEnvDeps: diagnostics.filter((d) => d.category === 'roblox_env_dep').length,
    securityNotices: diagnostics.filter((d) => d.category === 'security_notice').length,
  };

  let status: ModAnalysisResult['status'] = 'valid';
  if (counts.syntaxErrors > 0) status = 'errors';
  else if (counts.unknownApis > 0 && counts.qualityWarnings === 0 && counts.securityNotices === 0) {
    status = 'inconclusive';
  } else if (counts.qualityWarnings > 0 || counts.securityNotices > 0 || counts.unknownApis > 0) {
    status = 'warnings';
  }

  const canRunInSandbox =
    parseSucceeded &&
    counts.syntaxErrors === 0 &&
    !usedLuauNormalization &&
    robloxApisUsed.size === 0;

  let sandboxReason = 'Pronto para execução isolada no sandbox Lua 5.3 (sem acesso a sistema/rede).';
  if (counts.syntaxErrors > 0) {
    sandboxReason = 'Corrija os erros sintáticos antes de executar.';
  } else if (robloxApisUsed.size > 0) {
    sandboxReason = 'Este script depende de APIs do motor Roblox — teste diretamente no Roblox Studio (sem simulação).';
  } else if (usedLuauNormalization) {
    sandboxReason = 'Este script usa sintaxe exclusiva de Luau (tipos/operadores) — valide e execute no Roblox Studio.';
  }

  const summary =
    status === 'errors'
      ? `${counts.syntaxErrors} erro(s) sintático(s) real(is) encontrado(s).`
      : status === 'inconclusive'
        ? `Sintaxe válida, mas análise inconclusiva para ${counts.unknownApis} API(s)/global(is) não reconhecida(s).`
        : status === 'warnings'
          ? `Sintaxe válida com ${counts.qualityWarnings} aviso(s) de qualidade e ${counts.securityNotices} alerta(s) de segurança.`
          : robloxApisUsed.size > 0
            ? `Código ${detectedLanguage === 'roblox_luau' ? 'Roblox Luau' : 'Luau'} válido (${robloxApisUsed.size} API(s) do ambiente Roblox).`
            : 'Código Lua válido e sem erros encontrados.';

  return {
    detectedLanguage,
    languageReasons,
    status,
    parserUsed: usedLuauNormalization ? 'luaparse 0.3.1 + normalizador Luau' : 'luaparse 0.3.1 (AST Lua 5.3)',
    parseSucceeded,
    summary,
    diagnostics,
    counts,
    robloxApisUsed: Array.from(robloxApisUsed),
    unknownApis: Array.from(unknownApis),
    canRunInSandbox,
    sandboxReason,
    staticDisclaimer,
  };
}

/**
 * Clean line-based Lua/Luau formatter respecting strings & comments (never alters literal contents).
 */
export function formatLuaCode(source: string, tabSize = 2, useSpaces = true): string {
  const indentUnit = useSpaces ? ' '.repeat(Math.max(1, Math.min(8, tabSize))) : '\t';
  const lines = String(source ?? '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let level = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const masked = maskStringsAndComments(trimmed).trim();

    // Decrease indent before closing keywords / braces
    const startsDedent = /^(end|until|elseif|else|\}|\))(\b|$)/.test(masked);
    if (startsDedent) {
      level = Math.max(0, level - 1);
    }

    out.push(indentUnit.repeat(level) + trimmed);

    // Count block openers vs closers on this line
    const openers =
      (masked.match(/\b(function|then|do|repeat)\b/g) || []).length +
      (masked.match(/\{/g) || []).length;
    const closers =
      (masked.match(/\b(end|until)\b/g) || []).length +
      (masked.match(/\}/g) || []).length;

    // Inline `if ... then ... else ...` keeps net indent 0
    const isElseLine = /^(else|elseif)\b/.test(masked);
    let net = openers - closers;
    if (startsDedent && !isElseLine && /^(end|until|\})/.test(masked)) {
      // Already decremented above; keep balanced with inner closers
      net = openers - Math.max(0, closers - 1);
    } else if (isElseLine) {
      net = 1;
    }
    level = Math.max(0, level + net);
  }

  return out.join('\n').trimEnd() + '\n';
}
