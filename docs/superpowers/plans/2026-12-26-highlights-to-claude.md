# Highlights to Claude Implementation Plan

**Goal:** Mirror one Obsidian folder to a private server so Claude can search and read highlights and add (never edit or delete) notes.

**Architecture:** `worker.js` is a single-file Cloudflare Worker with a D1 database. It serves a sync API for the plugin (sync key), OAuth sign-in for Claude (passphrase), and an MCP endpoint. `main.js` is a plain JavaScript Obsidian plugin that compares the folder with the server's list on each sync.

**Tech stack:** Plain JavaScript, no runtime packages, no build step. Tests use `node --test` with `node:sqlite` standing in for D1.

**Spec:** /home/claude/highlights-to-claude-design.md

**Execution:** Native, in this session. The user approved the design and asked for the build.

## Global constraints

- Claude's tools: `search_highlights`, `list_recent_highlights`, `read_highlight`, `add_note`. Nothing that edits or deletes.
- Only `.md` files inside the highlights folder leave the vault. An empty folder setting is refused.
- Must run on iPadOS: no Node modules and no regex lookbehind in the plugin.
- All deliverable files sit at the repo root with no dotfiles, because an iPad can't easily upload folders or hidden files to GitHub.
- D1: LIKE patterns are length-limited, so search uses `instr`. Free plan allows few queries per request, so uploads go in batches of 20.
- Missing or short secrets: server refuses all requests.

## Review focus

1. Highlights folder missing or renamed: must not wipe the server copy; show an error.
2. Sync interrupted after a Claude note is created but before the server hears: no duplicate.
3. Folder with a similar name (`Highlights Private`): never sent.
4. Claude note titles containing slashes, `..` or no usable characters: safe filename in the right folder.
5. Repeated wrong passphrases: sign-in locks for a while, existing connection keeps working.

## Task 1: Server (`worker.js`, `test/server.test.mjs`)

Interfaces produced (all sync routes need `Authorization: Bearer <SYNC_KEY>`):
- `GET /sync/list` -> `{files: {path: hash}}`
- `POST /sync/upload` `{notes: [{path, content, hash, mtime}]}` -> `{saved}`
- `POST /sync/delete` `{paths}` -> `{deleted}`
- `GET /sync/outbox` -> `{notes: [{id, title, content, created}]}`
- `POST /sync/ack` `{ids}` -> `{ok}`
- `POST /mcp`, `/authorize`, `/token`, `/register`, `/.well-known/*`

- [ ] Write failing tests, implement, pass, commit

## Task 2: Plugin (`main.js`, `manifest.json`, `test/plugin.test.mjs`)

Consumes Task 1's routes through Obsidian's `requestUrl`.
- [ ] Write failing tests with a fake vault wired to the real worker, implement, pass, commit

## Task 3: Setup (`README.md`, `wrangler.jsonc`, `package.json`)

- [ ] Write, check every name against the code, commit
