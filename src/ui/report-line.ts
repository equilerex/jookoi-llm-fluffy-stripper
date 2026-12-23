import type { ReportPart } from '../engine';

export function renderReport(host: HTMLElement, parts: ReportPart[]): void {
  host.replaceChildren(
    ...parts.map(({ text, kind }) => {
      const element = document.createElement('span');
      element.className = kind;
      element.textContent = text;
      return element;
    }),
  );
}
