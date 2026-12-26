// Simulated failures for every detector, and every button with its undo. No network: fake site, hosting and storage.
//
import path from "node:path";
import { helper, sha } from "./helper.mjs";
import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const load = (f) => import(pathToFileURL(path.join(root, "worker", f)).href);
const worker = (await load("worker.js")).default, lib = await load("lib.js");
const D = "test.example", DOC = "/home/u/test.example", MONEY = "https://money.example/page";
let pass = 0, fail = 0;
const ok = (name, v, extra) => { v ? pass++ : fail++; if (!v) console.log("FAIL", name, extra === undefined ? "" : JSON.stringify(extra).slice(0, 600)); };

const filler = "Plain words about testing pages for a long time. ".repeat(20);
const html = (p, title, o = {}) => `<!doctype html><html><head><title>${title}</title><link rel="canonical" href="${o.canon || "https://" + D + p}">${o.head || ""}<script src="/site.js?v=1" defer></script></head><body><p>${o.text || filler}</p><form action="/join"></form>${o.body || ""}<a href="${MONEY}">money</a></body></html>`;
const HT = "Options -Indexes\nErrorDocument 404 /404.php\n<IfModule mod_rewrite.c>\nRewriteEngine On\nRewriteRule ^lander/?$ https://test.example/? [R=301,L]\n</IfModule>\n# BEGIN cPanel-generated php ini directives, do not edit\nA 1\n# END cPanel-generated php ini directives, do not edit\n";

function world() {
  const files = { "index.html": html("/", "Home"), "about.html": html("/about", "About us"), "red-shoes-guide.html": html("/red-shoes-guide", "Red Shoes Guide"), "robots.txt": "User-agent: *\nDisallow: /private/\n", "site.js": "let a=1;", ".htaccess": HT };
  const w = { files, backups: {}, headers: {}, status: {}, refuse: false, kv: new Map(), ignoreHt: false, lastHeaders: null };
  const J = (o) => new Response(JSON.stringify(o));
  w.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === "rdap.org") return J({ events: [{ eventAction: "expiration", eventDate: w.expiry || "2099-01-01T00:00:00Z" }] });
    if (u.hostname === "money.example") return new Response("ok");
    if (u.hostname === D) {
      w.lastHeaders = init.headers;
      if (w.dead) throw new Error("connect failed");
      const p = u.pathname;
      if (!w.ignoreHt) for (const r of lib.listRedirects(files[".htaccess"] || "")) if (p === r.from) return new Response(null, { status: 301, headers: { Location: `https://${D}${r.to}` } });
      if (w.htBreaks && (files[".htaccess"] || "").includes("self-healing")) return new Response("err", { status: 500 });
      const f = p === "/" ? "index.html" : files[p.slice(1)] !== undefined ? p.slice(1) : p.slice(1) + ".html";
      if (files[f] === undefined) return new Response("no", { status: 404 });
      return new Response(files[f], { headers: w.headers[p] || {} });
    }
    throw new Error("unexpected " + url);
  };
  const site = { domain: D, heal: "auto", docroot: DOC, registrar: "R", summary: "s", targets: [], products: ["Money"], others: [], crawled: "x", sends: [{ href: MONEY, show: "m", text: "money", on: ["/about"] }], files: ["/robots.txt", "/site.js"], feed: ["/"], pages: [["/", "Home"], ["/about", "About us"], ["/red-shoes-guide", "Red Shoes Guide"]].map(([path, title]) => ({ path, title, code: 200 })), watch: { "/about": [MONEY] }, targets_check: [MONEY] };
  const man = { files: {}, htaccess: { sha256: sha(HT) } };
  const put = (id, f) => { man.files[id] = { file: f, size: Buffer.byteLength(files[f]), sha256: sha(files[f]) }; if (f.endsWith(".html")) man.files[id].sig = lib.signature(files[f], D); w.kv.set(`snap:${D}:${id}`, files[f]); };
  put("/", "index.html"); put("/about", "about.html"); put("/red-shoes-guide", "red-shoes-guide.html"); put("/robots.txt", "robots.txt"); put("/site.js", "site.js");
  w.kv.set(`snap:${D}:.htaccess`, HT); w.kv.set("sites", JSON.stringify([D])); w.kv.set("site:" + D, JSON.stringify(site)); w.kv.set("snapman:" + D, JSON.stringify(man));
  w.env = { WAIT_MS: 0, API_TOKEN: "api", ALERT_TOKEN: "mail", BOARD_PASSWORD: "pw", SESSION_SECRET: "s", AGENT_TOKEN: "g", BOARD: {
    async get(k, t) { if (!w.kv.has(k)) return null; const b = Buffer.from(w.kv.get(k)); return t === "arrayBuffer" ? b.buffer.slice(b.byteOffset, b.byteOffset + b.length) : t === "json" ? JSON.parse(b.toString()) : b.toString(); },
    async put(k, v) { w.kv.set(k, typeof v === "string" ? v : Buffer.from(v)); } } };
  const use = () => { globalThis.fetch = w.fetch; };
  w.req = async (p, o = {}) => { use(); return worker.fetch(new Request("https://board" + p, o), w.env); };
  const look = (p) => { for (const r of lib.listRedirects(files[".htaccess"] || "")) if (!w.ignoreHt && p === r.from) return [301, `https://${D}${r.to}`]; return [w.htBreaks && (files[".htaccess"] || "").includes("self-healing") ? 500 : 200, ""]; };
  w.helper = () => (w.noHelper ? [] : helper({ call: w.req, domain: D, secret: "g", files, backups: w.backups, serve: look, refuse: w.refuse }));
  w.run = async (n = 1) => { for (let i = 0; i < n; i++) { await w.helper(); await w.req("/api/run?domain=" + D, { method: "POST", headers: { Authorization: "Bearer api" } }); await w.helper(); } return w.st(); };
  w.st = () => JSON.parse(w.kv.get("status:" + D));
  w.man = () => JSON.parse(w.kv.get("snapman:" + D));
  w.press = async (f) => { const l = await w.req("/login", { method: "POST", body: new URLSearchParams({ password: "pw" }) }); const r = await w.req("/act", { method: "POST", headers: { Cookie: l.headers.get("set-cookie").split(";")[0] }, body: new URLSearchParams({ domain: D, ...f }) }); const t = await r.text(); w.did = (await w.helper()).join("; "); return t; };
  w.snap = (id) => String(w.kv.get(`snap:${D}:${id}`));
  return w;
}
const urgent = (s) => (s.alerts || []).filter((a) => a.urgent).map((a) => a.msg).join(" | ");

