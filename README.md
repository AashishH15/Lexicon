<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="media/lexicon-logo-type-readme-dark.png" />
    <img src="media/lexicon-logo-type.png" alt="Lexicon" width="320" />
  </picture>
</p>

<p align="center">
  <strong>A local-first writing assistant for clearer drafts.</strong><br />
  Proofread, rewrite, format, and export your work with local processing by default.
</p>

<p align="center">
  <a href="https://lexicon-writer.pages.dev/">Website</a>
  &nbsp;&middot;&nbsp;
  <a href="https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.10">Download pre-release</a>
  &nbsp;&middot;&nbsp;
  <a href="https://github.com/AashishH15/Lexicon/issues/new/choose">Report an issue</a>
  &nbsp;&middot;&nbsp;
  <a href="https://discord.gg/nDCedWH3SV">Discord</a>
</p>

<p align="center">
  <a href="https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.10"><img src="https://img.shields.io/github/v/release/AashishH15/Lexicon?include_prereleases&amp;display_name=tag&amp;label=pre-release" alt="Pre-release" /></a>
  <a href="https://github.com/AashishH15/Lexicon/releases/latest"><img src="https://img.shields.io/github/v/release/AashishH15/Lexicon?display_name=tag&amp;label=stable" alt="Latest stable release" /></a>
  <a href="https://github.com/AashishH15/Lexicon/releases"><img src="https://img.shields.io/github/downloads/AashishH15/Lexicon/total" alt="Total Downloads" /></a>
  <a href="https://github.com/AashishH15/Lexicon/blob/master/LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License" /></a>
  <a href="#download"><img src="https://img.shields.io/badge/supported%20OS-Windows%20%7C%20macOS%20%7C%20Linux-4c8bf5" alt="Supported OS: Windows, macOS, and Linux" /></a>
</p>

<p align="center">
  <a href="https://www.youtube.com/watch?v=ayBduYJZIMU" target="_blank">
    <img src="media/Lexicon-demo.gif" alt="Lexicon editor tour" />
  </a>
  <br />
  <sub>🍿 <em>Click the GIF above or <a href="https://www.youtube.com/watch?v=ayBduYJZIMU">watch the full project launch video on YouTube</a> (with audio)</em></sub>
</p>

Lexicon is a distraction-free rich-text editor with inline proofreading,
local-first AI writing tools, and a review panel for suggestions. It is designed
to feel calm, private, and useful without requiring an account or a Lexicon
cloud writing service.

## Download

