/** An element of index.html. A missing one is a programming error, so it throws. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error('Missing element #' + id);
  return element as T;
}

/** Shows a short text on a button and puts its label back. */
export function flash(button: HTMLButtonElement, message: string): void {
  const label = button.dataset['label'] ?? (button.dataset['label'] = button.textContent ?? '');
  button.textContent = message;
  window.setTimeout(() => {
    button.textContent = label;
  }, 1500);
}

/** `Ctrl+V` or `⌘V`. */
export const shortcut = (key: string): string =>
  (/Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl+') + key;

export interface Choice<Id extends string> {
  id: Id;
  label: string;
}

/** A radio group shown as joined buttons. Rebuilt only when the choices change, so focus stays. */
export function createSegments<Id extends string>(
  host: HTMLElement,
  name: string,
  onChoose: (id: Id) => void,
): (choices: Choice<Id>[], value: Id | null) => void {
  let shown = '';
  return (choices, value) => {
    const key = JSON.stringify(choices);
    if (key !== shown) {
      shown = key;
      host.replaceChildren(
        ...choices.map(({ id, label }) => {
          const input = document.createElement('input');
          input.type = 'radio';
          input.name = name;
          input.value = id;
          input.addEventListener('change', () => onChoose(id));
          const element = document.createElement('label');
          element.append(input, label);
          return element;
        }),
      );
    }
    host.querySelectorAll('input').forEach((input) => {
      input.checked = input.value === value;
    });
  };
}
