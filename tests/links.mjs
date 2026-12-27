// Links to us: every way a link can be lost, simulated. No network.
import path from "node:path"; import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), load = (f) => import(pathToFileURL(path.join(root, "worker", f)).href);
const worker = (await load("worker.js")).default, L = await load("links.js");
const D = "test.example", B = "https://blog.example/post", T = "https://test.example/page/"; let pass = 0, fail = 0;
const ok = (n, v, x) => { v ? pass++ : (fail++, console.log("FAIL", n, x === undefined ? "" : JSON.stringify(x).slice(0, 500))); };
const pad = "<p>" + "words about things ".repeat(120) + "</p>", doc = (b, h = "") => `<html><head><title>t</title>${h}</head><body>${pad}${b}</body></html>`;
const good = doc(`<a class=x href="${T}?utm=1#a" rel="noopener"><b>our</b> page</a>`);
const real = Date.now; let clock = real(); Date.now = () => clock;
function world(link = {}) {
  const w = { kv: new Map(), page: good, status: 200, headers: {}, asked: [] };
  const l = { url: B, group: "press", want: { to: T, text: "our page", nf: false, ni: false }, ...link };
  const site = { domain: D, heal: "", registrar: "R", summary: "s", targets: [], products: [], others: [], crawled: "x", sends: [], pages: [{ path: "/", title: "Home", code: 200 }], watch: {} };
  w.kv.set("sites", JSON.stringify([D])); w.kv.set("site:" + D, JSON.stringify(site)); w.kv.set("links:" + D, JSON.stringify({ hosts: [D], links: [l] }));
  w.env = { API_TOKEN: "api", ALERT_TOKEN: "mail", BOARD_PASSWORD: "pw", SESSION_SECRET: "s", BOARD: { async get(k, t) { const v = w.kv.get(k); return v === undefined ? null : t === "json" ? JSON.parse(v) : v; }, async put(k, v) { w.kv.set(k, v); } } };
  w.fetch = async (u, init = {}) => {
    const h = new URL(u).hostname; if (h === "rdap.org") return new Response(JSON.stringify({ events: [{ eventAction: "expiration", eventDate: "2099-01-01T00:00:00Z" }] })); if (h === D) return new Response(doc("home"));
    w.asked.push([u, init.headers]); if (w.dead) throw new Error("no"); const r = new Response(w.page, { status: w.status, headers: w.headers }); Object.defineProperty(r, "url", { value: w.end || u }); return r;
  };
  w.req = (p, o = {}) => { globalThis.fetch = w.fetch; return worker.fetch(new Request("https://board" + p, o), w.env); };
  w.st = () => JSON.parse(w.kv.get("status:" + D));
  w.run = async (hours = 0) => { clock += hours * 3600000; await w.req("/api/run?domain=" + D, { method: "POST", headers: { Authorization: "Bearer api" } }); return w.st(); };
  w.runs = async (n, h = 1) => { let s; for (let i = 0; i < n; i++) s = await w.run(h); return s; };
  w.press = async (f) => { const c = (await w.req("/login", { method: "POST", body: new URLSearchParams({ password: "pw" }) })).headers.get("set-cookie").split(";")[0], x = ((w.st().back || {})[f.path] || {}).seen;
    const r = await w.req("/act", { method: "POST", headers: { Cookie: c }, body: new URLSearchParams({ domain: D, ...(f.do === "linkok" && x ? { seen: JSON.stringify([x.to, x.nf, x.ni, x.text]) } : {}), ...f }) }); return (await w.req(r.headers.get("location"), { headers: { Cookie: c + "; " + r.headers.get("set-cookie").split(";")[0] } })).text(); };
  return w;
}
const msgs = (s) => (s.alerts || []).map((a) => a.msg).join(" | "), rec = (s) => s.back[B];
{ const w = world(); let s = await w.run(); ok("good link is quiet", rec(s).k === "ok" && !(s.alerts || []).length, rec(s)); ok("outside sites are told who is asking", /SelfHealingSite/.test(w.asked[0][1]["User-Agent"]) && !w.asked[0][1]["X-Self-Healing"]);
  await w.runs(5); ok("read once a day, not every run", w.asked.length === 1, w.asked.length); await w.run(24); ok("read again next day", w.asked.length === 2); }
