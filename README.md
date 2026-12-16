# CHECKFY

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
| `npm run package` | Builds the Windows installer, `dist/CHECKFY-Setup-<version>.exe` (`electron-vite build`, then `electron-builder`). |
| `npm run check:package` | Builds the installer, then runs the Playwright check against the packaged app. |
| `npm run verify:release` | The gate: `npm run verify`, then `npm run check:package`. |

- Windows shows a toast only for an AppUserModelID that a Start Menu shortcut carries (`com.checkfy.app`). The installer from Plan "Model options and packaging checks" creates that shortcut.
- In `npm run dev` the toast may not appear; the status window still shows every result.

## The gate

`npm run verify:release` is the gate. It runs `npm run verify`, then `npm run check:package`. `verify` is the type-check, then the unit and component tests (`npm test`), then the smoke test (`npm run test:smoke`), then `npm run check:bundle`. The smoke test and the packaged check launch the real app, so they need an interactive Windows desktop session. They cannot run headless.

## Packaging

- `npm run package` builds `dist/CHECKFY-Setup-<version>.exe`: a per-user installer that needs no admin rights and adds a Start Menu shortcut. `npm run verify:release` is the final gate.
- The first run downloads the Electron and NSIS binaries that electron-builder needs.
- The installer is unsigned, so Windows SmartScreen warns on first run.
- The model panel: only CHECKFY Default works, and it uses the Claude CLI login (see "Claude CLI (the default model driver)"). The other two options are placeholders for a later version.

### Keys in an installed app

For the hackathon build, keys come from environment variables on each machine. Before anyone else gets the app, put a backend proxy in front of the keys.

- An installed CHECKFY never reads a `.env` file.
- CHECKFY Default runs on the Claude CLI that is already installed and signed in on the computer, so the model key is optional. Only `CHECKFY_SEARCH_API_KEY` is needed for the default setup. Set it as a user environment variable ("Edit environment variables for your account"). Then quit CHECKFY from the tray and start it from the Start Menu.
- Never put keys in the repository, the installer or `providers.json`.
- Anyone who uses that Windows account can read the keys. Use a proxy for the search key before giving the app to others.

### Claude CLI (the default model driver)

- Once: open a terminal, run `claude` and sign in. CHECKFY then runs `claude -p` for each check. If the program is missing or not signed in, the check ends as "not set up" with this message: "CHECKFY uses the Claude command-line app, and it is not ready. Open a terminal, run claude once and sign in, then check the claim again. Nothing was rated." (`COPY.check.status.claudeCliSetup` in `src/shared/copy.ts`).
- How it is run:
  - The prompt goes through the program's standard input, never on a command line.
  - All tools are switched off, so the model sees only the search results CHECKFY gives it and does no web search of its own. Search is still the Brave service with `CHECKFY_SEARCH_API_KEY`.
  - It runs in an empty temporary folder that is removed afterwards.
  - It stops after 55 seconds, or when it prints more than 1 MiB, and CHECKFY ends it.
  - Nothing it prints is logged.
- How CHECKFY finds it, in this order:
  1. The optional `CHECKFY_CLAUDE_PATH` variable: a full path to `claude.exe` or `claude.cmd`. If that file does not exist, it is ignored and the next places are searched.
  2. Each folder in the `PATH` of the CHECKFY process.
  3. `%APPDATA%\npm` (npm global installs), then `%USERPROFILE%\.local\bin` (the native installer).
  - Only `claude.exe` and `claude.cmd` are used. A CHECKFY started from the Start Menu may not have the same `PATH` as a terminal, which is why the last two folders are searched too.
- The program gets the user's environment except every `CHECKFY_*` variable, so the search key is not passed on. If `ANTHROPIC_API_KEY` is set for the user, the Claude CLI itself may use it instead of the login: that is the CLI's own behaviour.

### Using an API key instead

Both model drivers stay selectable through `providers.json`. The model entry is part of the build, so edit `src/main/providers/providers.json` and rebuild. To go back to an API key, use this entry:

```json
{ "id": "checkfy-default", "driver": "anthropic-messages",
  "endpoint": "https://api.anthropic.com", "keyEnv": "CHECKFY_DEFAULT_MODEL_API_KEY",
  "model": "claude-opus-5-5" }
```

With it, `CHECKFY_DEFAULT_MODEL_API_KEY` must be set. A `claude-cli` entry must have `keyEnv` set to `null`, takes an optional `model` (a Claude model name or an alias such as `opus`) and takes no `endpoint`.

## Rules for later plans

1. Every window comes from `createSecureWindow()`.
2. Every user-visible string lives in `src/shared/copy.ts`.
3. Colours only come through `var(--color-*)`.
4. IPC goes through the contract in `src/shared/ipc.ts`.

## Secrets

A secret's variable name never starts with `VITE_`, `MAIN_VITE_`, `PRELOAD_VITE_` or `RENDERER_VITE_`, because electron-vite inlines prefixed variables into bundles at build time. Secrets are read only at runtime, in the main process, through its `CredentialSource`: from the environment of the CHECKFY process, or, in an unpackaged dev run, from a `.env` file at the repository root (copy `.env.example`, which lists the names with empty values: `CHECKFY_SEARCH_API_KEY` with the default setup; `CHECKFY_DEFAULT_MODEL_API_KEY` appears there only when the model entry uses a key). `.env` is never committed, and the values are never put in `process.env`, logged or sent over IPC.