{ const w = world(); const s = await w.run(3);
  ok("healthy site is quiet", !Object.keys(s.held || {}).length && !(s.alerts || []).length && !s.log.length, s);
  ok("own checks carry the skip mark", w.lastHeaders["X-Self-Healing"] === "1");
  const page = await (await w.req("/", {})).text(); ok("board needs a password", page.includes('type="password"')); }

// every risky change: held, alerted once, approved copy untouched
const base = (o) => html("/red-shoes-guide", "Red Shoes Guide", o);
for (const [name, body, re] of [
  ["outside script", base({ body: '<script src="https://evil.example/x.js"></script>' }), /New script loads from https:\/\/evil/],
  ["inline script", base({ body: "<script>steal()</script>" }), /New or changed code/],
  ["unclosed script", base({ body: "<script src=//evil.example/x.js>" }), /script|code/i],
  ["iframe", base({ body: '<iframe src="https://evil.example/"></iframe>' }), /embedded frame/],
  ["form destination", base({}).replace('action="/join"', 'action="https://evil.example/f"'), /form now sends to https:\/\/evil/],
  ["onclick code", base({ body: '<b onclick="x()">hi</b>' }), /link or button/],
  ["meta refresh", base({ head: '<meta http-equiv="refresh" content="0;url=https://evil.example">' }), /sends visitors on/],
  ["noindex tag", base({ head: '<meta name="robots" content="noindex, follow">' }), /noindex/],
  ["googlebot none", base({ head: '<meta content=none name=googlebot>' }), /noindex/],
  ["canonical", base({ canon: "https://evil.example/" }), /canonical address changed/],
  ["spam words", base({ text: filler + " best online casino" }), /Spam words/],
  ["gutted page", base({ text: "gone" }), /Lost \d+% of its text/],
]) {
  const w = world(), good = w.files["red-shoes-guide.html"]; w.files["red-shoes-guide.html"] = body;
  const s = await w.run(3), h = (s.held || {})["/red-shoes-guide"];
  ok(name + ": held", h && h.urgent && re.test(h.reasons.join("|")), h);
  ok(name + ": one urgent alert", (s.alerts || []).filter((a) => a.urgent).length === 1, s.alerts);
  ok(name + ": approved copy untouched", w.snap("/red-shoes-guide") === good);
}
{ const w = world(); const good = w.files["index.html"]; w.files["index.html"] = html("/", "Home", { text: filler + "a new video today" });
  let s = await w.run(1); ok("feed page text update saves itself", !Object.keys(s.held || {}).length && !(s.alerts || []).length && w.snap("/") !== good && w.man().files["/"].sha256 === sha(w.files["index.html"]), s);
  const g2 = w.files["index.html"]; w.files["index.html"] = html("/", "Home", { body: "<script>bad()</script>" }); s = await w.run(1);
  w.files["index.html"] = html("/", "Home", { text: filler + "hour two", body: "<script>bad()</script>" }); s = await w.run(1);
  ok("feed page injection held, one alert across hourly rewrites", s.held["/"].urgent && s.alerts.length === 1 && w.snap("/") === g2, s.alerts);
  w.files["index.html"] = g2; s = await w.run(1); ok("hold clears when the page matches again", !s.held["/"]); }
{ const w = world(); w.files["red-shoes-guide.html"] = base({ text: filler + "extra line" }); const s = await w.run(1), h = s.held["/red-shoes-guide"];
  ok("ordinary edit waits, not urgent", h && !h.urgent && h.diff.now.includes("extra line") && !urgent(s) && s.alerts.length === 1, h);
  const out = await w.press({ do: "approve", path: "/red-shoes-guide" });
  ok("keep it: becomes approved copy", out.includes("now the approved copy") && w.snap("/red-shoes-guide") === w.files["red-shoes-guide.html"] && !Object.keys((await w.run(1)).held).length);
  await w.press({ do: "undo", id: 1 }); ok("undo keep: older copy approved again, change waits again", !w.snap("/red-shoes-guide").includes("extra line") && !!(await w.run(1)).held["/red-shoes-guide"]); }
{ const w = world(), good = w.files["about.html"], bad = html("/about", "About us", { body: '<script src="https://evil.example/x.js"></script>' }); w.files["about.html"] = bad; await w.run(1);
  const out = await w.press({ do: "putback", path: "/about" }); ok("put back: live again, bad copy backed up", w.files["about.html"] === good && Object.values(w.backups).includes(bad), out.slice(0, 200));
  await w.press({ do: "undo", id: 1 }); ok("undo put back", w.files["about.html"] === bad);
  w.files["about.html"] = bad; await w.run(1); w.refuse = true; const o2 = await w.press({ do: "putback", path: "/about" }); ok("refused upload is reported, change still waits", /within 5 minutes/.test(o2) && /could not be put back/.test(urgent(w.st())) && !!w.st().held["/about"]); }
{ const w = world(); w.headers["/red-shoes-guide"] = { "X-Robots-Tag": "noindex" }; let s = await w.run(1); ok("header noindex: first sight is quiet", !(s.alerts || []).length); s = await w.run(2);
  ok("header noindex: one alert", s.alerts.length === 1 && /X-Robots-Tag/.test(urgent(s)), s.alerts); const pg = await w.press({ do: "x" }); ok("header noindex shows on the board", pg.includes("Hidden from Google because"));
  w.headers = {}; s = await w.run(1); ok("header noindex: all clear", /can be indexed again/.test(urgent(s))); }
{ const w = world(); w.headers["/about"] = { Link: '<https://else.example/>; rel="canonical"' }; ok("header canonical", /names another address/.test(urgent(await w.run(2)))); }
{ const w = world(); w.files["robots.txt"] = "User-agent: *\nDisallow: /\n"; ok("robots.txt blocks all", /blocks Google from the whole site/.test(urgent(await w.run(1)))); }
{ const w = world(); w.files["robots.txt"] += "Allow: /x\n"; const s = await w.run(1); ok("robots.txt small change waits", s.held["/robots.txt"] && !s.held["/robots.txt"].urgent); }
{ const w = world(); delete w.files["robots.txt"]; await w.run(2); ok("missing robots.txt restored", w.files["robots.txt"]?.includes("private")); }
{ const w = world(); w.files["site.js"] += "evil()"; ok("shared script file", /Every page loads this file/.test(urgent(await w.run(1)))); }
{ const w = world(); w.files[".htaccess"] = HT.replace("A 1", "A 2"); ok("cPanel's own block is ignored", !Object.keys((await w.run(1)).held || {}).length);
  w.files[".htaccess"] = HT + "RewriteRule ^x https://evil.example/ [L]\n"; const s = await w.run(2); ok("server rules change held", s.held?.[".htaccess"]?.diff.now.includes("evil") && /server rules/.test(urgent(s)), [s.held, s.blindWhy]);
  await w.press({ do: "putback", path: ".htaccess" }); ok("server rules put back", w.files[".htaccess"] === HT); }
{ const w = world(), good = w.files["about.html"]; w.files["about.html"] = good.replace(MONEY, "https://m0ney.example/page"); const s = await w.run(2);
  ok("money link swapped, same size: healed", w.files["about.html"] === good && s.log.some((l) => l.kind === "fix"), s.log); ok("self-fix goes to the morning email", s.alerts.length === 1 && !s.alerts[0].urgent, s.alerts); }
{ const w = world(); delete w.files["about.html"]; const s = await w.run(2); ok("missing page healed", !!w.files["about.html"] && s.urls["/about"].f === 0); }
{ const w = world(); delete w.files["about.html"]; w.refuse = true; let s = await w.run(3); ok("page that can't be fixed: one urgent alert", s.alerts.filter((a) => a.urgent).length === 1, s.alerts);
  w.files["about.html"] = html("/about", "About us"); s = await w.run(1); ok("then an all clear", /works again/.test(urgent(s))); }
{ const w = world(); await w.run(1); w.dead = true; let s = await w.run(3); ok("site down: one alert", s.alerts.length === 1 && /is down/.test(s.alerts[0].msg), s.alerts);
  await w.req("/api/alerts", { headers: { Authorization: "Bearer mail" } }); let h = await w.req("/health"); ok("health says a site is down", h.status === 503 && /down/.test(await h.text()));
  w.dead = false; await w.run(1); h = await w.req("/health"); ok("health recovers", h.status === 200, await h.clone().text());
  const o = w.st(); o.lastRun = new Date(Date.now() - 80 * 60000).toISOString(); w.kv.set("status:" + D, JSON.stringify(o)); h = await w.req("/health"); ok("health says checks stopped", h.status === 503 && /stopped/.test(await h.text()));
  await w.run(1); w.kv.set("mailbeat", new Date(Date.now() - 4 * 3600000).toISOString()); h = await w.req("/health"); ok("health says mailer stopped", /mailer/.test(await h.text())); }
{ const w = world(); w.noHelper = true; const s = await w.run(10); ok("helper never checks in: one alert", s.alerts.length === 1 && /helper on the server has not checked in/.test(s.alerts[0].msg), s.alerts); }
{ const w = world(); w.expiry = new Date(Date.now() + 6.5 * 86400000).toISOString(); ok("domain expiry alert", /runs out in 6 days/.test(urgent(await w.run(1)))); }
{ const w = world(); await w.run(1); const post = (rows, t = "mail") => w.req("/api/404", { method: "POST", headers: { Authorization: "Bearer " + t }, body: JSON.stringify({ domain: D, rows }) });
  ok("404 intake needs its key", (await post([], "wrong")).status === 401); ok("mailer key can't open the full state", (await w.req("/api/state", { headers: { Authorization: "Bearer mail" } })).status === 401);
  await post([{ path: "/red-shoe-guide", n: 4, last: "2026-12-23" }, { path: "/zzz-qqq", n: 9 }, { path: "/once", n: 1 }, { path: "/wp-login.php", n: 50 }, { path: '/<script>alert(1)</script>', n: 9 }, { path: "/linked", n: 1, refs: { "blog.example/post": 1, "<img>": 4 } }, { path: "/about", n: 9 }]);
  const nf = JSON.parse(w.kv.get("nf:" + D)); ok("probes, junk and live pages left out", Object.keys(nf).sort().join() === "/linked,/once,/red-shoe-guide,/zzz-qqq", Object.keys(nf)); ok("referrer junk dropped", Object.keys(nf["/linked"].refs).join() === "blog.example/post");
  ok("good match suggested", nf["/red-shoe-guide"].best?.to === "/red-shoes-guide" && nf["/red-shoe-guide"].best.score > 85, nf["/red-shoe-guide"]); ok("no match stays a 404", nf["/zzz-qqq"].best === null);
  const pg = await w.press({ do: "x" }); ok("one-visit address not shown", !pg.includes("<h3>/once") && pg.includes("<h3>/red-shoe-guide"));
  ok("chain or loop refused", /isn&#39;t one of the site/.test(await w.press({ do: "redirect", path: "/red-shoe-guide", to: "/red-shoe-guide" })) && /working page/.test(await w.press({ do: "redirect", path: "/about", to: "/" })));
  let out = await w.press({ do: "redirect", path: "/red-shoe-guide", to: "/red-shoes-guide" }); ok("redirect live", out.includes("within 5 minutes") && w.files[".htaccess"].includes("RewriteRule ^red-shoe-guide/?$ https://test.example/red-shoes-guide [R=301,L]"), out.match(/say bad[^<]*/));
  ok("our own redirect isn't flagged", !(await w.run(3)).held?.[".htaccess"]);
  const id = w.st().undo[0].id; await w.press({ do: "undo", id }); ok("undo redirect", w.files[".htaccess"] === HT, w.files[".htaccess"]);
  w.htBreaks = true; w.ignoreHt = true; out = await w.press({ do: "redirect", path: "/red-shoe-guide", to: "/red-shoes-guide" }); ok("redirect that breaks the site is rolled back", /went straight back/.test(w.did) && w.files[".htaccess"] === HT);
  w.htBreaks = false; w.files[".htaccess"] = HT + "X 1\n"; out = await w.press({ do: "redirect", path: "/red-shoe-guide", to: "/red-shoes-guide" }); ok("no redirect while server rules differ", /approved copy|wait/.test(out)); }
{ const w = world(); w.files["red-shoes-guide.html"] = base({ body: '<iframe src="https://evil.example/&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"></iframe>', text: filler }).replace("<title>Red Shoes Guide", "<title><img src=x onerror=alert(2)>"); await w.run(1); const pg = await w.press({ do: "x" }); ok("board never runs page content", !/<img src=x/i.test(pg) && pg.includes("&lt;img")); }
{ // alarms straight from Cloudflare
  const w = world(), got = []; w.env.ALERT_WEBHOOK = "https://hooks.slack.com/x"; const site = w.fetch; w.fetch = async (u, i) => (u.startsWith("https://hooks") ? (got.push(JSON.parse(i.body).text), new Response("ok", { status: w.hookDown ? 500 : 200 })) : site(u, i));
  const cron = async () => { globalThis.fetch = w.fetch; let p; await worker.scheduled({}, w.env, { waitUntil: (x) => (p = x) }); await p; }, old = () => { const s = w.st(); s.lastRun = new Date(Date.now() - 20 * 60000).toISOString(); w.kv.set("status:" + D, JSON.stringify(s)); };
  await cron(); ok("quiet site sends nothing", !got.length, got); const t = w.st().lastRun; await cron(); ok("a site is not checked again within 13 minutes", w.st().lastRun === t);
  w.dead = true; w.hookDown = true; old(); await cron(); old(); await cron(); ok("site down goes out from Cloudflare", got.length === 1 && /is down/.test(got[0]), got); w.hookDown = false; await cron(); ok("tried again when the webhook was away", got.length === 2); await cron(); ok("then sent once", got.length === 2, got);
  w.kv.set("mailbeat", new Date(Date.now() - 4 * 3600000).toISOString()); await cron(); await cron(); ok("a silent mailer is reported once", got.length === 3 && /gone quiet/.test(got[2]), got); }
{ const w = world(), f = w.fetch; w.fetch = async (u, i) => (u.startsWith("https://rdap.org/domain/test.example") ? new Response("no", { status: 404 }) : u.startsWith("https://rdap.org/") ? new Response("no", { status: 404 }) : f(u, i)); const s = await w.run(1); ok("no renewal date is not an alarm", !(s.alerts || []).length && /RDAP 404/.test(s.expiry.err), s.expiry); }
{ const s = lib.signature('<a href="https://www.x.example/a">a</a><a href="https://x.example/b">b</a><a href="https://y.example/">y</a>', "www.x.example"); ok("a www site knows its own links", s.sites.join() === "y.example", s.sites); }
console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
