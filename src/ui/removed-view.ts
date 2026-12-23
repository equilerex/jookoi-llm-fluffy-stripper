import type { EditorView as View } from '@codemirror/view';

/** The output with everything that was removed from the source marked in place. */
export interface RemovedView {
  show(source: string, output: string): Promise<void>;
  clear(): void;
}

/** Long texts are compared roughly after this time, so the page stays responsive. */
const DIFF_TIMEOUT_MS = 500;

export function createRemovedView(parent: HTMLElement): RemovedView {
  let view: View | null = null;
  let latest = 0;
  const clear = () => {
    latest++;
    view?.destroy();
    view = null;
  };
  return {
    clear,
    async show(source, output) {
      clear();
      const mine = latest;
      const [{ unifiedMergeView }, { EditorView, lineNumbers }, { EditorState }, { pageTheme }] =
        await Promise.all([
          import('@codemirror/merge'),
          import('@codemirror/view'),
          import('@codemirror/state'),
          import('./editor'),
        ]);
      if (mine !== latest) return;
      view = new EditorView({
        parent,
        state: EditorState.create({
          doc: output,
          extensions: [
            lineNumbers(),
            pageTheme,
            EditorView.lineWrapping,
            EditorState.readOnly.of(true),
            EditorView.contentAttributes.of({ 'aria-label': 'Output with removed text marked' }),
            unifiedMergeView({
              original: source,
              mergeControls: false,
              highlightChanges: true,
              collapseUnchanged: { margin: 3, minSize: 6 },
              diffConfig: { scanLimit: 1000, timeout: DIFF_TIMEOUT_MS },
            }),
          ],
        }),
      });
    },
  };
}
