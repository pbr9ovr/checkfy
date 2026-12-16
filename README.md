# CHECKIFY

A Windows-only Electron + React + TypeScript desktop app.

## Prerequisites

- Windows 10 or 11
- Node 22.12 or newer (24 recommended)

Install dependencies with `npm install`.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Starts the app in development mode (`electron-vite dev`). |
| `npm run build` | Builds main, preload and renderer into `out/` (`electron-vite build`). |
| `npm run typecheck` | Type-checks the node and web projects with `tsc --noEmit`. |
| `npm test` | Runs the unit and component tests once (`vitest run`). |
| `npm run test:watch` | Runs the unit and component tests in watch mode. |
| `npm run test:smoke` | Builds the app, then runs the Playwright smoke test. |
| `npm run check:bundle` | Scans the built bundle for key material. |
| `npm run verify` | Typecheck, then `npm test`, then `npm run test:smoke`, then `npm run check:bundle`. |
| `npm run package` | Builds the Windows installer, `dist/CHECKIFY-Setup-<version>.exe` (`electron-vite build`, then `electron-builder`). |
| `npm run check:package` | Builds the installer, then runs the Playwright check against the packaged app. |
| `npm run verify:release` | The gate: `npm run verify`, then `npm run check:package`. |

- Results appear in CHECKFY's own popup at the bottom right of the screen under the pointer. It closes after 30 seconds, waits while the pointer is over it or it has keyboard focus, and never takes focus. Alt+Tab reaches it.
- The AppUserModelID `com.checkfy.app` stays set for the Start Menu shortcut.

## The gate

`npm run verify:release` is the gate. It runs `npm run verify`, then `npm run check:package`. `verify` is the type-check, then the unit and component tests (`npm test`), then the smoke test (`npm run test:smoke`), then `npm run check:bundle`. The smoke test and the packaged check launch the real app, so they need an interactive Windows desktop session. They cannot run headless.

## Packaging

- `npm run package` builds `dist/CHECKIFY-Setup-<version>.exe`: a per-user installer that needs no admin rights and adds a Start Menu shortcut. `npm run verify:release` is the final gate.
- The first run downloads the Electron and NSIS binaries that electron-builder needs.
- The installer is unsigned, so Windows SmartScreen warns on first run.
- Settings > AI model: only CHECKFY Default works, and it uses the Claude CLI login (see "Claude CLI (the default search and model drivers)"). The other two options are placeholders for a later version.

### Keys in an installed app

No key is needed for the default setup. Search and the model both run on the Claude CLI that is already installed and signed in on the computer, so a fresh install checks a claim with no environment variable set. A key matters only when you swap in a keyed entry ("Using Brave search instead", "Using an API key instead"). For the hackathon build, such keys come from environment variables on each machine. Before anyone else gets the app, put a backend proxy in front of the keys.

- An installed CHECKFY never reads a `.env` file.
- The default setup reads no key variable. A Brave search entry needs `CHECKFY_SEARCH_API_KEY`, and an API model entry needs `CHECKFY_DEFAULT_MODEL_API_KEY`. Set it as a user environment variable ("Edit environment variables for your account"). Then quit CHECKFY from the tray and start it from the Start Menu.
- Never put keys in the repository, the installer or `providers.json`.
- Anyone who uses that Windows account can read the keys. Use a proxy for a key before giving the app to others.

### Claude CLI (the default search and model drivers)

- Once: open a terminal, run `claude` and sign in. CHECKFY then runs `claude -p` twice for each check: once to search the web and once to assess what the sources say. If the program is missing or not signed in, the check ends as "not set up" with this message: "CHECKFY uses the Claude command-line app, and it is not ready. Open a terminal, run claude once and sign in, then check the claim again. Nothing was rated." (`COPY.check.status.claudeCliSetup` in `src/shared/copy.ts`).
- How the two calls are run:
  - Search (`claude-cli-search`): the program may use only the WebSearch tool, and it prints `stream-json`. It stops after 40 seconds. CHECKFY ends it as soon as the tool's result arrives, so it never writes an answer of its own.
  - Model (`claude-cli`): all tools are switched off, so the model sees only the sources CHECKFY gives it and does no web search of its own. It stops after 55 seconds.
  - The search reads only the tool's own result, which holds titles and links and no snippets. Text the model writes around that result is never read for sources, so the model that rates the claim reads titles only. The command line and the event contract are in [docs/claude-cli-search.md](docs/claude-cli-search.md).
  - Each prompt goes through the program's standard input, never on a command line.
  - Each call runs in its own empty temporary folder that is removed afterwards.
  - A call that prints more than 1 MiB is ended by CHECKFY.
  - Nothing it prints is logged.
