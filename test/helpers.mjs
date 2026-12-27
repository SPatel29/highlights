import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
export const ORIGIN = "https://h.example.workers.dev";
export const PASS = "correct horse battery", KEY = "k".repeat(64);
const src = readFileSync(new URL("../worker.js", import.meta.url), "utf8");
export const W = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
// Small stand-in for Cloudflare D1
export function d1() {
  const db = new DatabaseSync(":memory:");
  const stmt = (sql, v = []) => ({
    bind: (...x) => { if (x.length > 100) throw Error("D1 allows 100 params"); if (x.some(y => y === undefined)) throw Error("undefined bind"); return stmt(sql, x); },
    all: async () => ({ results: db.prepare(sql).all(...v).map(r => ({ ...r })) }),
    first: async () => { const r = db.prepare(sql).get(...v); return r ? { ...r } : null; },
    run: async () => { db.prepare(sql).run(...v); return {}; },
  });
  return { raw: db, prepare: s => stmt(s), batch: async l => { for (const s of l) await s.run(); return []; } };
}
export const makeEnv = (o = {}) => ({ DB: d1(), PASSPHRASE: PASS, SYNC_KEY: KEY, ...o });
export const hit = (env, path, init = {}) => W.default.fetch(new Request(ORIGIN + path, { redirect: "manual", ...init }), env);
export const syncPost = (env, r, b, key = KEY) => hit(env, "/sync/" + r, { method: "POST", headers: { authorization: "Bearer " + key }, body: JSON.stringify(b) });
const CB = "https://claude.ai/api/mcp/auth_callback", VER = "v".repeat(50);
export const authParams = (o = {}) => new URLSearchParams({ response_type: "code", client_id: "claude", redirect_uri: CB, code_challenge_method: "S256", code_challenge: createHash("sha256").update(VER).digest("base64url"), state: "a&b", resource: ORIGIN + "/mcp", ...o });
export const login = (env, pass = PASS) => { const p = authParams(); p.set("passphrase", pass); return hit(env, "/authorize", { method: "POST", body: p }); };
export const tok = (env, o) => hit(env, "/token", { method: "POST", body: new URLSearchParams(o) });
export const exchange = (env, code, o = {}) => tok(env, { grant_type: "authorization_code", code, redirect_uri: CB, code_verifier: VER, client_id: "claude", ...o });
export async function connect(env) {
  const r = await login(env); const u = new URL(r.headers.get("location"));
  return (await exchange(env, u.searchParams.get("code"))).json();
}
export const rpc = (env, t, method, params, extra = { id: 1 }) => hit(env, "/mcp", { method: "POST", headers: { authorization: "Bearer " + t }, body: JSON.stringify({ jsonrpc: "2.0", ...extra, method, params }) });
export async function tool(env, t, name, args) {
  const { result } = await (await rpc(env, t, "tools/call", { name, arguments: args })).json();
  const text = result.content[0].text;
  return result.isError ? { error: text } : { text, ...JSON.parse(text.slice(text.indexOf("{"))) };
}
