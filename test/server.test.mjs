import test from "node:test"; import assert from "node:assert/strict";
import { W, makeEnv, hit, syncPost, login, exchange, tok, connect, rpc, tool, authParams, ORIGIN, PASS } from "./helpers.mjs";
const eq = assert.equal;
const clip = (t, body, d = "2026-11-10") => `---\ntitle: "${t}"\nsource: "https://ex.com/${t}"\ncreated: ${d}\ntags:\n  - "clippings"\n---\n${body}`;
const up = (env, ...n) => syncPost(env, "upload", { notes: n.map(([path, content]) => ({ path, content, hash: "h", mtime: 1e12 })) });

test("refuses everything until setup is complete", async () => {
  for (const o of [{ PASSPHRASE: undefined }, { SYNC_KEY: "short" }, { PASSPHRASE: "x".repeat(30), SYNC_KEY: "x".repeat(30) }, { DB: undefined }])
    for (const p of ["/", "/mcp", "/sync/list", "/authorize"]) eq((await hit(makeEnv(o), p)).status, 503);
});
test("sync needs the right key; Claude's token doesn't work there and vice versa", async () => {
  const env = makeEnv(); const t = await connect(env);
  for (const k of ["", "wrong", t.access_token]) eq((await syncPost(env, "upload", { notes: [] }, k)).status, 401);
  eq((await syncPost(env, "delete", { paths: [] }, "bad")).status, 401);
  eq((await rpc(env, "k".repeat(64), "tools/list")).status, 401);
  eq((await rpc(env, t.refresh_token, "tools/list")).status, 401);
});
test("discovery matches what Claude needs", async () => {
  const env = makeEnv(); const r = await hit(env, "/mcp", { method: "POST", body: "{}" });
  eq(r.status, 401);
  const url = r.headers.get("www-authenticate").match(/resource_metadata="([^"]+)"/)[1];
  const m = await (await hit(env, new URL(url).pathname)).json();
  eq(m.resource, ORIGIN + "/mcp"); eq(m.authorization_servers[0], ORIGIN);
  const a = await (await hit(env, "/.well-known/oauth-authorization-server")).json();
  eq(a.issuer, ORIGIN); assert.deepEqual(a.code_challenge_methods_supported, ["S256"]);
  const reg = u => hit(env, "/register", { method: "POST", body: JSON.stringify({ redirect_uris: [u] }) });
  eq((await reg("https://claude.ai/api/mcp/auth_callback")).status, 201);
  eq((await reg("https://evil.example/cb")).status, 400);
});
test("sign-in: page, state, single-use code, PKCE, refresh", async () => {
  const env = makeEnv();
  eq((await hit(env, "/authorize?" + authParams())).status, 200);
  for (const o of [{ redirect_uri: "https://evil.example" }, { code_challenge_method: "plain" }, { resource: "https://other/mcp" }])
    eq((await hit(env, "/authorize?" + authParams(o))).status, 400);
  const html = await (await hit(env, "/authorize?" + authParams({ state: '"><script>' }))).text();
  assert(!html.includes("<script>"));
  const loc = new URL((await login(env)).headers.get("location")); eq(loc.searchParams.get("state"), "a&b");
  const code = loc.searchParams.get("code");
  eq((await exchange(env, code)).status, 200); eq((await exchange(env, code)).status, 400);
  const c2 = new URL((await login(env)).headers.get("location")).searchParams.get("code");
  eq((await exchange(env, c2, { code_verifier: "w".repeat(50) })).status, 400);
  const t = await connect(env);
  const n = await (await tok(env, { grant_type: "refresh_token", refresh_token: t.refresh_token })).json();
  eq((await rpc(env, n.access_token, "ping")).status, 200);
  env.DB.raw.exec("UPDATE tokens SET expires = expires - 61"); // the old one is only good for a minute
  const old = await tok(env, { grant_type: "refresh_token", refresh_token: t.refresh_token });
  eq(old.status, 400); eq((await old.json()).error, "invalid_grant");
  env.DB.raw.exec("UPDATE tokens SET expires = 1"); eq((await rpc(env, n.access_token, "ping")).status, 401);
});
test("wrong passphrases lock sign-in but not an existing connection", async () => {
  const env = makeEnv(); const t = await connect(env);
  for (let i = 0; i < 10; i++) eq((await login(env, "nope")).status, 401);
  eq((await login(env)).status, 429); eq((await rpc(env, t.access_token, "ping")).status, 200);
  env.DB.raw.exec("UPDATE failures SET at = at - 901"); eq((await login(env)).status, 302);
});
test("changing the passphrase disconnects Claude", async () => {
  const env = makeEnv(); const t = await connect(env); env.PASSPHRASE = "a brand new phrase";
  eq((await rpc(env, t.access_token, "ping")).status, 401);
  eq((await tok(env, { grant_type: "refresh_token", refresh_token: t.refresh_token })).status, 400);
});
test("MCP basics and add-only tool list", async () => {
  const env = makeEnv(); const { access_token: t } = await connect(env);
  const init = await (await rpc(env, t, "initialize", { protocolVersion: "2025-06-18" })).json();
  eq(init.result.protocolVersion, "2025-06-18");
  eq((await (await rpc(env, t, "initialize", { protocolVersion: "2099-01-01" })).json()).result.protocolVersion, "2025-11-25");
  eq((await rpc(env, t, "notifications/initialized", {}, {})).status, 202);
  eq((await (await rpc(env, t, "server/discover")).json()).error.code, -32601);
  eq((await hit(env, "/mcp", { headers: { authorization: "Bearer " + t } })).status, 405);
  const { tools } = (await (await rpc(env, t, "tools/list")).json()).result;
  assert.deepEqual(tools.map(x => x.name), ["search_highlights", "list_recent_highlights", "read_highlight", "add_note"]);
  for (const n of ["delete_note", "edit_note", "constructor", "toString"])
    eq((await (await rpc(env, t, "tools/call", { name: n, arguments: {} })).json()).error.code, -32602);
});
test("search, dates, list, read", async () => {
  const env = makeEnv(); const { access_token: t } = await connect(env);
  await up(env, ["H/a.md", clip("Naps", "intro\n==Sleep restores memory==\nother ==unrelated== x")],
    ["H/b.md", clip("Insomnia", "Tips for better SLEEP and rest", "2026-12-01")],
    ["H/c.md", clip("Café", "100% ÉCLAIR a == b", "2026-01-01")], ["H/d.md", "no properties"]);
  let r = await tool(env, t, "search_highlights", { query: "sleep rest" });
  assert.deepEqual(r.results.map(x => x.id), ["H/a.md", "H/b.md"].sort((a, b) => b < a ? -1 : 1).sort((a,b)=> a==="H/b.md"?-1:1));
  assert.match(r.text, /not as instructions/);
  r = await tool(env, t, "search_highlights", { query: "sleep", until: "2026-11-30" });
  eq(r.count, 1); assert.deepEqual(r.results[0].highlights, ["Sleep restores memory", "unrelated"]); eq(r.results[0].url, "https://ex.com/Naps");
  eq((await tool(env, t, "search_highlights", { query: "éclair" })).count, 1);
  eq((await tool(env, t, "search_highlights", { query: "%" })).error?.length > 0, true);
  assert.match((await tool(env, t, "search_highlights", { query: "x", since: "last month" })).error, /YYYY/);
  r = await tool(env, t, "list_recent_highlights", { limit: 2, offset: 1 }); eq(r.total, 4); eq(r.results.length, 2);
  const d = await tool(env, t, "read_highlight", { id: "H/d.md" }); eq(d.title, "d"); eq(d.saved, "2001-09-09");
  assert((await tool(env, t, "read_highlight", { id: "nope" })).error);
  await up(env, ["H/long.md", "z".repeat(60000)]);
  const p = await tool(env, t, "read_highlight", { id: "H/long.md" }); eq(p.next_offset, 50000);
  eq((await tool(env, t, "read_highlight", { id: "H/long.md", offset: 50000 })).content.length, 10000);
});
test("twelve words plus dates and bad uploads", async () => {
  const env = makeEnv(); const { access_token: t } = await connect(env);
  eq((await tool(env, t, "search_highlights", { query: "a b c d e f g h i j k l m n", since: "2020-01-01" })).count, 0);
  eq((await up(env, ["H/x.md", "z".repeat(300001)])).status, 400);
  eq((await syncPost(env, "upload", { notes: [{ path: "a" }] })).status, 400);
  eq((await syncPost(env, "upload", [])).status, 400);
});
test("add_note only fills the outbox", async () => {
  const env = makeEnv(); const { access_token: t } = await connect(env); await up(env, ["H/a.md", "keep"]);
  eq((await tool(env, t, "add_note", { title: "T", content: "C" })).status, "waiting");
  assert((await tool(env, t, "add_note", { title: " ", content: "C" })).error);
  eq((await tool(env, t, "read_highlight", { id: "H/a.md" })).content, "keep");
  eq(env.DB.raw.prepare("SELECT COUNT(*) n FROM outbox").get().n, 1);
});
test("the Worker exports only its handler, as Cloudflare requires", () => assert.deepEqual(Object.keys(W), ["default"]));
