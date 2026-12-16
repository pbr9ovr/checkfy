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
- The model panel: only CHECKFY Default works. The other two options are placeholders for a later version.

### Keys in an installed app

For the hackathon build, keys come from environment variables on each machine. Before anyone else gets the app, put a backend proxy in front of the keys.

- An installed CHECKFY never reads a `.env` file.
- Set `CHECKFY_SEARCH_API_KEY` and `CHECKFY_DEFAULT_MODEL_API_KEY` as user environment variables ("Edit environment variables for your account"). Then quit CHECKFY from the tray and start it from the Start Menu.
- Never put keys in the repository, the installer or `providers.json`.
- Anyone who uses that Windows account can read the keys. Use a proxy before giving the app to others.

## Rules for later plans

1. Every window comes from `createSecureWindow()`.
2. Every user-visible string lives in `src/shared/copy.ts`.
3. Colours only come through `var(--color-*)`.
4. IPC goes through the contract in `src/shared/ipc.ts`.

## Secrets

A secret's variable name never starts with `VITE_`, `MAIN_VITE_`, `PRELOAD_VITE_` or `RENDERER_VITE_`, because electron-vite inlines prefixed variables into bundles at build time. Secrets are read only at runtime, in the main process, through its `CredentialSource`: from the environment of the CHECKFY process, or, in an unpackaged dev run, from a `.env` file at the repository root (copy `.env.example`, which lists the names with empty values: `CHECKFY_SEARCH_API_KEY` and `CHECKFY_DEFAULT_MODEL_API_KEY`). `.env` is never committed, and the values are never put in `process.env`, logged or sent over IPC.
