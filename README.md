<div align="center">

<h1><a href="https://equilerex.github.io/jookoi-llm-fluffy-stripper/"><img src=".github/assets/banner.svg" alt="Fluff Stripper: paste the mess, get the point. Opens the app" width="100%"></a></h1>

**Paste something long. Copy the part an LLM needs.**<br>
Web pages, logs, test runs, JSON and code, cut down in your browser.

[![Runs in the browser](https://img.shields.io/badge/runs%20in-the%20browser-3DF2FF)](#privacy)
[![Uploads: none](https://img.shields.io/badge/uploads-none-3DF2FF)](#privacy)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-3DF2FF)](LICENSE)
[![Status: early](https://img.shields.io/badge/status-early-FF3EA5)](#good-to-know)

© 2026 Joosep Kõivistik · [MIT](LICENSE) · [GitHub](https://github.com/equilerex/jookoi-llm-fluffy-stripper)

[What it cleans](#what-it-cleans) · [How much it cuts](#how-much-it-cuts) · [Privacy](#privacy) · [Run it yourself](#run-it-yourself)

<br>

<a href="https://equilerex.github.io/jookoi-llm-fluffy-stripper/">
  <img src=".github/assets/screenshot.png" alt="A recipe web page as HTML on the left, about 878 tokens. The same recipe as clean Markdown on the right, about 159 tokens, 82% smaller" width="100%">
</a>

<a href="https://equilerex.github.io/jookoi-llm-fluffy-stripper/"><img src="https://img.shields.io/badge/%E2%96%B6%20OPEN%20THE%20APP-FF3EA5?style=for-the-badge" alt="Open the app" height="56"></a>

<sub>A recipe page in, the recipe out. Click <b>Try a sample page</b> in the app to see this one.</sub>

</div>

## Why

An LLM reads every token you paste. In a web page or a long log, most of them are noise. They cost money and bury the part that matters.

## How it works

1. **Paste.** The type is detected. Wrong guess? Pick it yourself.
2. **Choose** what you want back and how short.
3. **Copy.** A line below the result says what was removed.

## What it cleans

| You paste | You get |
|---|---|
| 🌐 **HTML** | HTML, Markdown or plain text, without scripts, styles and hidden parts |
| 📝 **Markdown** | Markdown or plain text, without comments, badges and table padding |
| 🪵 **Logs** | A clean log, or the likely root cause first |
| 🧪 **Test results** | The failures and the totals |
| 📦 **JSON** | A few examples per long list, or a compact table |
| 💻 **Code** | An outline with signatures, or minified code made readable |
| 📄 **Diffs, search results, config, CSV, text** | The same thing, shorter |

- **Mixed pastes work too.** Logs with JSON in the middle are split, and each part is cleaned as its own type.
- **TypeScript interfaces** can be made from JSON, CSV, SQL and several programming languages.

## How much it cuts

| Level | What goes |
|---|---|
| **Light** | Only noise, such as scripts, timestamps and blank lines |
| **Normal** | Repeats and routine lines too. A marker says how many |
| **Hard** | Less important content too |

Average size cut on real project files:

| Files | Light | Normal | Hard |
|---|---:|---:|---:|
| Search results | 4% | 92% | 99% |
| JSON | 10% | 49% | 73% |
| TypeScript | 1% | 21% | 22% |
| Markdown articles | 1% | 2% | 38% |

> [!TIP]
> Well-written prose barely shrinks at Normal, because every sentence stays. Use **Hard** for that.

### Fine-tune

- 🔒 **Hide secrets:** API keys, tokens and emails are replaced. On by default.
- 📌 **Always keep** text that contains words you choose.
- 📏 **Fit within** a token limit.
- 👀 **Show removed** marks everything that was cut.

## Privacy

**Your text never leaves the browser.** No server, no account, no tracking.

> [!NOTE]
> One output uses the network. **Formatted** downloads an unpacker when the code is packed. Your text is not sent.

## Good to know

- ⚠️ **Early version.** The cleaning follows rules, not understanding. Check the result before you rely on it.
- ⚠️ **Hiding secrets is a safety net.** It finds common patterns, not every secret.
- 💡 **Token counts are estimates.** Each model counts a little differently.

## Run it yourself

**Without installing anything:** download [`dist/index.html`](dist/index.html) and double-click it. The whole app is that one file.

**From source**, with [Node.js](https://nodejs.org/) 24:

```bash
npm install
npm run dev      # open the localhost URL
npm test
npm run build    # writes dist/index.html
```

<details>
<summary><b>Working on the code</b></summary>

- [Architecture](_architecture/ARCHITECTURE.md): how the parts fit together.
- [Engine rules](src/engine/CONTEXT.md): what the cleaners promise, and how to add a type.
- **Something cleaned badly?** Add the paste to `test/samples/` as `<type>-<what>.<ext>`. The tests pick it up.

</details>
