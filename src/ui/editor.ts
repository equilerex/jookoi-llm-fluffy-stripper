import { EditorState, type Extension } from '@codemirror/state';
import { EditorView, lineNumbers, placeholder } from '@codemirror/view';
import { minimalSetup } from 'codemirror';

/** Colours come from the page's CSS variables, so dark mode needs no second theme. */
export const pageTheme: Extension = EditorView.theme({
  '&': { backgroundColor: 'transparent', color: 'var(--text)', height: '100%' },
  '.cm-content': {
    caretColor: 'var(--text)',
    fontFamily: 'var(--mono)',
    fontVariantLigatures: 'none', // shows the exact characters
    fontSize: '13px',
  },
  '.cm-gutters': { backgroundColor: 'transparent', color: 'var(--muted)', border: 'none' },
  '.cm-scroller': { overflow: 'auto' },
  '.cm-placeholder': { color: 'var(--muted)' },
  '&.cm-focused': { outline: 'none' },
});

export interface Editor {
  set(value: string): void;
  focus(): void;
  selectAll(): void;
}

export function createEditor(
  parent: HTMLElement,
  options: { label: string; hint?: string; onChange?: (text: string) => void },
): Editor {
  const { label, hint, onChange } = options;
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: '',
      extensions: [
        minimalSetup,
        lineNumbers(),
        pageTheme,
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ 'aria-label': label }),
        hint ? placeholder(hint) : [],
        onChange ? [] : EditorState.readOnly.of(true),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) onChange?.(update.state.doc.toString());
        }),
      ],
    }),
  });
  return {
    set(value) {
      if (value === view.state.doc.toString()) return;
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: value },
        selection: { anchor: 0 },
        scrollIntoView: true,
      });
    },
    focus: () => view.focus(),
    selectAll() {
      view.focus();
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    },
  };
}
