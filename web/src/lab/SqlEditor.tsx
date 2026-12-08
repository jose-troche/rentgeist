import { useEffect, useRef } from 'react';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { basicSetup } from 'codemirror';
import { sql, PostgreSQL } from '@codemirror/lang-sql';
import { syntaxHighlighting } from '@codemirror/language';
import { oneDarkHighlightStyle } from '@codemirror/theme-one-dark';
import { useApp } from '../state/app';

interface Props { value: string; onChange: (v: string) => void; onRun: () => void }

/** CodeMirror 6 with SQL highlighting and table/column autocomplete from the catalog (FR-S1). */
export function SqlEditor({ value, onChange, onRun }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const { catalog, mode } = useApp();
  const runRef = useRef(onRun);
  runRef.current = onRun;
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => {
    if (!host.current) return;
    const schema = Object.fromEntries((catalog?.tables ?? []).map(t => [t.name, t.columns.map(c => c.name)]));
    const v = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: valueRef.current,
        extensions: [
          keymap.of([{ key: 'Mod-Enter', run: () => { runRef.current(); return true; } }]),
          basicSetup,
          mode === 'dark' ? syntaxHighlighting(oneDarkHighlightStyle) : [],
          sql({ dialect: PostgreSQL, schema, upperCaseKeywords: true }),
          placeholder('SELECT … FROM rent_county_monthly'),
          EditorView.theme(
            { '&': { minHeight: '160px', maxHeight: '420px', background: 'var(--surface)', color: 'var(--ink)' }, '.cm-scroller': { overflow: 'auto', fontFamily: 'ui-monospace, monospace' }, '.cm-gutters': { background: 'var(--surface)', color: 'var(--ink-2)', border: 'none' },
              '.cm-activeLine': { backgroundColor: mode === 'dark' ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.035)' },
              '.cm-activeLineGutter': { backgroundColor: mode === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)' },
              '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: mode === 'dark' ? 'rgba(106,171,241,0.25)' : 'rgba(27,100,190,0.18)' } },
            { dark: mode === 'dark' },
          ),
          EditorView.updateListener.of(u => { if (u.docChanged) changeRef.current(u.state.doc.toString()); }),
          EditorView.contentAttributes.of({ 'aria-label': 'SQL editor', 'data-testid': 'sql-editor' }),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, [catalog, mode]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return <div ref={host} />;
}
