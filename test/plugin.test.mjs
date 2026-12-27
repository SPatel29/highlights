import test from "node:test"; import assert from "node:assert/strict"; import Module, { createRequire } from "node:module";
import { makeEnv, W, KEY, ORIGIN, connect, tool } from "./helpers.mjs";
const eq = assert.equal; const require = createRequire(import.meta.url);
let env, offline, seen, failRoute;
globalThis.window = { setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0 };
globalThis.document = { hidden: false };
class Plugin { constructor(app, data) { this.app = app; this.data = data; } async loadData() { return this.data && structuredClone(this.data); } async saveData(d) { this.data = structuredClone(d); }
  addSettingTab() {} addCommand() {} registerEvent() {} registerDomEvent() {} registerInterval() {} }
const obsidian = { Plugin, PluginSettingTab: class {}, Setting: class {}, Notice: class {},
  normalizePath: p => p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "") || "/",
  requestUrl: async o => { if (offline) throw Error("net"); const u = new URL(o.url); seen.push([u.pathname, o.body]);
    if (failRoute === u.pathname) throw Error("dropped");
    const r = await W.default.fetch(new Request(o.url, { method: o.method, headers: o.headers, body: o.body }), env);
    const t = await r.text(); return { status: r.status, get json() { return JSON.parse(t); } }; } };
const load = Module._load; Module._load = (n, ...a) => n === "obsidian" ? obsidian : load(n, ...a);
const P = require("../main.js");
function vault(files = {}) {
  const m = new Map(Object.entries(files)), dirs = new Set();
  const addDirs = p => { const s = p.split("/"); while (s.pop() && s.length) dirs.add(s.join("/")); }; for (const p of m.keys()) addDirs(p);
  const f = p => ({ path: p, stat: { mtime: 1e12 } });
  return { m, dirs, on() {}, getFiles: () => [...m.keys()].map(f), getMarkdownFiles: () => [...m.keys()].filter(p => p.endsWith(".md")).map(f),
    getAbstractFileByPath: p => m.has(p) || dirs.has(p) ? f(p) : null, cachedRead: async x => m.get(x.path),
    createFolder: async p => { if (dirs.has(p)) throw Error("exists"); dirs.add(p); },
    create: async (p, c) => { if (m.has(p)) throw Error("exists"); if (!dirs.has(p.slice(0, p.lastIndexOf("/")))) throw Error("no folder"); m.set(p, c); } };
}
async function start(files, data = {}) {
  env ??= makeEnv(); const v = vault(files);
  const p = new P({ vault: v, workspace: { onLayoutReady() {} } }, { server: ORIGIN + "/mcp", syncKey: KEY, ...data });
  await p.onload(); return { p, v };
}
const reset = () => { env = makeEnv(); offline = false; seen = []; failRoute = null; };
const stored = () => env.DB.raw.prepare("SELECT path FROM notes ORDER BY path").all().map(r => r.path);

