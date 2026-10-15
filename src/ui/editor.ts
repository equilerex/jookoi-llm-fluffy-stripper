import { EditorView, lineNumbers } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { minimalSetup } from 'codemirror';

/** Colours come from the page's CSS variables, so dark mode needs no second theme. */
export const pageTheme = EditorView.theme({
  '&': { backgroundColor: 'var(--panel)', color: 'var(--text)' },
  '.cm-content': { caretColor: 'var(--text)', fontFamily: 'ui-monospace, Consolas, monospace', fontSize: '12px' },
  '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--muted)', border: 'none' },
  '.cm-scroller': { overflow: 'auto' },
  '&.cm-focused': { outline: 'none' },
});

export interface Editor {
  get(): string;
  set(value: string): void;
  focus(): void;
}

export function createEditor(parent: HTMLElement, options: { readOnly?: boolean; onChange?: () => void }): Editor {
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: '',
      extensions: [
        minimalSetup,
        lineNumbers(),
        pageTheme,
        EditorState.readOnly.of(!!options.readOnly),
        EditorView.updateListener.of((u) => { if (u.docChanged && options.onChange) options.onChange(); }),
      ],
    }),
  });
  return {
    get: () => view.state.doc.toString(),
    set: (value) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } }),
    focus: () => view.focus(),
  };
}
