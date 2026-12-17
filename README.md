# CHECKIFY

Select a claim on your screen, get a label for how strongly real sources support it.

![Platform: Windows](https://img.shields.io/badge/platform-Windows-0078D6)
![Electron 45](https://img.shields.io/badge/Electron-45-47848F)
![TypeScript 7](https://img.shields.io/badge/TypeScript-7-3178C6)
![React 19](https://img.shields.io/badge/React-19-149ECA)

<!-- Screenshot: add a picture of the result popup and the Full analysis window here once one exists. -->

A note on names: the visible name is CHECKIFY. Internal ids, environment variable names and the npm package name still say CHECKFY or `checkfy` (for example the package name `checkfy`, the app id `com.checkfy.app` and the `CHECKFY_CLAUDE_PATH` variable). Those are not typos.

## What it does

- **Screenshot check.** Press Ctrl+Shift+F9 in any app and drag over the text you want to check (Esc cancels). The text is read on your computer with local OCR (tesseract.js) and checked at once, with no review step. The Screenshot page has a Start screenshot button that does the same.
- **Check Text.** Type or paste one claim. You review and edit it in the next window, and nothing is sent until you select Check claim.
- **Check URL.** Paste a web address. CHECKIFY reads only the page's title or main headline and opens it as the claim for review. The fetch is guarded: only http and https addresses are opened, loopback, private and other special addresses are refused (also after every redirect), no cookies or sign-in details are sent, and scripts on the page never run.
- **Result popup.** A frameless glass card at the bottom right of the screen. It closes after 30 seconds, waits while the pointer is over it or it has keyboard focus, and never takes focus. It shows the label, a short explanation and how many sources support or contradict the claim.
- **Full analysis.** The claim that was checked, a short summary and the reasoning, with numbered references such as [1] and [2]. Selecting a reference or a source link opens it in your default browser.
- **History.** Finished checks are saved on your computer. You can open one, re-check its claim, delete it, or use Clear all. A switch in Settings turns saving off.
- **Settings and Help.** Settings holds the capture shortcut (with an optional Print Screen key), the History switch and Clear all, and the AI model choice. Help & Support explains what CHECKIFY measures, how to read the labels, its limits and what to do when a check does not finish. About shows the version.

## The labels

| Label | Glyph | What it says |
| --- | --- | --- |
| Strongly supported | `++` | The sources found clearly support the claim, with little or nothing against it. |
| Leans toward | `+` | More of the evidence found supports the claim than contradicts it. |
| Mixed evidence | `~` | The evidence found is split, or points both ways. |
| Leans against | `-` | More of the evidence found contradicts the claim than supports it. |
| Strongly contradicted | `--` | The sources found clearly contradict the claim, with little or nothing for it. |
| Not enough evidence | none | Too few sources speak to the claim. CHECKIFY never forces a category here. |

**Evidence support, not probability of truth.** A label describes the sources that were found, not the claim itself. No score, number or percentage is ever shown as a rating. The only numbers on screen are source counts and reference numbers.

## How it works

```mermaid
flowchart LR
  S["Screenshot<br/>Ctrl+Shift+F9"] --> O["Local OCR"]
  T["Check Text"] --> R["Review step<br/>edit the claim"]
  U["Check URL<br/>headline only"] --> R
  O --> A
  R --> A["Search adapter"]
  A --> M["Model adapter"]
  M --> C["Citation check"]
  C --> L["Label"]
```

A screenshot goes from OCR straight to the search. Check Text and Check URL stop at the review step first.

- **Citations come only from real search results.** The model names the sources it used by id. Each citation is rebuilt from a result the search actually returned, unknown ids are dropped, and links in the model's own text are stripped. A citation is never taken from model text.
- **Search and model are separate adapters.** They are listed in `src/main/providers/providers.json` and can be swapped. The shipped setup uses `claude-cli-search` for the search and `claude-cli` for the model. Two keyed drivers (an HTTP JSON search driver and an Anthropic Messages model driver) are still in the code, and the shipped config uses neither.
- **No API keys.** Both adapters run the user's own signed-in `claude` command-line tool. The search call may use only the web search tool, and the model call has every tool switched off, so the model sees only the sources it is given. The contract is in [docs/claude-cli-search.md](docs/claude-cli-search.md).
- **The label** comes from an internal rating that is mapped to one of the six labels. A rating that cannot be trusted becomes Not enough evidence.

## Requirements

| Need | Detail |
| --- | --- |
| Windows 10 or 11 | The app is Windows only. Nothing was tested on other PCs (see Known limits). |
| Git | To clone the repository. |
| Node.js | 22.12.0 or newer (`engines` in `package.json`). |
| Claude Code CLI | Installed and signed in: run `claude` once. |
| Web search on your Claude plan | Not verified for every plan. Without it the check ends with a message and no label. |
| Internet connection | For the web search and the analysis. |

## Quick start

All commands are PowerShell. Run them in the folder that contains `package.json`.

### 1. Prerequisites

Check what you have. Each command should print a version:

```powershell
git --version
node --version
npm --version
claude --version
```

- Node.js: the project needs 22.12.0 or newer (`engines` in `package.json`). Development used Node 24.
- Claude Code CLI: install it as described in Anthropic's Claude Code documentation, then run `claude` once in a terminal and sign in.
- Web search must be available on your Claude plan. This is not verified for every plan.

### 2. Get the code

```powershell
git clone <repository-url>
cd <folder-that-git-created>
```

Replace `<repository-url>` with this repository's address. `cd` into the folder that holds `package.json`.

### 3. Install the dependencies

```powershell
npm install
```

### 4. If Electron says it is not installed

```powershell
node node_modules/electron/install.js
```

This downloads the Electron binary that `npm install` can skip. Not verified here: the exact wording of the Electron error.

### 5. Use it now

```powershell
npm run dev
```

CHECKIFY starts with its window and a tray icon. Press Ctrl+Shift+F9 in any app and drag over a claim. Closing the window leaves the app running in the tray. Use Quit CHECKIFY in the tray menu to end it.

### 6. Optional: build a Windows installer yourself

```powershell
npm run package
```

The installer is `dist\CHECKIFY-Setup-0.1.0.exe` (the name comes from `electron-builder.json` and the version in `package.json`). Run it from PowerShell or double-click it:

```powershell
.\dist\CHECKIFY-Setup-0.1.0.exe
```

- It is a one-click, per-user installer: no admin rights, a Start Menu shortcut, no desktop shortcut.
- The installer is unsigned, so Windows SmartScreen may warn about an "unknown publisher". Select More info, then Run anyway. Not verified: whether a file built on your own computer triggers the warning.
- The first build downloads the binaries electron-builder needs.
- There is no auto-update. To get a newer version, pull the code and build again.
- An installed CHECKIFY needs no `.env` file and no key. It still needs `claude` to be signed in.

### 7. How to use it

- **Sidebar pages:** Home, Check Text, Check URL, Screenshot, History, Settings, Help & Support and About.
- **Check a claim on screen:** press Ctrl+Shift+F9, drag over the text, release. A status window shows "Searching the web for sources..." and then "Assessing what the sources say..." with a Cancel button.
- **Check typed text or a page:** use Check Text or Check URL, edit the claim in the review window, then select Check claim.
- **The popup:** the result appears at the bottom right. Select Full analysis to open the details, or Dismiss to close it. It also closes itself after 30 seconds.
- **Full analysis:** read the summary and the reasoning, then select a numbered reference such as [1], or a source in the Supporting and Contradicting lists. The page opens in your default browser. Read the sources yourself before you rely on a label.
- **History:** open a saved check, Re-check it, Delete it, or Clear all on the Settings page.

### Troubleshooting

| Problem | What to do |
| --- | --- |
| Electron is not installed | Run `node node_modules/electron/install.js`, then `npm run dev` again. |
| `claude` not found or not signed in | The app says: "CHECKIFY uses the Claude command-line app, and it is not ready. Open a terminal, run claude once and sign in, then check the claim again. Nothing was rated." Run `claude` in PowerShell and sign in. The app looks in each `PATH` folder, then `%APPDATA%\npm`, then `%USERPROFILE%\.local\bin`. Set `CHECKFY_CLAUDE_PATH` to the full path of `claude.exe` or `claude.cmd` to point at it directly. |
| The account has no web search | The app says: "Web search is not available on this Claude account. Open a terminal, run claude once and sign in with an account that has web search. Nothing was rated." |
| Search or Check URL blocked behind a corporate proxy | Try `$env:NODE_USE_ENV_PROXY = "1"` before `npm run dev`. It was seen helping on one machine and is not verified everywhere. Check URL itself makes direct connections by design (a unit test pins this), so it may not help for a blocked page. |
| Ctrl+Shift+F9 does nothing | Another app may already own the key. Home and Settings say when the shortcut is not active. Use Start screenshot on the Screenshot page, or close the other app. |
| `npm` cannot find `package.json` | You are in the wrong folder. `cd` into the folder that contains `package.json` (check with `Get-ChildItem package.json`) and run the command again. |

### For developers

| Command | What it does |
| --- | --- |
| `npm test` | Unit and component tests (`vitest run`). |
| `npm run typecheck` | Type-checks the node and web projects. |
| `npm run check:bundle` | Builds with sentinel credentials and scans the bundle for key material. |
| `npm run test:smoke` | Builds, then runs the Playwright smoke test. It launches the real app, so it needs an interactive Windows desktop. |

None of these were run while writing this README. An earlier test run on this code reported 2 failing tests in `scripts/checks/pipeline-boundaries.test.ts`, because `.env.example` is not in the repository. That result was not re-checked here.

## Project layout

```text
src/
  main/        Electron main process
    capture/     screen frames and the selection overlay
    check/       the check pipeline: search, model, citation check, rating
    claim/       the review step and the claim hand-off
    history/     the local History store (atomic file writes)
    ocr/         the local OCR engine (tesseract.js)
    providers/   search and model adapters, drivers, providers.json
    result/      popup, status and analysis windows, the link opener
    shortcuts/   the global Ctrl+Shift+F9 shortcut
    url/         the guarded Check URL fetch
  preload/     the narrow bridge exposed to the UI (contextBridge)
  renderer/    React UI: sidebar pages, review, popup, analysis, styles
  shared/      code both sides compile: IPC contract, UI text (copy.ts), labels, nav
docs/          the Claude CLI search contract
scripts/       repository checks (including the bundle scan) and packaging checks
config/        build helpers (CSP, icon)
tests/         Playwright smoke and packaged-app tests
```

## Privacy and security

- Every window is created with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` and `webSecurity: true`. New windows are denied, navigation away from the app page is blocked and web views are refused.
- The UI talks to the main process through a narrow, typed IPC contract (`src/shared/ipc.ts`) exposed by the preload bridge.
- Nothing is sent before you trigger a check. A screenshot is checked as soon as you finish the drag. Check Text and Check URL send nothing until you select Check claim. Check URL does contact the address you paste, to read its headline.
- Only the claim text is sent, to the Claude command-line tool, for the search and the analysis. Screenshots stay on your computer.
- The code is written not to log claims or prompts, and log lines pass through a secret-redaction step. This was not audited line by line for this README.
- The default setup needs no key, so no secret is in the bundle. `npm run check:bundle` rebuilds with sentinel credentials and scans the output, and `electron-builder.json` leaves `.env`, key files and source maps out of the package. Not run here.
- History is stored only on your computer, under `%APPDATA%` in the app's own folder (the exact folder name is not verified on this branch). It is never uploaded or synced.

## Known limits

- The installer is unsigned, and nothing was tested on other PCs.
- Check URL has no proxy support. A corporate proxy can block it, and a firewall that inspects TLS can make it report that the secure connection could not be verified.
- Everything depends on your own Claude sign-in and plan: web search availability and usage limits both apply.
- The default search returns titles and links only, so the model rates from titles, not page text (see `docs/claude-cli-search.md`).
- OCR can misread text. The bundled OCR data is English; other languages are not verified.
- Fixtures and fake adapters in the repo (for example `src/main/check/fake-adapters.ts`, used by the smoke-test hooks) produce simulated results. Simulated content is not a real check.
- No accuracy has been measured. A label can be wrong. Read the sources.
- Windows only. Of the three AI model options in Settings, only CHECKIFY Default works.

## Roadmap (planned, not built)

- More AI providers through their own sign-in, with Claude doing the search.
- A first-run set-up screen.
- Code signing for the installer.

## Built with Worca

CHECKIFY was made with Worca, a multi-agent pipeline tool. No project URL is recorded in this repository, so there is no link.

## License

No license file yet.
