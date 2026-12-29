# gnom

Tauri 2 desktop app that finds dev junk (node_modules, build output, caches, Docker leftovers) and deletes it. The Rust scanner lives in `src-tauri/src`. The React UI lives in `src/` and shows demo data when it's opened in a plain browser.

- Run the app with `pnpm tauri dev`, or the UI alone with `pnpm dev`.
- Checks: `pnpm typecheck`, `pnpm test` (Vitest), `pnpm build`. The Rust tests run with `cargo test` in `src-tauri`.
- `gnom mcp` is the assistant connector (`src-tauri/src/mcp.rs`). It only looks: never give it a tool that deletes, moves or runs a clean command. The window learns who is connected from the files in `src-tauri/src/assistants.rs`.
- To try a debug build without touching your real scan, set `GNOM_DATA_DIR` to an empty folder.
- The default branch is `master`. A pushed `vX.Y.Z` tag starts `.github/workflows/release.yml`.

## Styles

`src/sheet/` is copied from the `arbxz/shadowscript-theme` repo: colours, type and the controls every Shadowscript product shares. Change it there and sync it, never edit it here (a test checks). `src/styles.css` holds what only gnom has.

## Practices

Follow the `arbxz-practices` skill on every change. Run `pnpm install` once so the `prepare` script points git at `.githooks/`. The pre-push hook runs typecheck, tests and build. On a push to `master` it also checks that the version went up.
