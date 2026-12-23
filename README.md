<p align="center">
  <img src=".github/assets/banner.svg" alt="Fluff Stripper: paste the mess, get the point" width="100%">
</p>

<p align="center">
  <b>Console dumps, test runs, giant JSON, messy HTML: cut to what an LLM actually needs.</b>
</p>

<p align="center">
  <img alt="Runs in the browser" src="https://img.shields.io/badge/runs-in%20the%20browser-6366F1?style=flat-square">
  <img alt="No server" src="https://img.shields.io/badge/server-none-EC4899?style=flat-square">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-Vite-6366F1?style=flat-square">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-it-cleans">What it cleans</a> ·
  <a href="#why">Why</a>
</p>

---

## Why

LLMs read every token you paste. A 2,000-line console log hides the three lines that matter, costs real money, and dilutes the model's attention. Trimming it by hand is tedious, so this does it for you, in your browser, in one paste.

## See it work

```text
[HMR] connected                                   Uncaught TypeError: Cannot read properties
[HMR] connected                          →        of undefined (reading 'name')
... 40 more ...                                       at UserCard (user-card.ts:42)
Uncaught TypeError: Cannot read properties of         at [2 library frames collapsed]
  undefined (reading 'name')                      Failed to load resource: 404 (×2)
    at UserCard (user-card.ts:42)                 [stripped: 41 other lines, 1 duplicate]
    at renderWithHooks (react-dom.js:100)
    ... 12 library frames ...
Failed to load resource: 404
Failed to load resource: 404
```

<sub>Illustrative. Real output depends on what you paste.</sub>

## What it cleans

| Paste this | Get |
|---|---|
| **HTML** | HTML, Markdown or plain text, without scripts, styles, hidden elements and noisy attributes |
| **Markdown** | Markdown or plain text, without comments, badges and table padding |
| **Console or error logs** | A clean log, or the likely root cause first (Angular, React, Vue) |
| **Test results** | Failures with details, and the totals |
| **JSON** | JSON with a few examples per long list, or a compact table |
| **Code** | An outline with signatures, or formatted and unpacked if it was minified |
| **Git diff, search results, YAML/TOML/INI, CSV, plain text** | The same thing, shorter |
| **Anything with a shape** | TypeScript interfaces from JSON, YAML, XML, CSV, or Python, Go, Java, SQL and more |

The type is detected. A paste that mixes logs, JSON and code is split, and each part is cleaned as its own type. If the guess is wrong, pick the type yourself.

## How much it removes

| Level | Rule |
|---|---|
| **Light** | Only noise goes, such as scripts, timestamps and blank lines. No content is lost |
| **Normal** | Light, plus repeats and routine lines are collapsed. What was cut leaves a marker with a count |
| **Hard** | Normal, plus less important content goes |

Prose and small diffs barely shrink at Normal, because every different sentence and changed line stays. Use Hard for those. The line under the control says what a level does for the current type.

## Quick start

```bash
npm install
npm run dev        # open the localhost URL
npm run build      # one self-contained dist/index.html, opens with a double-click
npm test
```

Paste on the left, copy from the right.

## Extras

- **Show removed** marks everything that was cut
- **Fine-tune** hides secrets (API keys, tokens, cookies, emails, on by default), always keeps text with words you choose, and fits the result within a token limit

> [!NOTE]
> Everything runs locally and nothing is uploaded. The one exception: the *Formatted* output of packed code downloads an unpacker from a CDN. Your text is not sent.

## Status

Early. The cleaners are heuristics tuned on sample data, so check the result before trusting it, and expect rough edges on unusual formats. Found one? Add the paste to `test/samples/` as `<type>-<what>.<ext>`, the tests pick it up.
