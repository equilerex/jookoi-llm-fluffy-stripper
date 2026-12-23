import { pageTheme } from './editor';

/** Side-by-side diff with line and word highlighting. @codemirror/merge is loaded on first open. */
export interface DiffPanel {
  setTexts(left: string, right: string): void;
  clear(): void;
}

export async function createDiffPanel(parent: HTMLElement): Promise<DiffPanel> {
  const { MergeView } = await import('@codemirror/merge');
  const view = new MergeView({
    parent,
    a: { doc: '', extensions: [pageTheme] },
    b: { doc: '', extensions: [pageTheme] },
    highlightChanges: true,
    gutter: true,
    collapseUnchanged: { margin: 3, minSize: 6 },
  });
  const replace = (editor: typeof view.a, value: string) =>
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  return {
    setTexts(left, right) { replace(view.a, left); replace(view.b, right); },
    clear() { replace(view.a, ''); replace(view.b, ''); },
  };
}
