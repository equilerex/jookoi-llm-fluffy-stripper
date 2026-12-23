import type { Controls, SettingId, Session } from '../engine';
import { byId } from './dom';

export interface FineTuneActions {
  changeSetting(id: SettingId, value: boolean | number): void;
  changeGeneral(
    change: Partial<Pick<Session, 'keepTerms' | 'hideSecrets' | 'tokenLimit' | 'compact'>>,
  ): void;
  reset(): void;
}

const MIN_TOKENS = 50;

type Setting = Controls['settings'][number];

function createSetting(setting: Setting, actions: FineTuneActions): HTMLElement {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.dataset['setting'] = setting.id;
  if (typeof setting.defaultValue === 'boolean') {
    label.className = 'check';
    input.type = 'checkbox';
    input.addEventListener('change', () => actions.changeSetting(setting.id, input.checked));
    label.append(input, ' ' + setting.label);
  } else {
    label.className = 'setting';
    input.type = 'number';
    input.min = String(setting.min ?? 1);
    input.max = String(setting.max ?? 100);
    input.addEventListener('input', () => {
      if (input.value && input.validity.valid)
        actions.changeSetting(setting.id, Number(input.value));
    });
    label.append(setting.label + ' ', input);
  }
  return label;
}

/** Leaves the field alone while someone types in it. */
function setValue(input: HTMLInputElement, value: string): void {
  if (document.activeElement !== input) input.value = value;
}

export function createFineTune(
  actions: FineTuneActions,
): (session: Session, controls: Controls) => void {
  const host = byId('typeSettings');
  const hideSecrets = byId<HTMLInputElement>('hideSecrets');
  const compact = byId<HTMLInputElement>('compact');
  const keepTerms = byId<HTMLInputElement>('keepTerms');
  const tokenLimit = byId<HTMLInputElement>('tokenLimit');
  const reset = byId<HTMLButtonElement>('resetSettings');

  hideSecrets.addEventListener('change', () =>
    actions.changeGeneral({ hideSecrets: hideSecrets.checked }),
  );
  compact.addEventListener('change', () => actions.changeGeneral({ compact: compact.checked }));
  keepTerms.addEventListener('input', () =>
    actions.changeGeneral({
      keepTerms: keepTerms.value
        .split(',')
        .map((term) => term.trim())
        .filter(Boolean),
    }),
  );
  tokenLimit.addEventListener('input', () => {
    const value = Number(tokenLimit.value);
    if (!value) actions.changeGeneral({ tokenLimit: null });
    else if (value >= MIN_TOKENS) actions.changeGeneral({ tokenLimit: value });
  });
  reset.addEventListener('click', () => {
    byId('fineTuneTitle').focus();
    actions.reset();
  });

  let shown = '';
  return (session, controls) => {
    const key = controls.type + controls.settings.map((setting) => setting.id).join();
    if (key !== shown) {
      shown = key;
      host.replaceChildren(...controls.settings.map((s) => createSetting(s, actions)));
    }
    for (const setting of controls.settings) {
      const input = host.querySelector<HTMLInputElement>(`[data-setting="${setting.id}"]`)!;
      if (typeof setting.value === 'boolean') input.checked = setting.value;
      else setValue(input, String(setting.value));
    }
    host.hidden = !controls.settings.length;
    hideSecrets.checked = session.hideSecrets;
    compact.checked = session.compact;
    setValue(keepTerms, session.keepTerms.join(', '));
    setValue(tokenLimit, session.tokenLimit === null ? '' : String(session.tokenLimit));
    byId('tokenLimitField').hidden = !controls.showTokenLimit;
    const changed = controls.changedCount;
    byId('fineTuneTitle').textContent = 'Fine-tune' + (changed ? ` (${changed} changed)` : '');
    reset.hidden = !changed;
  };
}
