import {
  changeGeneral,
  changeSetting,
  changeText,
  chooseLevel,
  chooseOutput,
  chooseType,
  clean,
  controlsFor,
  createSession,
  detect,
  resetFineTune,
  toRequest,
  type CleanResult,
  type Controls,
  type Detection,
  type Session,
} from './engine';
import { loadPreferences, savePreferences } from './preferences';
import { createOutputPanel } from './ui/output-panel';
import { createSourcePanel } from './ui/source-panel';

const TYPING_DELAY_MS = 200;
const WORKING_AFTER_MS = 300;
/** Longer texts keep the browser busy, so "Cleaning..." is drawn before the work starts. */
const LONG_TEXT = 300_000;

const SAMPLE_LOG = `[HMR] connected
[HMR] connected
10:41:02 INFO  route changed to /orders
Uncaught TypeError: Cannot read properties of undefined (reading 'name')
    at UserCard (http://localhost:4200/src/user-card.ts:42:13)
    at renderWithHooks (http://localhost:4200/node_modules/react-dom/index.js:100:1)
10:41:03 INFO  request sent, Authorization: Bearer example-8f2k-example
Failed to load resource: the server responded with a status of 404 ()
Failed to load resource: the server responded with a status of 404 ()
10:41:04 INFO  heartbeat
10:41:05 INFO  heartbeat
10:41:06 INFO  heartbeat
10:41:07 INFO  heartbeat
10:41:08 INFO  heartbeat
`;

const nextFrame = () => new Promise((resolve) => setTimeout(resolve, 30));

/** Holds the session, runs the engine when it changes, and hands the result to both panels. */
export function startApp(): void {
  let session: Session = createSession(loadPreferences());
  let detection: Detection | null = null;
  let result: CleanResult = { status: 'empty' };
  let run = 0;
  let timer: number | undefined;

  const controls = (): Controls | null =>
    detection && result.status !== 'wrong-type' ? controlsFor(session, detection) : null;

  function render(): void {
    source.render(session, detection, result);
    output.renderControls(session, controls());
  }

  async function update(): Promise<void> {
    window.clearTimeout(timer);
    const mine = ++run;
    if (!detection) {
      result = { status: 'empty' };
    } else {
      const working = window.setTimeout(() => output.showWorking(), WORKING_AFTER_MS);
      if (session.text.length > LONG_TEXT) {
        output.showWorking();
        await nextFrame();
      }
      const next = mine === run ? await clean(toRequest(session, detection)) : null;
      window.clearTimeout(working);
      if (mine !== run || !next) return; // a newer change is being handled
      result = next;
    }
    render();
    output.renderResult(session, controls(), result);
  }

  /** `delay` is for changes that come one key at a time. */
  function change(next: Session, delay = 0): void {
    session = next;
    savePreferences(session.preferences);
    window.clearTimeout(timer);
    if (delay) {
      timer = window.setTimeout(() => void update(), delay);
      return;
    }
    if (result.status === 'wrong-type') result = { status: 'empty' };
    render();
    void update();
  }

  const type = () => (detection ? controlsFor(session, detection).type : null);

  const source = createSourcePanel({
    changeText(text) {
      const isPaste = Math.abs(text.length - session.text.length) > 1;
      const next = changeText(session, text);
      const apply = () => {
        detection = text.trim() ? detect(text) : null;
        change(session);
      };
      session = next;
      window.clearTimeout(timer);
      if (isPaste || !text.trim()) apply();
      else timer = window.setTimeout(apply, TYPING_DELAY_MS);
    },
    chooseType: (choice) => change(chooseType(session, choice)),
  });

  const output = createOutputPanel({
    chooseOutput(id) {
      const current = type();
      if (current && current !== 'mixed') change(chooseOutput(session, current, id));
    },
    chooseLevel(level) {
      const current = type();
      if (current) change(chooseLevel(session, current, level));
    },
    changeSetting(id, value) {
      const current = type();
      if (current && current !== 'mixed') change(changeSetting(session, current, id, value));
    },
    changeGeneral: (part) =>
      change(changeGeneral(session, part), part.keepTerms || part.tokenLimit ? TYPING_DELAY_MS : 0),
    reset() {
      const current = type();
      if (current) change(resetFineTune(session, current));
    },
    loadSample() {
      source.editor.set(SAMPLE_LOG);
      source.editor.focus();
    },
  });

  render();
  output.renderResult(session, null, result);
}
