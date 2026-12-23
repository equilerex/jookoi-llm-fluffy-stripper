import { parsePreferences, type RememberedPreferences } from './engine';

/** Output and level per source type. The pasted text and the type choice are never stored. */
const KEY = 'fluff-preferences';

export function loadPreferences(): RememberedPreferences {
  try {
    return parsePreferences(localStorage.getItem(KEY));
  } catch {
    return {}; // storage blocked
  }
}

export function savePreferences(preferences: RememberedPreferences): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(preferences));
  } catch {
    /* storage blocked: the choice lasts until the page closes */
  }
}
