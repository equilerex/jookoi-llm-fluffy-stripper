# Architecture

Fluff Stripper shortens pasted text for an LLM. Everything runs in the browser. `npm run build` writes one self-contained `dist/index.html`, which is committed so it can be opened without a build. A push to `main` tests, builds and publishes it to GitHub Pages (`.github/workflows/pages.yml`). The README screenshot shows the demo page, retake it when the UI changes. The look is dark only and follows the JooKoi frontpage: colours in `src/style.css` copy its design tokens, fonts in `src/fonts/` (Chakra Petch, JetBrains Mono, both SIL OFL) are built into the page.

| Part | Job |
|---|---|
| `src/engine/` | Detects the type, cleans the text, holds the UI rules. Details: `src/engine/CONTEXT.md` |
| `src/app.ts` | Holds the session, runs the engine on a change, hands the result to the panels |
| `src/ui/` | Draws the Source and Output panels and reports input. No rules |
| `src/preferences.ts` | Stores output and level per type. The text and the chosen type are never stored |

## Flow

`changeText` or another session function gives a new session. `detect` finds the type. `controlsFor` says what to show, `toRequest` builds the request, `clean` returns the result. A run counter drops results of older runs.

## Source and output stay apart

The Source panel answers "what did I paste" (type). The Output panel answers "what do I want back" (format, level, fine-tune). A control belongs to exactly one of them, and a control with a single choice is not shown.

## Second app

JooKoi-frontpage-to-the-open-web shows the same tool at `/tools/stripper` with its own components. It copies `src/engine/` with `scripts/sync-stripper-engine.mjs`. Engine changes are made here, committed, then synced there. "Show removed" exists only here, because it needs CodeMirror.
