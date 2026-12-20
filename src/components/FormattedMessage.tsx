import { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';

interface FormattedMessageProps {
  text: string;
}

type ContentBlock =
  | { type: 'text'; content: string }
  | { type: 'code'; language: string; code: string };

const LANG_EXTENSIONS: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
  mjs: 'mjs',
  cjs: 'cjs',
  py: 'py',
  python: 'py',
  ps1: 'ps1',
  powershell: 'ps1',
  pwsh: 'ps1',
  sh: 'sh',
  bash: 'sh',
  shell: 'sh',
  cmd: 'bat',
  bat: 'bat',
  json: 'json',
  yaml: 'yml',
  yml: 'yml',
  html: 'html',
  css: 'css',
  sql: 'sql',
  md: 'md',
  markdown: 'md',
  xml: 'xml',
  c: 'c',
  cpp: 'cpp',
  cs: 'cs',
  csharp: 'cs',
  java: 'java',
  go: 'go',
  rust: 'rs',
  rs: 'rs',
  php: 'php',
  ruby: 'rb',
  rb: 'rb',
  kotlin: 'kt',
  swift: 'swift',
  toml: 'toml',
  ini: 'ini',
  txt: 'txt',
};

const LANG_LABELS: Record<string, string> = {
  ts: 'TypeScript',
  typescript: 'TypeScript',
  tsx: 'TSX',
  js: 'JavaScript',
  javascript: 'JavaScript',
  jsx: 'JSX',
  py: 'Python',
  python: 'Python',
  ps1: 'PowerShell',
  powershell: 'PowerShell',
  pwsh: 'PowerShell',
  sh: 'Bash',
  bash: 'Bash',
  shell: 'Shell',
  cmd: 'CMD',
  bat: 'Batch',
  json: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  html: 'HTML',
  css: 'CSS',
  sql: 'SQL',
  cs: 'C#',
  csharp: 'C#',
  cpp: 'C++',
  rs: 'Rust',
  go: 'Go',
  md: 'Markdown',
};

function parseMessageBlocks(raw: string): ContentBlock[] {
  const input = String(raw || '').replace(/\r\n/g, '\n');
  const blocks: ContentBlock[] = [];
  const fenceRe = /```([A-Za-z0-9_+#.-]*)\n([\s\S]*?)```/g;

  let lastIndex = 0;
  let lastCodeSignature = '';
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(input)) !== null) {
    const before = input.slice(lastIndex, match.index).trim();
    if (before) {
      blocks.push({ type: 'text', content: before });
    }

    const language = (match[1] || 'text').trim().toLowerCase();
    const code = match[2].replace(/\n+$/, '');
    const signature = `${language}::${code.trim()}`;

    // Skip empty or immediately duplicated code blocks
    if (code.trim().length > 0 && signature !== lastCodeSignature) {
      blocks.push({ type: 'code', language, code });
      lastCodeSignature = signature;
    }

    lastIndex = fenceRe.lastIndex;
  }

  const tail = input.slice(lastIndex);
  // Gracefully handle an unclosed fence at the end of a response
  const unclosedMatch = tail.match(/^([\s\S]*?)```([A-Za-z0-9_+#.-]*)\n([\s\S]+)$/);
  if (unclosedMatch) {
    const before = unclosedMatch[1].trim();
    if (before) blocks.push({ type: 'text', content: before });
    const language = (unclosedMatch[2] || 'text').trim().toLowerCase();
    const code = unclosedMatch[3].replace(/\n+$/, '');
    const signature = `${language}::${code.trim()}`;
    if (code.trim().length > 0 && signature !== lastCodeSignature) {
      blocks.push({ type: 'code', language, code });
    }
  } else {
    const cleanTail = tail.trim();
    if (cleanTail) blocks.push({ type: 'text', content: cleanTail });
  }

  return blocks;
}

function renderInlineFormatting(line: string, keyPrefix: string) {
  // Safe inline React rendering for **bold** and `inline code` (no raw HTML injection).
  const tokens = line.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      return (
        <code
          key={key}
          className="px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-red-300 font-mono text-[12px]"
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      return (
        <strong key={key} className="font-semibold text-white">
          {token.slice(2, -2)}
        </strong>
      );
    }
    return <span key={key}>{token}</span>;
  });
}

function TextBlock({ content }: { content: string }) {
  const lines = content.split('\n');
  const elements: React.ReactNode[] = [];
  let listItems: string[] = [];

  const flushList = (idx: number) => {
    if (listItems.length === 0) return;
    elements.push(
      <ul key={`list-${idx}`} className="list-disc pl-5 space-y-1 text-zinc-100">
        {listItems.map((item, i) => (
          <li key={`li-${idx}-${i}`} className="leading-relaxed">
            {renderInlineFormatting(item, `li-${idx}-${i}`)}
          </li>
        ))}
      </ul>
    );
    listItems = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushList(idx);
      return;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      return;
    }

    flushList(idx);

    const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
    if (headingMatch) {
      elements.push(
        <h3 key={`h-${idx}`} className="text-sm font-semibold text-white pt-1">
          {renderInlineFormatting(headingMatch[2], `h-${idx}`)}
        </h3>
      );
      return;
    }

    elements.push(
      <p key={`p-${idx}`} className="leading-relaxed break-words">
        {renderInlineFormatting(line, `p-${idx}`)}
      </p>
    );
  });

  flushList(lines.length);
  return <div className="space-y-2">{elements}</div>;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const displayLang = LANG_LABELS[language] || (language && language !== 'text' ? language.toUpperCase() : 'Código');
  const ext = LANG_EXTENSIONS[language] || 'txt';
  const showDownload = code.split('\n').length >= 3 || code.length >= 60;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleDownload = () => {
    const safeLang = (language || 'codigo').replace(/[^a-z0-9_-]/gi, '').toLowerCase() || 'codigo';
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tropa-${safeLang}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-[#070709] overflow-hidden my-2">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-zinc-800/90 bg-[#0C0C0F]">
        <span className="text-[11px] font-semibold tracking-wider uppercase text-red-400">
          {displayLang}
        </span>
        <div className="flex items-center gap-1.5">
          {showDownload && (
            <button
              type="button"
              onClick={handleDownload}
              className="px-2.5 py-1 rounded-md border border-zinc-700/80 hover:border-zinc-500 text-[11px] text-zinc-300 hover:text-white inline-flex items-center gap-1 transition-colors"
              title="Baixar arquivo"
            >
              <Download className="w-3 h-3" />
              <span>Baixar</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-100 inline-flex items-center gap-1 transition-colors"
            title="Copiar código"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span className="text-emerald-300">Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copiar</span>
              </>
            )}
          </button>
        </div>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[12.5px] leading-relaxed text-zinc-100 font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function FormattedMessage({ text }: FormattedMessageProps) {
  const blocks = parseMessageBlocks(text);
  return (
    <div className="space-y-3 text-sm">
      {blocks.map((block, index) =>
        block.type === 'code' ? (
          <CodeBlock key={`code-${index}`} language={block.language} code={block.code} />
        ) : (
          <TextBlock key={`text-${index}`} content={block.content} />
        )
      )}
    </div>
  );
}