- While a check runs, the status window shows "Searching the web for sources…", then "Assessing what the sources say…", and a Cancel button. Cancel ends the running program, and the check ends with "You cancelled the check. Nothing was rated."
- If the Claude account has no web search, the check ends with "Web search is not available on this Claude account. Open a terminal, run claude once and sign in with an account that has web search. Nothing was rated." (`COPY.check.status.claudeCliSearchUnavailable`). If the account's usage limit is reached, it ends with "The usage limit of the search or analysis service is reached for now. Wait a while, then check the claim again. Nothing was rated." (`COPY.check.status.rateLimited`).
- How CHECKFY finds it, in this order:
  1. The optional `CHECKFY_CLAUDE_PATH` variable: a full path to `claude.exe` or `claude.cmd`. If that file does not exist, it is ignored and the next places are searched.
  2. Each folder in the `PATH` of the CHECKFY process.
  3. `%APPDATA%\npm` (npm global installs), then `%USERPROFILE%\.local\bin` (the native installer).
  - Only `claude.exe` and `claude.cmd` are used. A CHECKFY started from the Start Menu may not have the same `PATH` as a terminal, which is why the last two folders are searched too.
- The program gets the user's environment except every `CHECKFY_*` variable, so no CHECKFY key is passed on. If `ANTHROPIC_API_KEY` is set for the user, the Claude CLI itself may use it instead of the login: that is the CLI's own behaviour.

### Using Brave search instead

The Brave `http-json` search driver stays in the code as a swappable adapter. The search entry is part of the build, so edit `src/main/providers/providers.json` and rebuild. To go back to the Brave Search API, replace the `search` entry with this one:

```json
{ "id": "checkfy-search", "driver": "http-json",
  "endpoint": "https://api.search.brave.com/res/v1/web/search", "keyEnv": "CHECKFY_SEARCH_API_KEY",
  "method": "GET", "queryField": "q", "countField": "count", "maxResults": 8,
  "auth": { "in": "header", "name": "X-Subscription-Token", "prefix": "" },
  "staticParams": { "text_decorations": false },
  "resultsPath": "web.results", "urlField": "url", "titleField": "title", "snippetField": "description" }
```

With it, `CHECKFY_SEARCH_API_KEY` must be set, and the results carry snippets. A `claude-cli-search` entry must have `keyEnv` set to `null`, takes an optional `model` (a Claude model name or an alias such as `opus`) and takes none of the `http-json` fields.

### Using an API key instead

Both model drivers stay selectable through `providers.json`. The model entry is part of the build, so edit `src/main/providers/providers.json` and rebuild. To go back to an API key, use this entry:

```json
{ "id": "checkfy-default", "driver": "anthropic-messages",
  "endpoint": "https://api.anthropic.com", "keyEnv": "CHECKFY_DEFAULT_MODEL_API_KEY",
  "model": "claude-opus-5-5" }
```

With it, `CHECKFY_DEFAULT_MODEL_API_KEY` must be set. A `claude-cli` entry must have `keyEnv` set to `null`, takes an optional `model` (a Claude model name or an alias such as `opus`) and takes no `endpoint`.

## History

CHECKFY keeps the checks you have finished, so you can read them again. Every finished check that gets a label is saved, "Not enough evidence" included. A check that failed or was cancelled has no label and is not saved.

