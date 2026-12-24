import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import { Compartment, EditorState } from '@codemirror/state';
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  drawSelection,
  dropCursor,
  highlightSpecialChars,
} from '@codemirror/view';
import {
  StreamLanguage,
  bracketMatching,
  indentOnInput,
  indentUnit,
  foldGutter,
  foldKeymap,
} from '@codemirror/language';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import {
  gotoLine,
  highlightSelectionMatches,
  openSearchPanel,
  searchKeymap,
} from '@codemirror/search';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { oneDark } from '@codemirror/theme-one-dark';

export interface LuaCodeEditorHandle {
  focus: () => void;
  jumpTo: (line: number, column?: number) => void;
  openFind: () => void;
  openGotoLine: () => void;
}

interface LuaCodeEditorProps {
  value: string;
  onChange: (nextValue: string) => void;
  theme?: 'obsidian' | 'midnight' | 'crimson';
  fontSize?: number;
  tabSize?: number;
  useSpaces?: boolean;
  wordWrap?: boolean;
  readOnly?: boolean;
}

function buildTropaTheme(variant: 'obsidian' | 'midnight' | 'crimson', fontSize: number) {
  const palette =
    variant === 'midnight'
      ? { bg: '#070B14', gutter: '#050810', active: '#111A2E', border: '#1E2A44', caret: '#38BDF8', accent: '#38BDF8' }
      : variant === 'crimson'
        ? { bg: '#0E0709', gutter: '#090406', active: '#1F0D12', border: '#3A151E', caret: '#EF4444', accent: '#EF4444' }
        : { bg: '#070709', gutter: '#040406', active: '#141418', border: '#27272A', caret: '#EF4444', accent: '#EF4444' };

  return EditorView.theme(
    {
      '&': {
        backgroundColor: palette.bg,
        color: '#E4E4E7',
        fontSize: `${fontSize}px`,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
        height: '100%',
      },
      '.cm-scroller': {
        overflow: 'auto',
        lineHeight: '1.55',
      },
      '.cm-content': {
        caretColor: palette.caret,
        padding: '8px 0',
      },
      '.cm-gutters': {
        backgroundColor: palette.gutter,
        color: '#52525B',
        borderRight: `1px solid ${palette.border}`,
      },
      '.cm-activeLineGutter': {
        backgroundColor: palette.active,
        color: '#F4F4F5',
      },
      '.cm-activeLine': {
        backgroundColor: palette.active,
      },
      '&.cm-focused .cm-cursor': {
        borderLeftColor: palette.caret,
      },
      '&.cm-focused .cm-selectionBackground, ::selection': {
        backgroundColor: variant === 'midnight' ? 'rgba(56,189,248,0.24)' : 'rgba(239,68,68,0.24)',
      },
      '.cm-panels': {
        backgroundColor: palette.gutter,
        color: '#E4E4E7',
        borderBottom: `1px solid ${palette.border}`,
      },
      '.cm-textfield': {
        backgroundColor: palette.bg,
        color: '#FFFFFF',
        border: `1px solid ${palette.border}`,
        borderRadius: '6px',
        padding: '2px 6px',
      },
      '.cm-button': {
        backgroundImage: 'none',
        backgroundColor: '#18181B',
        color: '#E4E4E7',
        border: `1px solid ${palette.border}`,
        borderRadius: '6px',
      },
      '.cm-searchMatch': {
        backgroundColor: 'rgba(250, 204, 21, 0.22)',
      },
      '.cm-searchMatch.cm-searchMatch-selected': {
        backgroundColor: 'rgba(239, 68, 68, 0.35)',
      },
    },
    { dark: true }
  );
}

export const LuaCodeEditor = forwardRef<LuaCodeEditorHandle, LuaCodeEditorProps>(
  function LuaCodeEditor(
    {
      value,
      onChange,
      theme = 'obsidian',
      fontSize = 13,
      tabSize = 2,
      useSpaces = true,
      wordWrap = false,
      readOnly = false,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;

    const themeCompRef = useRef(new Compartment());
    const indentCompRef = useRef(new Compartment());
    const wrapCompRef = useRef(new Compartment());
    const readOnlyCompRef = useRef(new Compartment());
    const ignoringExternalRef = useRef(false);

    useImperativeHandle(ref, () => ({
      focus: () => viewRef.current?.focus(),
      jumpTo: (line: number, column = 1) => {
        const view = viewRef.current;
        if (!view) return;
        const clampedLine = Math.max(1, Math.min(view.state.doc.lines, Math.round(line)));
        const lineObj = view.state.doc.line(clampedLine);
        const colOffset = Math.max(0, Math.min(lineObj.length, Math.round(column) - 1));
        const pos = lineObj.from + colOffset;
        view.dispatch({
          selection: { anchor: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        });
        view.focus();
      },
      openFind: () => {
        if (viewRef.current) openSearchPanel(viewRef.current);
      },
      openGotoLine: () => {
        if (viewRef.current) gotoLine(viewRef.current);
      },
    }));

    useEffect(() => {
      if (!containerRef.current) return;

      const state = EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          foldGutter(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          StreamLanguage.define(lua),
          oneDark,
          themeCompRef.current.of(buildTropaTheme(theme, fontSize)),
          indentCompRef.current.of([
            EditorState.tabSize.of(tabSize),
            indentUnit.of(useSpaces ? ' '.repeat(Math.max(1, Math.min(8, tabSize))) : '\t'),
          ]),
          wrapCompRef.current.of(wordWrap ? EditorView.lineWrapping : []),
          readOnlyCompRef.current.of(EditorState.readOnly.of(readOnly)),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            indentWithTab,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              ignoringExternalRef.current = true;
              onChangeRef.current(update.state.doc.toString());
              queueMicrotask(() => {
                ignoringExternalRef.current = false;
              });
            }
          }),
        ],
      });

      const view = new EditorView({
        state,
        parent: containerRef.current,
      });
      viewRef.current = view;

      return () => {
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Sync external value changes (e.g. open script / format) without resetting cursor unnecessarily
    useEffect(() => {
      const view = viewRef.current;
      if (!view || ignoringExternalRef.current) return;
      const current = view.state.doc.toString();
      if (current === value) return;
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }, [value]);

    // Dynamic theme / fontSize updates
    useEffect(() => {
      viewRef.current?.dispatch({
        effects: themeCompRef.current.reconfigure(buildTropaTheme(theme, fontSize)),
      });
    }, [theme, fontSize]);

    // Dynamic indentation updates
    useEffect(() => {
      viewRef.current?.dispatch({
        effects: indentCompRef.current.reconfigure([
          EditorState.tabSize.of(tabSize),
          indentUnit.of(useSpaces ? ' '.repeat(Math.max(1, Math.min(8, tabSize))) : '\t'),
        ]),
      });
    }, [tabSize, useSpaces]);

    // Dynamic word wrap updates
    useEffect(() => {
      viewRef.current?.dispatch({
        effects: wrapCompRef.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
      });
    }, [wordWrap]);

    // Dynamic readOnly updates
    useEffect(() => {
      viewRef.current?.dispatch({
        effects: readOnlyCompRef.current.reconfigure(EditorState.readOnly.of(readOnly)),
      });
    }, [readOnly]);

    return (
      <div
        ref={containerRef}
        className="w-full h-full min-h-[200px] overflow-hidden rounded-xl border border-zinc-800 bg-[#070709]"
      />
    );
  }
);
