# engine

Framework-free TypeScript. Text in, shorter text out. It imports nothing from the UI, because the frontpage repo carries a synced copy of this folder.

## Rules

- `clean()` never throws and never returns the input silently. The result is `done`, `empty`, `wrong-type` or `failed`, and an untouched text has `unchanged: true`.
- UI rules (what is visible, what resets, what is remembered) are pure functions in `session.ts`. Sentences shown to people are in `wording.ts`. Keep both out of the UI code, or the two apps drift apart.
- Levels: Light removes only noise and keeps every word. Normal collapses repeats and leaves a marker with a count. Hard also drops less important content.
- Every removal is counted under a singular noun ("blank line"), `wording.ts` makes the plural.
- HTML needs `DOMParser`, so `clean()` runs in a browser or jsdom. Importing the engine does not need a DOM, and prerendering relies on that.
- Hidden secrets become `<redacted:kind>` before cleaning. A cleaner that parses markup has to escape that marker first, or the parser drops it as a tag.
- The demo page is in `sample.ts`. `loadSample` shows it as Markdown without changing what is remembered for HTML.
- The only network calls are the unpackers in `tools/deobfuscate.ts`. An output that uses them sets `needsNetwork`.

## Add a source type

1. Add its id to `SourceTypeId` in `contract.ts`.
2. Add `sources/<type>.ts` with label, detection score, outputs, settings and level hints, and list it in `sources/registry.ts`.
3. Put the cleaner in `compressors/`.
4. Add samples as `test/samples/<type>-<what>.<ext>`. The tests pick them up by name.