for (const [name, set, k, re, runs, h] of [
  ["link removed", (w) => (w.page = doc("nothing")), "gone", /gone from the page/, 3, 1],
  ["link only in a comment", (w) => (w.page = doc(`<!-- <a href="${T}">our page</a> -->`)), "gone", /gone/, 3, 1],
  ["plain mention without a link", (w) => (w.page = doc("see test.example/page/")), "gone", /gone/, 3, 1],
  ["pointed at another site", (w) => (w.page = doc('<a href="https://rival.example/?r=test.example">our page</a>')), "gone", /gone/, 3, 1],
  ["pointed at another page of ours", (w) => (w.page = doc('<a href="https://test.example/other">our page</a>')), "moved", /now goes to https:\/\/test\.example\/other/, 3, 1],
  ["switched to nofollow", (w) => (w.page = doc(`<a rel='nofollow noopener' href='${T}'>our page</a>`)), "nofollow", /nofollow/, 3, 1],
  ["whole page nofollow", (w) => (w.headers = { "X-Robots-Tag": "nofollow" }), "nofollow", /nofollow/, 3, 1],
  ["page noindexed", (w) => (w.page = good.replace("<title>", '<meta name="robots" content="noindex,follow"><title>')), "noindex", /not to index/, 3, 1],
  ["noindex in the header", (w) => (w.headers = { "X-Robots-Tag": "noindex" }), "noindex", /not to index/, 3, 1],
  ["page deleted", (w) => (w.status = 404), "down", /error 404/, 15, 1],
  ["site dead", (w) => (w.dead = true), "down", /doesn't open/, 15, 1],
  ["hosting suspended", (w) => { w.page = "<title>Account Suspended</title>"; w.end = "https://blog.example/cgi-sys/suspendedpage.cgi"; }, "down", /suspended/, 15, 1],
]) {
  const w = world(); await w.run(); set(w); clock += 24 * 3600000; let s = await w.run(1); ok(name + ": quiet at first", !(s.alerts || []).length, s.alerts);
  s = await w.runs(runs, h); ok(name + ": one morning email", s.alerts?.length === 1 && !s.alerts[0].urgent && re.test(msgs(s)) && rec(s).k === k, [s.alerts, rec(s)]);
  s = await w.runs(3, 24); ok(name + ": not repeated", s.alerts.length === 1, s.alerts);
  const pg = await w.press({ do: "x" }); ok(name + ": on the board", pg.includes("Stop watching this link") && pg.includes("lost or changed"));
  w.page = good; w.status = 200; w.headers = {}; w.dead = false; w.end = ""; s = await w.run(24); ok(name + ": all clear", s.alerts.length === 2 && /fine again/.test(msgs(s)), s.alerts);
}
{ const w = world(); await w.run(); w.status = 500; await w.run(24); await w.runs(5, 1); w.status = 200; const s = await w.run(1); ok("short outage never emails", !(s.alerts || []).length, s.alerts); }
{ const w = world(); await w.run(); w.status = 403; const s = await w.runs(5, 24); ok("shut out is not lost", rec(s).k === "blocked" && !(s.alerts || []).length, rec(s));
  w.page = doc("Just a moment..."); w.status = 200; ok("challenge page is not lost", rec(await w.run(24)).k === "blocked"); }
{ const w = world(); await w.run(); w.page = doc('<a href="https://test.example/other">our page</a>'); await w.run(24); await w.runs(3); await w.press({ do: "linkok", path: B }); const s = await w.run(1); ok("keep it like this", rec(s).k === "ok" && JSON.parse(w.kv.get("links:" + D)).links[0].want.to.endsWith("/other"), rec(s));
  await w.press({ do: "linkoff", path: B }); ok("stop watching", !(await w.run(24)).back[B]); const pg = await w.press({ do: "linkon", path: B }); ok("watch again", pg.includes("watches that link again") && !!(await w.run(1)).back[B]); }
{ const w = world({ group: "redirect", want: { to: "https://test.example/", text: "", nf: false, ni: false } }); w.end = "https://test.example/"; ok("old domain redirect ok", rec(await w.run()).k === "ok"); w.end = B; await w.run(24); const s = await w.runs(3); ok("old domain stops redirecting", /no longer sends visitors/.test(msgs(s)), s.alerts); }
{ const l = L.linksTo('<a href="https://sub.test.com/">no</a><a href="//test.com">yes</a>', ["test.com"]); ok("short links read, other hosts skipped", l.length === 1, l); }
{ const w = world(); await w.run(); w.dead = true; await w.run(24); w.dead = false; w.status = 403; const s = await w.runs(4, 20); ok("no answer then shut out is not lost", rec(s).k === "blocked" && !(s.alerts || []).length, rec(s)); }
{ const w = world(); w.kv.set("links:" + D, "{broken"); const s = await w.run(); ok("a broken list can't stop the board", s.lastRun && s.linksErr, s.linksErr); }
{ const w = world({ url: B + '"><script>x</script>', note: "<b>" }); await w.run(); ok("addresses are escaped", !(await w.press({ do: "x" })).includes("<script>x")); }
{ const fd = (k, r, t) => L.fold(r, { k, why: k }, t), H = 3600000; let r = null, t = 0; const ev = []; for (const k of ["gone", "gone", "gone", "down", "ok"]) { const o = fd(k, r, (t += 2 * H)); r = o.rec; ev.push(o.event); } ok("lost, then down, then fine: told lost once and fine once", ev.join() === ",,lost,,back", ev); }
{ const l = L.linksTo("\u0130".repeat(8) + '<a href="https://test.example/x">t</a>', [D]); ok("Turkish letters don't hide a link", l.length === 1 && l[0].text === "t", l); }
{ const w = world(); await w.run(); w.page = doc('<a href="https://test.example/other">our page</a>'); await w.run(24); await w.runs(3); const old = JSON.stringify(["https://test.example/other", false, false, "our page"]); w.page = doc('<a href="https://test.example/third">our page</a>'); await w.run(24);
  const pg = await w.press({ do: "linkok", path: B, seen: old }); ok("keeping a link that changed again is refused", /link changed again/.test(pg) && JSON.parse(w.kv.get("links:" + D)).links[0].want.to === T); }
Date.now = real; console.log(pass + " passed, " + fail + " failed"); process.exit(fail ? 1 : 0);