test("sends only the folder; adds, edits, deletes; repeat does nothing", async () => {
  reset(); const { p, v } = await start({ "Highlights/a.md": "1", "Highlights/sub/b.md": "2", "Highlights/pic.png": "x", "Highlights Private/s.md": "SECRET", "Diary.md": "SECRET" });
  await p.sync(true); eq(p.settings.lastError, ""); assert.deepEqual(stored(), ["Highlights/a.md", "Highlights/sub/b.md"]);
  assert(!JSON.stringify(seen).includes("SECRET"));
  seen = []; await p.sync(true); assert.deepEqual(seen.map(s => s[0]), ["/sync/list", "/sync/outbox"]);
  v.m.set("Highlights/a.md", "changed"); v.m.delete("Highlights/sub/b.md"); await p.sync(true);
  assert.deepEqual(stored(), ["Highlights/a.md"]); eq(env.DB.raw.prepare("SELECT content c FROM notes").get().c, "changed");
});
test("many notes are sent in batches; removing the last note works", async () => {
  reset(); const files = {}; for (let i = 0; i < 125; i++) files[`Highlights/${i}.md`] = "n" + i;
  const { p, v } = await start(files); await p.sync(true); eq(stored().length, 125);
  v.m.clear(); await p.sync(true); eq(p.settings.lastError, ""); eq(stored().length, 0);
});
test("missing folder or blank setting never wipes or leaks", async () => {
  reset(); const { p, v } = await start({ "Highlights/a.md": "1", "Diary.md": "SECRET" }); await p.sync(true);
  v.m.delete("Highlights/a.md"); v.dirs.clear(); await p.sync(true);
  assert.match(p.settings.lastError, /wasn't found/); eq(stored().length, 1);
  for (const f of ["", " ", "/", "."]) { p.settings.folder = f; await p.sync(true); assert.match(p.settings.lastError, /whole vault/); }
  p.settings.folder = "From Claude"; await p.sync(true); assert.match(p.settings.lastError, /different/);
  assert(!JSON.stringify(seen).includes("SECRET"));
});
test("Claude notes: safe names, never overwrite, deleted ones stay gone", async () => {
  reset(); const { p, v } = await start({ "Highlights/a.md": "1", "From Claude/Idea.md": "MINE" });
  const { access_token: t } = await connect(env);
  for (const title of ["idea", "../../x/y: z?", "...", "///"]) eq((await tool(env, t, "add_note", { title, content: "c" })).status, "waiting");
  await p.sync(true); eq(p.settings.lastError, ""); eq(v.m.get("From Claude/Idea.md"), "MINE");
  const made = [...v.m.keys()].filter(k => k.startsWith("From Claude/")).sort();
  assert.deepEqual(made, ["From Claude/Idea.md", "From Claude/Note from Claude 2.md", "From Claude/Note from Claude.md", "From Claude/idea 2.md", "From Claude/x y z.md"].sort());
  v.m.delete("From Claude/x y z.md"); await p.sync(true); assert(!v.m.has("From Claude/x y z.md"));
  assert(!stored().some(s => s.startsWith("From Claude")));
});
test("lost confirmation doesn't duplicate a note, even after a restart", async () => {
  reset(); const { p, v } = await start({ "Highlights/a.md": "1" }); const { access_token: t } = await connect(env);
  await tool(env, t, "add_note", { title: "Once", content: "c" });
  failRoute = "/sync/ack"; await p.sync(true); assert(p.settings.lastError); failRoute = null;
  const p2 = new P(p.app, p.data); await p2.onload(); await p2.sync(true);
  eq([...v.m.keys()].filter(k => k.startsWith("From Claude/")).length, 1); eq(env.DB.raw.prepare("SELECT COUNT(*) n FROM outbox").get().n, 0);
  assert.deepEqual(p2.settings.received, {});
});
test("offline recovers; wrong key and http explained; huge note skipped", async () => {
  reset(); const { p } = await start({ "Highlights/a.md": "1", "Highlights/big.md": "z".repeat(300001) });
  offline = true; await p.sync(true); assert.match(p.settings.lastError, /reach/);
  offline = false; await p.sync(true); assert.match(p.settings.lastError, /Too large.*big/); assert.deepEqual(stored(), ["Highlights/a.md"]);
  p.settings.syncKey = "nope"; await p.sync(true); assert.match(p.settings.lastError, /sync key/);
  p.settings.server = "http://x.com"; await p.sync(true); assert.match(p.settings.lastError, /https/);
});
test("whole trip: highlight to Claude and back", async () => {
  reset(); const { p, v } = await start({ "Highlights/Naps.md": '---\ntitle: "Naps"\nsource: "https://ex.com/n"\ncreated: 2026-12-20\n---\n==Naps help memory==' });
  await p.sync(true); const { access_token: t } = await connect(env);
  const r = await tool(env, t, "search_highlights", { query: "memory" }); assert.deepEqual(r.results[0].highlights, ["Naps help memory"]);
  await tool(env, t, "add_note", { title: "Nap summary", content: "Naps are good." }); await p.sync(true);
  eq(v.m.get("From Claude/Nap summary.md"), "Naps are good.");
});
