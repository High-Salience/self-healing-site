// A site whose pages are folders (/page/ = page/index.html). No network.
import path from "node:path"; import fs from "node:fs"; import os from "node:os"; import http from "node:http"; import { spawn } from "node:child_process"; import { fileURLToPath, pathToFileURL } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), load = (f) => import(pathToFileURL(path.join(root, "worker", f)).href);
import { helper, sha } from "./helper.mjs";
const worker = (await load("worker.js")).default, lib = await load("lib.js");
const D = "t.example", DOC = "/home/u/t.example";
let pass = 0, fail = 0; const ok = (n, v, x) => { v ? pass++ : fail++; if (!v) console.log("FAIL", n, JSON.stringify(x ?? "").slice(0, 500)); };
const html = (p, t, o = {}) => `<!doctype html><html><head><title>${t}</title>${o.head || ""}<link rel="canonical" href="https://${D}${p}"></head><body>${"Plain words about pages. ".repeat(30)}${o.text || ""}</body></html>`;
const HT = "RewriteEngine On\nRewriteRule ^old/?$ https://t.example/about/ [R=301,L]\n";
const files = { "index.html": html("/", "Home"), "about/index.html": html("/about/", "About us"), "guides/red-shoes/index.html": html("/guides/red-shoes/", "Red Shoes"), "robots.txt": "User-agent: *\nAllow: /\n", "sitemap.xml": "<sitemapindex><loc>a</loc><loc>b</loc></sitemapindex>", "assets/site.js": "let a=1;", ".htaccess": HT };
const good = { ...files }, kv = new Map(), asked = []; let cached = {};
const J = (o) => new Response(JSON.stringify(o)), backups = {};
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url);
  if (u.hostname === "rdap.org") return J({ events: [{ eventAction: "expiration", eventDate: "2099-01-01T00:00:00Z" }] });
  asked.push(u.pathname + u.search); const p = u.pathname;
  if (!u.search && cached[p]) return new Response(cached[p]); // Cloudflare's stored copy
  for (const r of lib.listRedirects(files[".htaccess"])) if (p.replace(/\/$/, "") === r.from) return new Response(null, { status: 301, headers: { Location: `https://${D}${r.to}` } });
  const f = p === "/" ? "index.html" : p.endsWith("/") ? p.slice(1) + "index.html" : p.slice(1);
  if (files[f] === undefined) return new Response("no", { status: 404 });
  return new Response(files[f]);
};
const BOARD = { get: async (k, t) => { const v = kv.get(k); if (v === undefined) return null; const b = Buffer.from(v); return t === "json" ? JSON.parse(b) : t === "arrayBuffer" ? b.buffer.slice(b.byteOffset, b.byteOffset + b.length) : b.toString(); }, put: async (k, v) => void kv.set(k, typeof v === "string" ? Buffer.from(v) : Buffer.from(v)) };
const env = { BOARD, API_TOKEN: "a", ALERT_TOKEN: "m", SESSION_SECRET: "s", BOARD_PASSWORD: "p", WAIT_MS: 0, AGENT_TOKEN: "g" };
const pages = ["/", "/about/", "/guides/red-shoes/"], shared = ["/robots.txt", "/sitemap.xml", "/assets/site.js"];
const site = { domain: D, heal: "auto", docroot: DOC, files: shared, always: ["/about/"], feed: [], products: [], targets: [], sends: [], others: [], watch: {}, targets_check: [], summary: "", crawled: "", pages: pages.map((p) => ({ path: p, title: p, code: 200 })) };
const fileOf = (p) => (p.endsWith("/") ? p.slice(1) + "index.html" : p.slice(1)), man = { files: {} };
for (const p of [...pages, ...shared]) { const b = files[fileOf(p)]; man.files[p] = { file: fileOf(p), size: Buffer.byteLength(b), sha256: sha(b) }; kv.set(`snap:${D}:${p}`, Buffer.from(b)); }
kv.set(`snap:${D}:.htaccess`, Buffer.from(HT)); kv.set("sites", Buffer.from(JSON.stringify([D]))); kv.set("site:" + D, Buffer.from(JSON.stringify(site))); kv.set("snapman:" + D, Buffer.from(JSON.stringify(man)));
const call = (p, o = {}) => worker.fetch(new Request("https://b.example" + p, o), env), H = (t) => ({ Authorization: "Bearer " + t });
const look = (p) => { for (const r of lib.listRedirects(files[".htaccess"])) if (p === r.from) return [301, `https://${D}${r.to}`]; return [200, ""]; }, help = () => helper({ call, domain: D, secret: "g", files, backups, serve: look });
const run = async () => { await help(); await one(); await help(); }, one = () => call("/api/run?domain=" + D, { method: "POST", headers: H("a") }), state = async () => (await (await call("/api/state", { headers: H("a") })).json()).sites[0];
const login = await call("/login", { method: "POST", body: new URLSearchParams({ password: "p" }) }), cookie = login.headers.get("Set-Cookie").split(";")[0];
const press = async (b) => { const x = await call("/act", { method: "POST", headers: { Cookie: cookie }, body: new URLSearchParams({ domain: D, ...(b.do === "putback" ? { sha: ((JSON.parse(kv.get("status:" + D)).held || {})[b.path] || {}).sha || "" } : {}), ...b }) }), t = await (await call(x.headers.get("location"), { headers: { Cookie: cookie + "; " + x.headers.get("set-cookie").split(";")[0] } })).text(); await help(); return t; };
await run(); let s = await state(); ok("healthy site is quiet", !s.down.length && !s.held.length && s.checked === 6, s);
delete files["guides/red-shoes/index.html"]; await run(); await run(); ok("missing folder page put back", files["guides/red-shoes/index.html"] === good["guides/red-shoes/index.html"] && !(await state()).down.length, await state());
files["about/index.html"] = html("/about/", "About us", { head: '<meta name="robots" content="noindex">' }); await run(); s = await state(); ok("noindex on a money page is held, urgent, seen on the next run", s.held[0]?.id === "/about/" && s.held[0].urgent, s.held);
await press({ do: "putback", path: "/about/" }); await run(); ok("put back works, old copy saved", files["about/index.html"] === good["about/index.html"] && Object.keys(backups).some((k) => k.endsWith("about__index.html")) && !(await state()).held.length, Object.keys(backups));
cached["/assets/site.js"] = "let a=1;"; files["assets/site.js"] = "evil()"; await run(); s = await state(); ok("bad site.js seen through Cloudflare's stored copy", s.held.some((h) => h.id === "/assets/site.js" && h.urgent), s.held);
await press({ do: "putback", path: "/assets/site.js" }); await run(); ok("site.js put back", files["assets/site.js"] === good["assets/site.js"] && !(await state()).held.length);
{ const was = files["sitemap.xml"], dated = "<sitemapindex><loc>a</loc><lastmod>2026-12-25</lastmod><loc>b</loc></sitemapindex>"; files["sitemap.xml"] = dated; await run(); s = await state(); ok("main sitemap: moved dates are kept without a hold", !s.held.length && Buffer.from(kv.get("snap:" + D + ":/sitemap.xml")).toString() === dated, s.held); files["sitemap.xml"] = was; await run(); }
files["sitemap.xml"] = "<sitemapindex><loc>a</loc></sitemapindex>"; await run(); s = await state(); ok("sitemap losing entries is urgent and says so", s.held[0]?.urgent && /lost 1 of 2/.test(s.held[0].reasons[0]), s.held); await press({ do: "putback", path: "/sitemap.xml" }); await run();
const r404 = await (await call("/api/404", { method: "POST", headers: H("m"), body: JSON.stringify({ domain: D, rows: [{ path: "/guide/red-shoe/", n: 4 }, { path: "/about", n: 9 }] }) })).json(); s = await state();
ok("404 counted, real page without its slash is not", r404.kept === 1 && s.dead_addresses[0]?.path === "/guide/red-shoe", [r404, s.dead_addresses]); ok("suggests the folder address", s.dead_addresses[0]?.suggested?.to === "/guides/red-shoes/", s.dead_addresses);
let t = await press({ do: "redirect", path: "/guide/red-shoe", to: "/guides/red-shoes/" }); ok("redirect goes live on the folder address", /within 5 minutes/.test(t) && lib.listRedirects(files[".htaccess"])[0]?.to === "/guides/red-shoes/", files[".htaccess"]);
t = await press({ do: "redirect", path: "/about", to: "/guides/red-shoes/" }); ok("a working page can't be redirected by leaving off its slash", /is a working page/.test(t));
files[".htaccess"] += "RewriteRule . https://bad.example/\n"; await run(); await run(); ok("changed server rules held", (await state()).held.some((h) => h.id === ".htaccess" && h.urgent));
kv.delete("mailbeat"); await call("/api/alerts?quiet=1", { headers: H("m") }); ok("hourly report doesn't stand in for the mailer", !kv.has("mailbeat")); await call("/api/alerts", { headers: H("m") }); ok("mailer does count", kv.has("mailbeat"));
kv.set("site:" + D, Buffer.from(JSON.stringify({ ...site, heal: "watch" }))); files["about/index.html"] = html("/about/", "New title"); await run(); s = await state(); ok("watch only: change still held", s.held.some((h) => h.id === "/about/"), s.held); await press({ do: "putback", path: "/about/" }); ok("watch only: nothing is written", files["about/index.html"].includes("New title"));

