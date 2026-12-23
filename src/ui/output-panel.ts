import {
  hideSecretsIn,
  type CleanResult,
  type Controls,
  type Level,
  type OutputId,
  type Session,
} from '../engine';
import { byId, createSegments, flash, shortcut } from './dom';
import { createEditor } from './editor';
import { createFineTune, type FineTuneActions } from './fine-tune';
import { createRemovedView } from './removed-view';
import { reportParts } from './report-line';
import { shortLabel } from './source-panel';

export interface OutputActions extends FineTuneActions {
  chooseOutput(output: OutputId): void;
  chooseLevel(level: Level): void;
  loadSample(): void;
}

const LEVELS: { id: Level; label: string }[] = [
  { id: 'light', label: 'Light' },
  { id: 'normal', label: 'Normal' },
  { id: 'hard', label: 'Hard' },
];

export interface OutputPanel {
  /** The choices. Drawn at once, before the text is cleaned. */
  renderControls(session: Session, controls: Controls | null): void;
  renderResult(session: Session, controls: Controls | null, result: CleanResult): void;
  showWorking(): void;
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function createOutputPanel(actions: OutputActions): OutputPanel {
  const editor = createEditor(byId('outputEditor'), { label: 'Output text' });
  const removedView = createRemovedView(byId('removedView'));
  const showRemoved = byId<HTMLInputElement>('showRemoved');
  const copy = byId<HTMLButtonElement>('copy');
  const report = byId('report');
  const nextLevel = byId<HTMLButtonElement>('nextLevel');
  const renderOutputs = createSegments<OutputId>(byId('outputs'), 'output', actions.chooseOutput);
  const renderLevels = createSegments<Level>(byId('levels'), 'level', actions.chooseLevel);
  const renderFineTune = createFineTune(actions);

  /** What is on screen. Null while there is nothing to copy. */
  let shown: { source: string; text: string } | null = null;
  let canCompare = false;
  let suggestedLevel: Level | null = null;

  function renderText(): void {
    const marked = !!shown && canCompare && showRemoved.checked;
    byId('outputEditor').hidden = !shown || marked;
    byId('removedView').hidden = !marked;
    byId('emptyOutput').hidden = !!shown;
    copy.disabled = !shown;
    editor.set(shown?.text ?? '');
    if (shown && marked) void removedView.show(shown.source, shown.text);
    else removedView.clear();
  }

  function renderEmpty(text: string, offerSample: boolean): void {
    shown = null;
    byId('emptyText').textContent = text;
    byId('sample').hidden = !offerSample;
    report.replaceChildren();
    nextLevel.hidden = true;
    renderText();
  }

  showRemoved.addEventListener('change', renderText);
  byId('sample').addEventListener('click', actions.loadSample);
  nextLevel.addEventListener('click', () => {
    if (!suggestedLevel) return;
    byId('levels').querySelector<HTMLInputElement>(`[value="${suggestedLevel}"]`)?.focus();
    actions.chooseLevel(suggestedLevel);
  });
  copy.addEventListener('click', async () => {
    if (!shown) return;
    if (await writeClipboard(shown.text)) {
      flash(copy, 'Copied');
      return;
    }
    showRemoved.checked = false;
    renderText();
    editor.selectAll();
    flash(copy, 'Press ' + shortcut('C'));
  });

  return {
    renderControls(session, controls) {
      byId('controls').hidden = !controls;
      canCompare = controls?.canCompare ?? false;
      byId('showRemovedField').hidden = !canCompare;
      if (!controls) return;
      byId('outputField').hidden = !controls.outputs.length;
      renderOutputs(controls.outputs, controls.output);
      byId('levelField').hidden = !controls.level;
      if (controls.level) {
        renderLevels(LEVELS, controls.level.value);
        byId('levelHint').textContent = controls.level.hint;
      }
      byId('networkNote').hidden = !controls.needsNetwork;
      renderFineTune(session, controls);
    },
    renderResult(session, controls, result) {
      switch (result.status) {
        case 'empty':
          renderEmpty('The cleaned text shows up here as soon as you paste.', true);
          return;
        case 'wrong-type':
          renderEmpty(
            'Nothing cleaned. The source could not be read as ' + shortLabel(result.source) + '.',
            false,
          );
          return;
        case 'failed':
          renderEmpty(result.reason, false);
          return;
        case 'done': {
          const source = session.hideSecrets ? hideSecretsIn(session.text) : session.text;
          shown = { source, text: result.text };
          report.replaceChildren(...reportParts(session.text, result, session.tokenLimit));
          const at = LEVELS.findIndex(({ id }) => id === controls?.level?.value);
          const next = result.unchanged && at >= 0 ? LEVELS[at + 1] : undefined;
          suggestedLevel = next?.id ?? null;
          nextLevel.hidden = !next;
          if (next) nextLevel.textContent = 'Try ' + next.label;
          renderText();
        }
      }
    },
    showWorking() {
      report.textContent = 'Cleaning...';
      nextLevel.hidden = true;
    },
  };
}
