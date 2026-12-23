import {
  autoLabel,
  estimateTokens,
  shortLabel,
  SOURCE_TYPES,
  wrongTypeNotice,
  type CleanResult,
  type Detection,
  type Session,
  type SourceTypeId,
} from '../engine';
import { byId, shortcut } from './dom';
import { createEditor, type Editor } from './editor';

export interface SourceActions {
  changeText(text: string): void;
  chooseType(type: SourceTypeId | 'auto'): void;
}

export interface SourcePanel {
  editor: Editor;
  render(session: Session, detection: Detection | null, result: CleanResult | null): void;
}

export function createSourcePanel(actions: SourceActions): SourcePanel {
  const type = byId<HTMLSelectElement>('type');
  const other = byId<HTMLButtonElement>('otherType');
  const message = byId('sourceMessage');
  let otherType: SourceTypeId | null = null;

  const auto = new Option('Auto', 'auto');
  type.append(auto, ...SOURCE_TYPES.map(({ id, label }) => new Option(label, id)));

  const say = (text: string) => {
    message.textContent = text;
    message.hidden = !text;
  };
  const editor = createEditor(byId('sourceEditor'), {
    label: 'Source text',
    hint: 'Paste logs, HTML, markdown, JSON, code, a diff...',
    onChange(text) {
      say('');
      actions.changeText(text);
    },
  });

  type.addEventListener('change', () => actions.chooseType(type.value as SourceTypeId | 'auto'));
  other.addEventListener('click', () => {
    if (otherType) actions.chooseType(otherType);
    type.focus();
  });
  byId('fixType').addEventListener('click', () => {
    actions.chooseType('auto');
    type.focus();
  });
  byId('clear').addEventListener('click', () => {
    editor.set('');
    say('');
    editor.focus();
  });
  byId('paste').addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) editor.set(text);
      else say('The clipboard holds no text.');
    } catch {
      // Not allowed or not supported. The keyboard always works.
      editor.selectAll();
      say(
        'The browser does not allow reading the clipboard. Press ' + shortcut('V') + ' to paste.',
      );
    }
  });

  return {
    editor,
    render(session, detection, result) {
      const { text } = session;
      auto.textContent = autoLabel(detection);
      type.value = session.typeChoice;
      byId('sourceSize').textContent = text.trim()
        ? '~' + estimateTokens(text).toLocaleString() + ' tokens'
        : '';
      byId<HTMLButtonElement>('clear').disabled = !text;

      otherType = (session.typeChoice === 'auto' && detection?.runnerUp) || null;
      other.hidden = !otherType;
      if (otherType) other.textContent = 'Or read it as ' + shortLabel(otherType);

      const wrong = result?.status === 'wrong-type' ? result : null;
      byId('wrongType').hidden = !wrong;
      if (wrong) {
        const { message, fix } = wrongTypeNotice(wrong);
        byId('wrongTypeText').textContent = message;
        byId('fixType').textContent = fix;
      }
    },
  };
}