// the hourly host report on folder pages
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sh-")), web = path.join(dir, "web"); let got = null; const lookAt = [];
const srv = http.createServer(async (q, r) => { let b = ""; for await (const c of q) b += c; const p = q.url.split("?")[0]; lookAt.push(q.url); if (p === "/api/alerts") return r.end(JSON.stringify({ sites: [{ domain: D, held_ids: [], map_ok: "" }] })); if (p === "/api/report") { got = JSON.parse(b); return r.end('{"ok":true}'); } const f = path.join(web, p, "index.html"); if (!p.endsWith("/") || !fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.end(fs.readFileSync(f)); }).listen(0);
await new Promise((r) => srv.once("listening", r)); const B = `http://127.0.0.1:${srv.address().port}`, w = (p, b) => { fs.mkdirSync(path.dirname(path.join(web, p)), { recursive: true }); fs.writeFileSync(path.join(web, p), b); };
const pg = (p, b = "") => w(p + "index.html", `<html><head><title>P ${p}</title><link rel="canonical" href="${B}${p}"></head><body><script src="assets/site.js"></script> ${b}</body></html>`), map = (l) => `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${l.map((p) => `<url><loc>${B}${p}</loc></url>`).join("")}</urlset>`;
pg("/"); pg("/a/"); pg("/b/c/"); pg("/new/"); pg("/sitemap/", '<a href="/">h</a><a href="../a/">a</a><a href="../b/c/">c</a><a href="./">s</a><i id="x"></i>'); w("sitemap-pages.xml", map(["/", "/a/", "/b/c/", "/sitemap/"]));
fs.copyFileSync(path.join(root, "host", "report.php"), path.join(dir, "report.php")); fs.writeFileSync(path.join(dir, "config.php"), `<?php return ['board'=>'${B}','token'=>'k','to'=>'','from'=>''];`);
fs.writeFileSync(path.join(dir, "sites.json"), JSON.stringify({ [D]: { base: B, dirs: true, docroot: web.replace(/\\/g, "/"), tag: "G-T", via: "assets/site.js", skip: [], logs: dir.replace(/\\/g, "/") + "/none*.gz", own: [D], edit: ["sitemap-pages.xml"], newmap: "sitemap-new.xml", batch: 10, samples: [], html: { read: ["sitemap/index.html"], write: "sitemap/index.html", before: '<i id="x">', block: "<ul>{list}</ul>" } } }));
const out = await new Promise((res) => { const p = spawn("php", [path.join(dir, "report.php")], { env: { ...process.env, SH_DIR: dir } }); let o = ""; p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d)); p.on("close", () => res(o)); });
ok("report: folder pages read, only the new one added", got && got.pages === 5 && got.added.join() === "/new/" && fs.readFileSync(path.join(web, "sitemap-new.xml"), "utf8").includes(B + "/new/</loc>"), [out, got]);
ok("report: HTML sitemap gets only the new page", (fs.readFileSync(path.join(web, "sitemap/index.html"), "utf8").match(/<ul>.*<\/ul>/) || [""])[0] === '<ul><li><a href="/new/">P /new/</a></li></ul>', got && got.html_new); ok("report: tag loaded by a shared script counts", got && !got.tagless.length, got && got.tagless); ok("report asks the board quietly", lookAt.includes("/api/alerts?quiet=1"));
{ // addresses that end in .html
  const w = path.join(dir, "flat"); fs.mkdirSync(path.join(w, "menu"), { recursive: true }); for (const f of ["index.html", "about.html", "menu/index.html", "menu/cakes.html"]) fs.writeFileSync(path.join(w, f), "x");
  const src = fs.readFileSync(path.join(root, "host", "report.php"), "utf8"), fn = src.slice(src.indexOf("function pages("), src.indexOf("// ---- who sends visitors")); fs.writeFileSync(path.join(dir, "flat.php"), `<?php ${fn} echo implode(',', array_keys(pages($argv[1], [], false, true)));`);
  const o = await new Promise((x) => { const p = spawn("php", [path.join(dir, "flat.php"), w]); let b = ""; p.stdout.on("data", (d) => (b += d)); p.on("close", () => x(b)); });
  ok("report: .html addresses keep their ending", o === "/,/about.html,/menu/,/menu/cakes.html", o);
}
srv.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