Download the installer for your device from the
[v0.11.0-beta.10 pre-release](https://github.com/AashishH15/Lexicon/releases/tag/v0.11.0-beta.10)
(recommended — includes newer security fixes). The latest stable release is
[v0.10.3](https://github.com/AashishH15/Lexicon/releases/latest).

### Windows

- **x64** - most modern Intel and AMD PCs
- **ARM64** - Windows ARM devices
- **x86** - older 32-bit Windows systems

The Windows installer bundles the app backend and its runtime. You do not need
Python, Node.js, or Java to use the installed application.

Windows builds are not yet Authenticode code-signed. That can trigger
**SmartScreen** and occasional **antivirus false positives** (Windows Defender,
AVG, and similar). Lexicon is open source and MIT-licensed; only download
installers from this repository’s
[Releases](https://github.com/AashishH15/Lexicon/releases) page.

**SmartScreen (“Windows protected your PC”):**

1. Click **More info**
2. Click **Run anyway**

**Antivirus quarantine / “malicious code” warnings:** these are usually
reputation heuristics on new or unsigned indie installers, not a confirmed
infection. If Defender or another AV blocks the file, restore/allow it from
quarantine after you have confirmed the download came from the GitHub Releases
URL above. If you are unsure, compare the release asset name with the build
you intended to download before allowing it.

### macOS

- **Apple Silicon / arm64** - M-series Macs
- **Intel / x64** - Intel Macs

The macOS build is currently pre-release (**unsigned**). Gatekeeper may block
launch or prevent the background engine from spawning because the app is not
notarized by Apple. That is an unsigned-developer warning, not a claim that the
build contains malware. Only download builds from this repository’s releases
page.

If Gatekeeper blocks Lexicon:

- **GUI:** Control-click (right-click) `Lexicon.app` → **Open** → **Open**
- **System Settings:** **Privacy & Security** → **Open Anyway**
  ([Apple’s guide](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unidentified-developer-mh40616/mac))
- **Terminal:** `xattr -cr /Applications/Lexicon.app` to clear the download
  quarantine flag


### Linux

- **DEB (`.deb`)** - Debian, Ubuntu, Linux Mint, Pop!_OS, etc.
- **Flatpak (`.flatpak`)** - Fedora, Arch, openSUSE, and other x86_64
  distributions with [Flatpak](https://flatpak.org/setup/) installed

To install the Flatpak build, download the `.flatpak` file and run:

```bash
flatpak install --user Lexicon_<version>_x86_64.flatpak
```

On first install, Flatpak downloads the GNOME runtime that Lexicon uses from
Flathub, and adds the Flathub remote if it is missing. The Flatpak build keeps models and the user
dictionary in `~/.local/share/Lexicon`, the same folder as the `.deb` build.
The Flatpak build is not on Flathub, does not update itself, and does not
register Lexicon to start at login.

## First launch

1. Open Lexicon and choose whether to download a local AI model.
2. Choose **Light** (MiniCPM5-1B, about 1.15 GB), **Standard** (Qwen3.5-4B,
   about 3.01 GB), or **Quality** (Qwen3.8-27B, about 16.5 GB).
3. Wait for the download progress to finish. The model is stored in your local
   app data and does not need to be downloaded again after a restart.
4. The first AI action may briefly warm up the local model. Proofread uses the
   separate LanguageTool engine and does not require the AI model.
5. On Windows x64, you can later download an optional CUDA or Vulkan GPU pack
   from Settings → Hardware. Those packs come from GitHub and are verified
   with a pinned SHA-256 checksum before unpacking. Document text is not sent.

The editor and proofreading tools work without downloading an AI model. The AI
tools can also use an existing Ollama or LM Studio server when one is
available. The default LM Studio server uses `http://localhost:1234`. If LM
Studio serves on the local network or another host, enter the address displayed
in LM Studio under Settings → Lex's Engine → Advanced; text and prompts sent
there are handled by that server. LM Studio must also have a model loaded
before Lexicon can use the server.

## Updates

Lexicon checks for new releases when it starts and provides **Check for
updates** in Settings. Updates install over the app while keeping downloaded
models and other app data in the user profile, so models do not need to be
downloaded again after an update. Packaged builds enable operating-system
startup by default and may run in the system tray while checking for updates.
After initial setup, an operating-system startup disable is respected.

The Linux Flatpak build does not check for updates. To update it, download the
newest `.flatpak` file from the releases page and install it with the same
`flatpak install --user` command. The installed app and its data stay in place.

## What Lexicon includes

### Writing workspace

- Rich-text editing with headings, lists, tasks, links, images, code blocks,
  tables, blockquotes, alignment, highlights, and typography rules
- Inline and block LaTeX math with a live preview editor
- Slash commands with keyboard navigation
- Resizable side panels that collapse on narrow windows, Focus Mode, drag
  handles, and local auto-save
- Appearance settings for font size, line spacing, editor page width, and
  interface zoom (Auto, or Manual from 50% to 300%)
- Language and customizable keyboard shortcut settings
- Personal dictionary for words that should not be flagged
- Document history keeps up to 25 entries, with at most 20 locked
- Large drafts and history overflow into IndexedDB when localStorage is full

### Proofreading and review

- Local LanguageTool proofreading with inline grammar and spelling squiggles
- Clickable suggestion cards that stay synchronized with the editor
- Apply, dismiss, accept all, and dismiss all actions
- Dismissed suggestions remain dismissed across re-checks
- Tone detection and a clarity/readability score
- Deep Proofread runs LanguageTool first, then a local-model clarity pass on
  supported builds

### Local AI tools

With a downloaded local model on supported builds, Lexicon provides:

- Rewrite and Concise
- Friendly, Professional, Academic, Formal, Casual, Playful, Empathetic,
  Persuasive, and Humorous tone tools
- Summary, Key Points, List, and Table transforms
- Continue ghost suggestions and Expand elaboration
- Express in English for short multilingual phrasing (Standard or Quality)
- Whole-document transforms with chunk progress for longer drafts
- Settings → Hardware for GPU detection, VRAM offload, and optional Windows
  CUDA or Vulkan packs
- A download dock that tracks model and GPU-pack progress after Settings closes
- Engine status in the top bar, plus a 5-minute idle unload of the local model

On supported builds, local AI transforms run through the included llama.cpp
backend. Apple Silicon uses Metal. Windows x64 can use CUDA or Vulkan after
you install the matching pack. Ollama and LM Studio are optional alternatives;
a network server you configure may receive the text and prompt sent for a
transform. Changing the LM Studio URL clears a saved API token unless you
enter a replacement in the same save.

Self-published scores for LanguageTool and the local model tiers on a
1,050-sentence grammar and fluency corpus are on the
[benchmark page](https://lexicon-writer.pages.dev/benchmark.html). Those
figures describe that suite only.

### Browser extensions

- Companion extensions for Chrome and Firefox proofread supported text fields
  through the desktop app on the same device. Google Docs is not supported.
- Download the Chrome `.zip` from GitHub Releases and load it unpacked.
- Chrome receives a scoped token from `POST /auth/handshake` for the pinned
  Chrome extension origin
- Firefox 142 or later is required. Firefox never receives a handshake token.
  Pair it with a one-time code from Settings → Browser extensions, then enter
  that code in the Firefox popup
- The Firefox `.xpi` from GitHub Releases is unsigned. Install it as a
  temporary add-on. It stays active until you close Firefox.
- Deep Proofread, Express in English, structure tools, pause, per-site disable,
  dictionary sync, and `Alt+Shift+L` are available in the extension
- The desktop app must keep running. The main window can stay closed.

### Import and export

- Import `.docx`, `.txt`, `.md`, `.markdown`, `.html`, and `.htm` files
- Export HTML, plain text, Markdown, PDF, EPUB, or DOCX
- PDF export produces a clean manuscript-style document with app chrome and
  proofreading marks removed. On Windows, Lexicon opens a preview before
  saving through WebView2's native PDF renderer, with browser-generated
  headers and footers disabled. On macOS and Linux, turn off "Headers and
  footers" in the system print preview. A rasterizing PDF printer cannot
  preserve text selection.

## Privacy and local data

Lexicon is local-first:

- Your writing is processed locally by default and is not sent to a Lexicon
  cloud service.
- Updates, model downloads, and any Ollama, LM Studio, or LanguageTool endpoint
  that you configure are separate network paths. Those endpoints may receive
  the text and prompt sent to them.
- Documents are auto-saved locally. Small drafts stay in WebView localStorage.
  Large drafts and history overflow into IndexedDB.
- A downloaded local model can run the Local Assistant (Lex) on your device
  for opt-in rewriting, tone adjustments, and summaries on supported builds.
  A configured external AI server may process those requests instead.
- Downloaded models remain in your platform's Lexicon app-data directory.
- A user-triggered model download connects to Hugging Face or its CDN only to
  retrieve the selected model file.
- A user-triggered CUDA or Vulkan pack download connects to
  `github.com/abetlen/llama-cpp-python/releases`. On Windows, a CUDA pack may
  also download a companion runtime zip from
  `github.com/ggml-org/llama.cpp/releases` when local CUDA DLLs are missing.
  Lexicon verifies a pinned SHA-256 checksum before unpacking. Document text
  is not sent with those downloads.
- Settings → Hardware reads local GPU and CPU diagnostics and shows them in
  the app. Lexicon does not send hardware inventories, GPU metrics, or
  acceleration preferences off the device.
- Ollama and LM Studio availability/model checks contact the configured server.
- LM Studio's API token, when used, is stored locally in `ai_prefs.json` and
  sent to the configured LM Studio server for authentication. Changing the
  LM Studio URL clears the saved token unless you supply a replacement.
- A non-loopback HTTP LM Studio URL uses unencrypted transport and can
  expose writing or a saved API token to parties able to monitor that
  connection.
- Local app storage is not an encrypted backup. Protect your OS account and
  review which folders your backup or synchronization tools include.
- Protected sidecar endpoints require an ephemeral session bearer token.
  In the desktop app, the Tauri shell generates the token, injects
  `LEXICON_AUTH_TOKEN` into the sidecar, and the UI retrieves it through local
  IPC `get_auth_token`. Packaged builds do not use the HTTP handshake for the
  desktop UI. The sidecar writes the token file in user app data for local
  and CLI coordination and for non-Tauri development runs. The file is
  owner-only on macOS and Linux, and uses a current-user DACL on Windows.
- Chrome obtains a scoped extension-only token from `POST /auth/handshake`
  for the pinned Chrome extension origin. Local development origins can
  handshake only when `LEXICON_DEV_ORIGINS=1`. Packaged builds reject those
  origins. Firefox never receives a token from `/auth/handshake`; it pairs
  with a one-time desktop code through `POST /auth/pair`.
- Public probes `/health` and `/extension/ping` stay open.
- Loopback HTTP (`127.0.0.1:18000` in packaged builds and `127.0.0.1:8000` in
  development) remains plaintext. It is not a hard boundary against untrusted
  same-device software, including Origin spoofing or a same-user read of the
  token file. Do not run untrusted local software.
- Remote images in documents may be fetched when displayed or reopened.
  HTML and PDF export sanitize document HTML and strip remote CSS imports and
  remote CSS URLs. User-triggered clipboard copies and DOCX/EPUB exports can
  also expose content or metadata to the OS, file recipients, or other
  providers.

## Developer setup

The packaged desktop app is the recommended experience for regular users. To
run the project from source, you need Python 3, Node.js with npm, and Java 17
or later. The packaged application includes its own Java runtime.

The development backend starts the official LanguageTool 6.8 HTTP server on
the loopback interface. The first run of either quick-start script downloads
the official standalone artifact from Maven Central, verifies its SHA-256
checksum, and extracts it to:

```text
backend/lt/LanguageTool-6.8/languagetool-server.jar
```

You can also install the engine manually from the project root:

```bash
python backend/install_languagetool.py
```

The engine is built from the
[LanguageTool 6.8 source](https://github.com/languagetool-org/languagetool/tree/v6.8)
and its standalone distribution includes LanguageTool's notices and license.
Lexicon communicates with the Java HTTP server directly; it does not use or
install a Python LanguageTool wrapper.

If the engine is stored elsewhere, set `LEXICON_LT_DIR` to the directory that
contains `languagetool-server.jar` before starting the backend.

### Quick start

From the project root:

```bash
# macOS / Linux
./start.sh
```

```bat
REM Windows
.\start.bat
```

These scripts create the backend environment when needed, install
dependencies, and start the local frontend and backend. Open
<http://localhost:5173> in your browser.

### Manual setup

Backend:

```bash
cd backend
python -m venv venv
```

Activate the environment, then install the dependencies:

```bash
# Windows
venv\Scripts\activate

# macOS / Linux
source venv/bin/activate

pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

In a second terminal:

```bash
cd frontend
npm ci
npm run dev
```

The development frontend runs at <http://localhost:5173> and the backend API
runs at <http://localhost:8000>. The start scripts set `LEXICON_DEV_ORIGINS=1`
so the local Vite origin can obtain a desktop token from `POST /auth/handshake`.
Protected endpoints still require `Authorization: Bearer <token>`.

### PDF export verification

The automated frontend tests verify the semantic print document and its
cleanup lifecycle. A Windows WebView2 smoke check is also required because the
native renderer creates the final PDF text layer:

1. Add normal text, a heading, a link, an image, and a word with a proofreading
   suggestion.
2. Export a PDF with a print theme and custom CSS. Confirm that the Lexicon
   PDF preview opens and that the document is visible and selectable.
3. Click **Save PDF**, choose a save location, then reopen the PDF and confirm
   that body text, the flagged word, and the link can be selected and copied,
   and that the Lexicon preview toolbar is absent.
4. Repeat once without a theme after a themed export. Confirm that the first
   theme does not carry over.
5. Confirm that the PDF does not contain the browser date, document title,
   source URL, or automatic page-number footer. Header and footer content
   supplied by the selected document CSS may remain.

Third-party PDF printers may rasterize pages. If they do, text selection is
controlled by that printer and cannot be guaranteed by Lexicon.

### LanguageTool verification

After the backend starts, obtain a development token, then send a
proofreading request. The handshake works only when `LEXICON_DEV_ORIGINS=1`
is set, which the start scripts do:

```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:8000/auth/handshake \
  -H "Origin: http://localhost:5173" \
  | python -c "import sys,json; print(json.load(sys.stdin)['token'])")

curl -X POST http://127.0.0.1:8000/grammar/check \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $TOKEN" \
  -d '{"text":"Their going to there house.","language":"en-US"}'
```

The response must contain `matches` with offsets, messages, replacement
values, and rule IDs. Repeat the request after testing a multiline sentence,
an emoji before an error, another language, and a word in the ignored-word
list. To verify unload and restart, run:

```bash
curl -X POST http://127.0.0.1:8000/languagetool/unload \
  -H "Authorization: Bearer $TOKEN"
```

Then send another proofreading request. The backend must start one new
LanguageTool server and return the same response shape. A missing Java runtime
or engine returns HTTP 503 with an actionable error instead of HTTP 500.

## Platform and release status

The release workflow builds desktop installers for Windows (x86, x64, ARM64),
macOS (Intel and Apple Silicon), and Linux x64 (`.deb` and `.flatpak`). Builds are triggered
from version tags and attached to published GitHub release artifacts.

## Technology

- React, Vite, Tailwind CSS, and TipTap
- FastAPI and Uvicorn
- LanguageTool for rule-based proofreading
- llama.cpp and downloaded quantized GGUF models for local AI on supported builds
- Tauri for the cross-platform desktop shell

## Acknowledgements

Lexicon is built with:

- [TipTap](https://tiptap.dev/) and [ProseMirror](https://prosemirror.net/)
- [KaTeX](https://katex.org/)
- [lowlight](https://github.com/wooorm/lowlight)
- [marked](https://marked.js.org/) and [Turndown](https://github.com/mixmark-io/turndown)
- [Mammoth](https://github.com/mwilliamson/mammoth.js) and [JSZip](https://stuk.github.io/jszip/) for DOCX and EPUB import and export
- [Phosphor Icons](https://phosphoricons.com/)
- [LanguageTool](https://languagetool.org/)
- [React](https://react.dev/), [Vite](https://vite.dev/), and
  [Tailwind CSS](https://tailwindcss.com/)
- [FastAPI](https://fastapi.tiangolo.com/) and
  [Uvicorn](https://www.uvicorn.org/)
- [Hugging Face Hub](https://huggingface.co/) and [requests](https://requests.readthedocs.io/) for model downloads and inference

Original Logo and Lex character design by [Nic Kraneis](https://parzival-design.com/).

See [LICENSE](LICENSE) for licensing information.
See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party
software, LanguageTool, bundled JRE, and dependency notices.

## Built by

**Aashish Harishchandre**

[Website](https://aashishharishchandre.netlify.app/)
&nbsp;&middot;&nbsp;
[GitHub](https://github.com/AashishH15)
&nbsp;&middot;&nbsp;
[LinkedIn](https://www.linkedin.com/in/aashish-harishchandre/)
