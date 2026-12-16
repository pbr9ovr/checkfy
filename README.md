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
| `npm run verify` | The gate: typecheck, then `npm test`, then `npm run test:smoke`. |

- Windows shows a toast only for an AppUserModelID that a Start Menu shortcut carries (`com.checkfy.app`). The installer from Plan "Model options and packaging checks" creates that shortcut.
- In `npm run dev` the toast may not appear; the status window still shows every result.

## The gate

`npm run verify` is the gate. It runs the type-check, then the unit and component tests, then the smoke test. The smoke test launches the real app, so it needs an interactive Windows desktop session. It cannot run headless.

## Rules for later plans

1. Every window comes from `createSecureWindow()`.
2. Every user-visible string lives in `src/shared/copy.ts`.
3. Colours only come through `var(--color-*)`.
4. IPC goes through the contract in `src/shared/ipc.ts`.

## Secrets

A secret's variable name never starts with `VITE_`, `MAIN_VITE_`, `PRELOAD_VITE_` or `RENDERER_VITE_`, because electron-vite inlines prefixed variables into bundles at build time. Secrets are read only at runtime, in the main process, through its `CredentialSource`: from the environment of the CHECKFY process, or, in an unpackaged dev run, from a `.env` file at the repository root (copy `.env.example`, which lists the names with empty values: `CHECKFY_SEARCH_API_KEY` and `CHECKFY_DEFAULT_MODEL_API_KEY`). `.env` is never committed, and the values are never put in `process.env`, logged or sent over IPC.
