# Tank Legends — Claude Code instructions

Browser tank game (three.js r185, Rapier physics, PeerJS platoon/voice), deployed to Cloudflare Pages
(`tanklg.pages.dev`). Local preview: the `game` launch config (python http.server on 8765).

## AGENTS.md is the project history: read it on demand, don't skip it
`AGENTS.md` is a dated log of every pass by every agent (OpenCode, Codebuff, Claude Code). It is NOT
loaded automatically any more (this file replaces it at startup). Before changing an area, grep
`AGENTS.md` for that area's files/symbols (e.g. `grep -n "fog.js\|_suspension" AGENTS.md`) and read the
matching dated sections. When you finish a pass, append a new dated section there in the same style.
Other agents also edit this repo: re-read a file right before writing it; never save from a stale buffer.

## Must-keep rules (details in AGENTS.md)
- Before reporting done: `node tools/health-check.cjs` (must pass), `node --check` on every edited JS file,
  `node tools/bump-stamps.mjs --check`.
- A file's `?v=` cache stamp must change whenever the file changes (`tools/bump-stamps.mjs`).
- Encoding: root `index.html` has a load-bearing UTF-8 BOM. Edit it with the Edit tool or node
  read/writeFileSync, never PowerShell `WriteAllText`. Don't "fix" the pre-existing mojibake counted in the
  bump-stamps non-ASCII baseline. Never take another copy's `style.css` whole (it is double-encoded).
- PowerShell scripts here stay ASCII-only (PS 5.1 reads them as ANSI).
- Deploy only from this repo with `scripts/deploy/deploy-pages.ps1`; `dev/index.html` and `dev/js/` are
  stale, never build a page from them. Deploying is outward-facing: ask first.
- Per-frame HUD writes go through `_setHidden` / `_setText`; removed scene assets are freed at the next
  reset (`_noteSceneAssets`, `_freeUnusedAssets`).
- Multiplayer is rarely tested end-to-end; say so when a change touches netcode (`js/net.js`).
- The preview pane cannot screenshot a WebGPU canvas: render, `toDataURL()`, show it in an `<img>`.