- **What is saved.** The claim, its label, the explanation and the reasoning, the sources with their links, when the check was saved, whether it came from a screenshot, typed text or a URL and, for a screenshot check, the screenshot itself. The saved result is the one with secrets already scrubbed.
- **Where.** In `<userData>\history`, which by default is `%APPDATA%\CHECKFY\history`. `index.json` holds a short summary of each check, `entries\` one file per check, `images\` one PNG per screenshot check and `damaged\` any file CHECKFY could not read and set aside.
- **On by default.** The toggle "Save checks in History" on the Settings page turns it off: new checks are then not saved, and saved checks stay until you delete them. Clear all on the Settings page deletes every saved check and screenshot, and Delete on the History page removes one.
- **Never sent anywhere.** CHECKFY never uploads or syncs History. `%APPDATA%` is the roaming folder, so a Windows roaming profile may still copy it with the rest of the profile.
- **Safe writes.** Each file is written atomically, a temporary file first and then a rename. A damaged file is set aside and History keeps working with what it can read.
- **Re-check.** It reopens the "Review the claim" window with the saved claim, and with the saved screenshot for a screenshot check. Nothing is sent until you select Check claim there, and the new result is saved as a new entry.

## Check URL

### How it works

The user pastes an address on the Check URL page and selects "Get headline". The main process opens the page and takes its title or main headline. It then opens the same "Review the claim" window as every other path, with the headline as editable text, no image and `source: 'url'`. The user edits and confirms the claim there. Nothing from the page goes to search or the model before Check claim.

### The safeguards

- Only http and https addresses are opened.
- Loopback, link-local, private, CGNAT and other special addresses are refused. This holds after every redirect and after the name is resolved, and the connection is pinned to the address that was checked.
- A page may be at most 4 MiB, must answer within 15 seconds and may redirect at most 5 times.
- No cookies, no credentials and no proxy are used. Scripts on the page are never run.

### The limits

- There is no proxy support. A network that only allows a proxy gives the message "The page could not be reached." (`COPY.url.errors.network`).
- Node's own certificate store is used. A firewall that inspects TLS gives a message that says the secure connection "could not be verified" (`COPY.url.errors.insecure`).

### The code rule

`src/main/url/page-request.ts` is the only file outside the drivers that opens a connection. `scripts/checks/pipeline-boundaries.test.ts` allows it `node:http` and `node:https` and nothing else. `scripts/checks/url-boundary.test.ts` keeps `src/main/url` away from the check, provider and claim code.

### The extension point

A later "pick a claim from the page text" mode adds a value to `CLAIM_EXTRACTION_MODES` and a case in `extractClaim` (`src/main/url/claim-extraction.ts`).

## Window look

Every window except the capture overlay is glass: a translucent charcoal tint (`--glass-fill`) over Windows' acrylic material, a 1px light rim, a specular line along the top edge and a faint sheen (the only gradients of the app, defined in `tokens.css` as `--glass-specular` and `--glass-sheen` and used through `glass.css`), larger rounded corners inside the window on top of Windows 11's own corners and shadow, and a spring open and close motion that is off under reduced motion. A screenshot is read and checked at once, with no review step; Check Text and Check URL keep theirs. The look comes from the view id (`viewLook` in `src/shared/views.ts`), so a window made by `createSecureWindow()` gets it. A probe (Electron 45.7, Windows 11 build 26200: a framed and a frameless window over a striped backdrop, read back with `desktopCapturer`) decided the options:

- Acrylic works for a framed and for a frameless window, so both use it. A build below 22621 has no acrylic and gets a solid charcoal window.
- Windows swaps the blur for a flat gray when a window that was focused loses focus. A window shown without focus keeps the blur until then. This is a limit of Windows, not a bug, and CHECKFY does not take focus to work around it.
- Gray (`#8E8E8E`) 13px text over a white backdrop had a 4.29:1 contrast at a tint alpha of `D9`, under 4.5:1, so the tint alpha stays near `E6` (4.67:1); it is `E0` now, and the gray 13px text on a white backdrop was not measured again.

## Rules for later plans

1. Every window comes from `createSecureWindow()`.
2. Every user-visible string lives in `src/shared/copy.ts`.
3. Colours only come through `var(--color-*)` and the `--glass-*`/`--shadow-*` tokens. Spacing, radii, shadows, glass and motion only come through the tokens in `src/renderer/styles/tokens.css`.
4. IPC goes through the contract in `src/shared/ipc.ts`.
5. A new view is glass unless it is listed in `PLAIN_VIEWS`.
6. A new page in the main window is an entry in `NAV_ITEMS` (`src/shared/nav.ts`), in `NAV_IDS` order, plus its component in `SHELL_PAGES` (`src/renderer/shell/pages.ts`), wrapped in `ShellPage`. `pages.test.ts` fails when one is missing. Its main handlers go in a registrar passed to `createShellWindow`.
7. Only `src/main/history/` writes a check result to disk. A result reaches it through `createCheckAndRecord` in the confirm hand-off, never from the result display.

## Secrets

A secret's variable name never starts with `VITE_`, `MAIN_VITE_`, `PRELOAD_VITE_` or `RENDERER_VITE_`, because electron-vite inlines prefixed variables into bundles at build time. Secrets are read only at runtime, in the main process, through its `CredentialSource`: from the environment of the CHECKFY process, or, in an unpackaged dev run, from a `.env` file at the repository root (copy `.env.example`; with the shipped `providers.json` it lists no names, because the default setup needs no key, and a name appears there only when an entry in `providers.json` uses a key: `CHECKFY_SEARCH_API_KEY` for the Brave search entry, `CHECKFY_DEFAULT_MODEL_API_KEY` for the API model entry). `.env` is never committed, and the values are never put in `process.env`, logged or sent over IPC. The bundle scan (`npm run check:bundle`) and the packaged check still look for both of those names, whether or not the shipped file uses them.
