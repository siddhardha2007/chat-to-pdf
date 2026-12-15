# Chat to PDF

A fast, 100% local Chrome extension (Manifest V3) that exports **ChatGPT**, **Claude**, and **Gemini** conversations—including massive 200+ turn threads—into crisp **PDF**, **Markdown (`.md`)**, **Word (`.doc`)**, and **standalone HTML (`.html`)** files.

---

## Key Features

- **Built for Massive Chats**:
  - **Instant API Extraction** on ChatGPT (`/c/<id>`) and Claude (`/chat/<id>`): fetches the full conversation branch directly in the browser without waiting minutes for virtualized DOM scrolling.
  - **Adaptive Virtual-Scroll Fallback**: for shared links, temporary chats, Gemini, or fallback DOM mode, automatically loads older history, disables scroll-anchoring jumps, and merges virtualized DOM turns cleanly in exact order.
  - **Chunked Storage + Safe Print Rendering**: splits large payloads across `chrome.storage.local`, renders messages incrementally without freezing the browser, waits for images/fonts to settle, and avoids CSS print pagination bugs on multi-page code blocks and tables.
- **Rich Formatting Preserved**:
  - **Math & Equations**: renders LaTeX (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`) into native MathML Core without duplicating raw annotation text.
  - **Code Blocks & Tables**: strips UI copy/edit chrome while keeping language labels (`python`, `js`, etc.) and repeating table headers across PDF pages.
  - **Thinking & Artifacts/Canvas**: preserves reasoning blocks, Claude Artifacts, and ChatGPT Canvas documents—and lets you toggle them on/off before exporting.
  - **Images & Diagrams**: embeds `blob:` and protected same-origin images so they appear reliably offline and in PDFs, and keeps diagram SVGs while stripping UI icons.
- **Interactive Print & Export Studio**:
  - Edit the document title (sets the saved PDF filename).
  - Switch presets: **Modern**, **Document**, or **Compact** (cuts page count on long threads).
  - Customize paper size (`A4`, `Letter`, `Default`), margins (`Narrow`, `Normal`, `Wide`), and font size.
  - Generate an optional **Prompt Index (TOC)**, filter by role (`All`, `Assistant only`, `You only`), search/filter messages, exclude individual turns, or use **Quick Split** (`Part 1`, `Part 2`, …) for huge conversations.
- **100% Local & Privacy-First**: zero external servers, zero analytics, zero tracking. Everything runs locally inside your browser.

---

## Supported Platforms

| Platform | Domains | Extraction Method |
| :--- | :--- | :--- |
| **ChatGPT** | `chatgpt.com`, `chat.openai.com` | Instant API (`/backend-api/conversation/`) + Virtual-Scroll DOM fallback |
| **Claude** | `claude.ai` | Instant API (`/api/organizations/.../chat_conversations/`) + DOM fallback |
| **Google Gemini** | `gemini.google.com` | Adaptive DOM & Infinite-Scroll sweep |

---

## How to Download & Install

Because `manifest.json` sits at the root of this repository, you can load it directly in Chrome, Edge, Brave, or Arc with no build step required.

### Option 1: Download ZIP (Recommended for Most Users)

1. Click the green **`<> Code`** button at the top of this GitHub repository and choose **Download ZIP**.
2. Extract the downloaded `.zip` archive to a permanent folder on your computer (for example, `Documents\chat-to-pdf`).
3. Open your browser and navigate to `chrome://extensions` (or `edge://extensions` / `brave://extensions`).
4. Turn **Developer mode** **ON** (top-right toggle).
5. Click **Load unpacked** and select the extracted `chat-to-pdf` folder (the folder containing `manifest.json`).
6. *(Optional)* Click the puzzle-piece Extensions icon in your browser toolbar and **Pin** **Chat to PDF** for one-click access.

### Option 2: Clone with Git

```bash
git clone https://github.com/siddhardha2007/chat-to-pdf.git
```

Then open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the cloned `chat-to-pdf` folder.

---

## How to Use

1. Open any conversation on **ChatGPT**, **Claude**, or **Gemini**.
2. Start an export using either:
   - The **floating toolbar** on the page (`PDF`, `MD`, or `DOC` — draggable via `⋮⋮` and collapsible via `−`), **or**
   - The **Chat to PDF** extension icon in your browser toolbar (triggers PDF Studio).
3. For large chats in DOM mode, watch the progress indicator (`%` and message count); click **`✕`** at any time to stop early.
4. In the **Print & Export Studio**:
   - Adjust **Style** (`Modern` / `Document` / `Compact`), **Paper**, **Margin**, **Font**, **Range / Quick Split**, or toggle **Index**, **Thinking**, **Code**, and **Images**.
   - Click **Save as PDF** (or let **Auto-print** open the print dialog automatically), then select **Save as PDF** as the printer/destination in Chrome's print dialog.
   - Or click **Markdown**, **Word**, or **HTML** to download those formats directly.

### Tips for Very Large Chats (200+ Messages)

- Switch **Style** to **Compact** and set **Font** to `12px` or `13px` to reduce total PDF pages significantly.
- If Chrome's Print Preview feels slow on an extremely long conversation, use the **Quick Split** buttons (`Part 1`, `Part 2`, …) or export as **Markdown (`.md`)** / **HTML (`.html`)**.
- If you reload or update the extension in `chrome://extensions`, refresh any already-open ChatGPT/Claude/Gemini tabs once before exporting.

---

## Project Structure

```text
chat-to-pdf/
├── manifest.json                 # Chrome MV3 extension manifest (root for Load Unpacked)
├── package.json                  # Zero-dependency test scripts
├── LICENSE                       # MIT License
├── README.md
├── CONTRIBUTING.md
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── src/
│   ├── background/
│   │   └── service-worker.js     # Tab opener, badge updates, and action click injector
│   ├── content/
│   │   └── collector.js          # Dual-engine API + virtual-scroll DOM collector & toolbar
│   ├── lib/
│   │   └── markdown.js           # Zero-dep Markdown, LaTeX-to-MathML, and HTML-to-MD engine
│   └── studio/
│       ├── print.html            # Print & Export Studio UI
│       ├── print.css             # Studio + @media print pagination stylesheet
│       └── print.js              # Batched renderer, filters, TOC, and multi-format exporters
└── tests/
    ├── run-tests.mjs             # Manifest, syntax, Markdown unit tests, and optional Chrome E2E
    └── fixtures/                 # Self-contained HTML harnesses for headless Chrome tests
```

---

## Privacy & Permissions

Chat to PDF requests only minimal permissions in `manifest.json`:

- `activeTab` & `scripting`: inject and trigger extraction when you click the extension icon.
- `storage` & `unlimitedStorage`: temporarily pass large chunked conversations from the chat tab to the local Print Studio tab and save your Studio preferences (`preset`, `paper`, `margin`, etc.). Old export chunks are automatically pruned.
- **No `host_permissions` for external domains, no remote code, and no external network requests.**

---

## Development & Testing

Requires **Node.js 20+** (zero npm packages required).

```bash
# Validate manifest, JS syntax, and Markdown/MathML unit tests
npm test

# Also run headless Chrome/Edge end-to-end tests (250-turn virtual DOM, API mode, PDF output)
npm run test:browser
```

After making code changes, click the **Reload** icon on **Chat to PDF** in `chrome://extensions` and refresh your open chat tab.

---

## Contributing

Contributions, bug reports (especially selector updates when ChatGPT/Claude/Gemini update their UIs), and pull requests are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Released under the [MIT License](LICENSE).
