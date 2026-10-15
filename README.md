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

| Paste this | You get |
|---|---|
| **Console or error logs** | Errors, warnings and stack traces. Repeats merged into `(×N)`, library frames collapsed |
| **Test results** | Failures with details and the totals. Passing tests dropped |
| **JSON** | A few examples per long list, plus error and odd rows. Or every row as a compact table |
| **HTML** | No scripts, styles, hidden elements or noisy attributes. Repeated rows collapsed |
| **A pile of framework errors** | The likely root cause first, the follow-on errors after (Angular, React, Vue) |
| **Anything with a shape** | TypeScript interfaces from JSON, YAML, XML, CSV, or Python, Go, Java, SQL and more |
| **Minified or obfuscated JS** | Formatted, unpacked and (optionally) renamed so you can read it |
| **grep results, git diffs, YAML, CSV, prose, code** | The same idea: keep the signal, summarise the rest |

Not sure what you have? **Auto-detect** splits a mixed paste and cleans each part with the right tool.

## Quick start

```bash
npm install
npm run dev        # open the localhost URL
npm run build      # one self-contained dist/index.html, opens with a double-click
```

Paste on the left, copy from the right. **Clean my clipboard** does it in one click: it reads your clipboard, cleans it, and puts the result back.

## Extras

- **Hides secrets** (API keys, tokens, cookies, emails) before anything else happens
- **Always keep** lines that contain words you choose
- **Token budget** that tightens the result until it fits
- **Readable or minified** output, and a side-by-side diff of paste vs result

> [!NOTE]
> Everything runs locally and nothing is uploaded. The one exception is *Format / deobfuscate code*, which fetches its unpacker from a CDN when it needs it.

## Status

Early. The cleaners are heuristics tuned on sample data, so check the result before trusting it, and expect rough edges on unusual formats. Found one? Paste it into a test in `test/` and fix away.
