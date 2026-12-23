import { describe, expect, it } from 'vitest';
import {
  changeGeneral,
  changeSetting,
  changeText,
  chooseLevel,
  chooseOutput,
  chooseType,
  controlsFor,
  createSession,
  detect,
  isNewPaste,
  toRequest,
} from '../src/engine';

const HTML = '<div class="a"><p>Hello there</p><p>Second line of text</p></div>';
const CODE = 'import a from "a";\nexport const b = 1;\nfunction c() {\n  return b;\n}\n';
const JSON_TEXT = '{"id": 1, "name": "x"}';

describe('source type choice', () => {
  it('goes back to Auto for a new paste and after Clear', () => {
    const chosen = chooseType(changeText(createSession(), HTML), 'markdown');
    expect(changeText(chosen, JSON_TEXT).typeChoice).toBe('auto');
    expect(changeText(chosen, '').typeChoice).toBe('auto');
  });
  it('survives an edit, and a type picked before the first paste', () => {
    const chosen = chooseType(changeText(createSession(), HTML), 'markdown');
    expect(changeText(chosen, HTML.replace('Hello', 'Hi')).typeChoice).toBe('markdown');
    expect(changeText(chooseType(createSession(), 'json'), HTML).typeChoice).toBe('json');
  });
  it('tells an edit from a new paste', () => {
    expect(isNewPaste(HTML, HTML + ' more')).toBe(false);
    expect(isNewPaste(HTML, CODE)).toBe(true);
    expect(isNewPaste('', HTML)).toBe(false);
  });
});

describe('controls', () => {
  const controls = (session: ReturnType<typeof createSession>) =>
    controlsFor(session, detect(session.text));

  it('shows only what belongs to the detected type', () => {
    const html = controls(changeText(createSession(), HTML));
    expect(html.type).toBe('html');
    expect(html.outputs.map((o) => o.id)).toEqual(['html', 'markdown', 'text']);
    expect(html.settings.map((s) => s.id)).toEqual(['mainOnly', 'keepClasses']);
    expect(controls(changeText(createSession(), JSON_TEXT)).settings.map((s) => s.id)).toEqual([
      'examples',
    ]);
  });
  it('hides levels and token limit for a conversion', () => {
    const session = chooseOutput(changeText(createSession(), CODE), 'code', 'interfaces');
    expect(controls(session)).toMatchObject({ level: null, showTokenLimit: false });
  });
  it('hides a choice of one', () => {
    const diff = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n';
    expect(controls(changeText(createSession(), diff)).outputs).toEqual([]);
  });
  it('counts fine-tune changes', () => {
    let session = changeText(createSession(), HTML);
    expect(controls(session).changedCount).toBe(0);
    session = changeSetting(session, 'html', 'keepClasses', true);
    session = changeGeneral(session, { hideSecrets: false });
    expect(controls(session).changedCount).toBe(2);
  });
});

describe('remembering', () => {
  it('keeps output and level per type', () => {
    let session = changeText(createSession(), HTML);
    session = chooseLevel(chooseOutput(session, 'html', 'text'), 'html', 'hard');
    session = changeText(session, JSON_TEXT);
    expect(toRequest(session, detect(session.text))).toMatchObject({ level: 'normal' });
    session = changeText(session, HTML);
    expect(toRequest(session, detect(session.text))).toMatchObject({
      output: 'text',
      level: 'hard',
    });
    expect(createSession(session.preferences).typeChoice).toBe('auto');
  });
});
