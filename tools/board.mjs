#!/usr/bin/env node
// Sets up and runs your board. node tools/board.mjs <command>
import fs from "node:fs"; import path from "node:path"; import { execFileSync, execSync } from "node:child_process"; import { createHash, createHmac, randomBytes } from "node:crypto"; import { fileURLToPath } from "node:url";
import * as lib from "../worker/lib.js"; import * as L from "../worker/links.js"; import { crawl, get, gone, pool, readMap, readPage, sharedFiles } from "./crawl.mjs";

const HELP = `Self-Healing Site

  init --name <board-name> --email <you@example.com> [--from <alerts@your-site>] [--timezone <America/New_York>] [--webhook <https address>]
                                 make the board on your Cloudflare account (safe to run again)
  test-alert                     send a test alert from the board to the webhook
  add <domain> [--home <folder>] [--docroot <folder>] [--php <path>] [--sitemap <address>] [--watch-links <domain,domain>] [--feed </path,/blog*>] [--drop </path,/path>] [--registrar <name>] [--report]
                                 read the site and save an approved copy of every page (run again after adding pages)
  helper <domain>                make the files that go on the site's server
  heal-on <domain>               check the helper and switch repairs on
  heal-off <domain>              only watch, repair nothing
  check <domain>                 what differs from the approved copies (changes nothing)
  approve <domain> [path ...] [--redirects-gone] [--no-end-tags]
                                 save what is live now as the approved copies. Run it after every update you make
  links <domain> add <page> <paid|press|own|profile|redirect> [note]     watch a page that links to you
  links <domain> list | remove <page>
  run <domain>                   check the site right now
  status                         what the board sees
  remove <domain>                stop watching a site`;

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), my = process.env.SH_MY || path.join(root, "my"), base = process.env.SH_TEST_BASE;
const [cmd, ...rest] = process.argv.slice(2), opt = {}, args = [];
class Stop extends Error {} const stop = (m) => { throw new Stop(m); };
const BARE = ["report", "anyway", "redirects-gone", "no-end-tags"], VALUE = ["name", "email", "from", "timezone", "webhook", "home", "docroot", "php", "sitemap", "watch-links", "feed", "drop", "registrar"];
function unbash(a) { // Git Bash on Windows rewrites /paths
  const x = a.replace(/^[A-Za-z]:\/(Program Files( \(x86\))?\/Git|Users\/[^/]+\/AppData\/Local\/Programs\/Git|msys64)(?=\/)/i, "");
  return /^[A-Za-z]:[\\/]/.test(x) ? stop(`"${x}" is a path on this computer, not on the site. In Git Bash, put MSYS_NO_PATHCONV=1 in front of the command`) : x;
}
function readArgs() {
  for (let i = 0; i < rest.length; i++) {
    if (!rest[i].startsWith("--")) { args.push(unbash(rest[i])); continue; }
    const at = rest[i].indexOf("="), k = rest[i].slice(2, at < 0 ? undefined : at); let v = at < 0 ? undefined : rest[i].slice(at + 1);
    if (BARE.includes(k)) { if (v !== undefined) stop(`--${k} takes no value`); opt[k] = true; continue; }
    if (!VALUE.includes(k)) stop(`there is no option --${k}. Run this tool without a command to see them all`);
    if (v === undefined && (v = rest[++i], v === undefined || v.startsWith("--"))) stop(`--${k} needs a value`);
    opt[k] = unbash(v);
  }
  if (args[0] && !["init", "status", "test-alert"].includes(cmd)) args[0] = args[0].toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
}
const f = (n) => path.join(my, n), readJ = (n) => (fs.existsSync(f(n)) ? JSON.parse(fs.readFileSync(f(n), "utf8")) : null);
const mkMy = () => { fs.mkdirSync(my, { recursive: true, mode: 0o700 }); try { fs.chmodSync(my, 0o700); } catch {} };
const save = (n, o) => { mkMy(); fs.writeFileSync(f(n), typeof o === "string" ? o : JSON.stringify(o, null, 1), { mode: 0o600 }); };
const sha = (b) => createHash("sha256").update(b).digest("hex"), today = new Date().toISOString().slice(0, 10), list = (s) => (typeof s === "string" ? s.split(",").map((x) => x.trim()).filter(Boolean) : []);
const n = (c, one, many) => c + " " + (c === 1 ? one : many || one + "s");

// ---- Cloudflare, through its own command line tool ----
// Page addresses come from the site, which may be hacked, so no shell ever reads them. Windows can only start this tool through
// its own shell: there every word after the program name goes in quotes, and nothing inside quotes is run.
const win = process.platform === "win32", quoted = (a) => (/["\r\n]/.test(a) ? stop("a page address has a character that can't be used") : `"${a}"`);
// It does fill in %NAME%, so every % travels as a name that stands for one.
const start = (words, o) => (win ? execSync([words[0], ...words.slice(1).map((a) => quoted(a).replace(/%/g, "%SH_PERCENT%"))].join(" "), { ...o, env: { ...(o.env || process.env), SH_PERCENT: "%" } }) : execFileSync(words[0], words.slice(1), o));
let wr = null;
function wrangler(line, none) { // line = words with spaces between, or a list. none = the error that means "there is nothing by that name". Every other error stops
  const words = Array.isArray(line) ? line : line.split(" ");
  if (!wr) { try { start(["wrangler", "--version"], { stdio: "ignore" }); wr = ["wrangler"]; } catch { wr = ["npx", "--yes", "wrangler@4"]; } }
  try { return start([...wr, ...words], { cwd: my, maxBuffer: 2e8, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false", ...(conf.account ? { CLOUDFLARE_ACCOUNT_ID: conf.account } : {}) } }); }
  catch (e) { if (none && none.test(String(e.stderr || "") + String(e.stdout || ""))) return null; stop(`Cloudflare's tool refused "${words.slice(0, 3).join(" ")}":\n` + String(e.stderr || "") + String(e.stdout || "")); }
}
const fake = process.env.SH_TEST_KV, at = (k) => path.join(fake, encodeURIComponent(k)); // the tests keep storage in a folder
const kvGet = (k) => { if (fake) return fs.existsSync(at(k)) ? fs.readFileSync(at(k)) : null; return wrangler(["kv", "key", "get", k, "--binding", "BOARD", "--remote"], / - 404:|\[code: 10009\]/); };
const kvJ = (k) => { const v = kvGet(k); if (!v) return null; try { return JSON.parse(v.toString()); } catch { stop(`could not read "${k}" from Cloudflare's storage. Nothing was changed, try again in a minute`); } };
function kvPut(rows) { // [key, text or bytes]
  if (fake) { for (const [k, v] of rows) fs.writeFileSync(at(k), v); return; }
  for (let i = 0; i < rows.length; i += 200) {
    save("bulk.json", rows.slice(i, i + 200).map(([key, v]) => ({ key, value: Buffer.from(v).toString("base64"), base64: true })));
    try { wrangler("kv bulk put bulk.json --binding BOARD --remote"); } finally { fs.rmSync(f("bulk.json"), { force: true }); }
  }
}
const conf = readJ("board.json") || { sites: {} }, keys = readJ("secrets.json");
const board = () => (!conf.url ? stop("there is no board yet, run init first") : !keys ? stop("my/secrets.json is missing. Put it back, or run init to make new keys and then helper for every site") : conf);
function site(d) { board(); return conf.sites[d] || stop(`${d || "that site"} is not on the board${Object.keys(conf.sites).length ? " (it has " + Object.keys(conf.sites).join(", ") + ")" : ""}, run add first`); }
// Every write gets a number, kept here too, so an old answer from storage is noticed and never written back over a newer one.
// After 10 minutes storage has settled: a lower number then means the board itself saved over it, and that version counts.
const old = (d, kind, v) => { const w = ((conf.sites[d] || {}).wrote || {})[kind]; return !!w && ((v && v.n) || 0) < w.n && Date.now() - Date.parse(w.t) < 600000; };
const load = (d, kind) => { const v = kvJ(kind + ":" + d); return old(d, kind, v) ? stop("Cloudflare's storage does not show your last change yet. Nothing was changed now, try again in a minute") : v; };
const stamp = (d, kind, o) => { const w = (conf.sites[d].wrote = conf.sites[d].wrote || {}); o.n = Math.max(o.n || 0, (w[kind] || {}).n || 0) + 1; w[kind] = { n: o.n, t: new Date().toISOString() }; return o; };
async function api(p, method = "GET") {
  const r = await fetch(board().url + p, { method, headers: { Authorization: "Bearer " + keys.API_TOKEN } }).catch(() => null);
  if (r && r.status === 401) stop("the board refused the key in my/secrets.json. Run init again, it sends the board the keys from this computer");
  if (r && r.status >= 500) stop(`the board answered with an error (${r.status}). Try again in a minute. If it stays, look at this Worker's logs in the Cloudflare dashboard`);
  if (r && r.status === 404 && /unknown domain/.test(await r.text())) stop("the board does not know that site yet. Try again in a minute, or run add");
  if (!r || !r.ok) stop(`the board did not answer (${r ? r.status : "no connection"}). A new board address can take a few minutes to start working`);
  return r.json();
}

// Cloudflare's storage can take a minute or two to show a change everywhere, so wait until the board itself sees it.
async function seen(d, ok, what) {
  if (fake) return;
  for (let i = 0; i < 18; i++) {
    const x = (await api("/api/state")).sites.find((y) => y.domain === d); if (x && ok(x)) return;
    if (!i) console.log(`Waiting for the board to see ${what}. This can take a minute or two.`);
    await new Promise((go) => setTimeout(go, 10000));
  }
  console.log(`The board does not show ${what} yet. Give it a few minutes, then run status.`);
}

// ---- the board's record of a site ----
const fileOf = (p) => (p.endsWith("/") ? p.slice(1) + "index.html" : /\.\w+$/.test(p) ? p.slice(1) : p.slice(1) + ".html");
const hostOf = (u) => u.hostname.toLowerCase().replace(/^www\./, "");
const bareHost = (x) => x.toLowerCase().replace(/^(https?:)?\/\//, "").replace(/[\/?#:].*$/, "").replace(/^www\./, "");
function record(d, s, pages, files) {
  const sends = new Map(), others = new Map(), watch = {}, want = s.watch_links.map(bareHost);
  for (const p of pages) for (const l of p.links) {
    const h = hostOf(l.url), href = l.url.href; if (h === d.replace(/^www\./, "")) continue;
    if (want.includes(h)) {
      const k = JSON.stringify([href, l.text, l.nofollow]); if (!sends.has(k)) sends.set(k, { href, show: h + l.url.pathname, text: l.text, nofollow: l.nofollow, on: [], product: h });
      if (!sends.get(k).on.includes(p.path)) sends.get(k).on.push(p.path);
      if (!(watch[p.path] = watch[p.path] || []).includes(href)) watch[p.path].push(href);
    } else { const g = others.get(h) || { domain: h, links: 0, pages: new Set(), nofollow: 0, sample: href }; g.links++; g.pages.add(p.path); g.nofollow += l.nofollow ? 1 : 0; others.set(h, g); }
  }
  const home = pages.find((p) => p.path === "/");
  return { domain: d, summary: s.summary || (home || {}).title || "", targets: [], products: [...new Set([...sends.values()].map((x) => x.product))], registrar: s.registrar || "", heal: s.heal || "watch", docroot: s.docroot || "", files, gsc: s.gsc || "", always: s.always || [], feed: s.feed || [],
    preview: home && /^https:\/\//.test(home.og) ? home.og : "", crawled: today, sends: [...sends.values()], others: [...others.values()].map((g) => ({ ...g, pages: g.pages.size })).sort((a, b) => b.links - a.links),
    pages: pages.map((p) => ({ path: p.path, title: p.title, code: 200 })), watch, targets_check: [...new Set([...sends.values()].map((x) => x.href))].sort() };
}
// what is live now against the approved copies
const differs = (rep, file, h) => !!rep && !!rep.files && file in rep.files && rep.files[file] !== h; // the helper sees another file than visitors get
async function compare(d, rec, man, named = []) {
  const shown = [], down = [], rep = kvJ("agent:" + d), got = new Map(); let same = 0;
  // the site first, storage after: reading storage holds everything else up, and open connections would drop meanwhile
  await pool([...rec.pages.map((p) => p.path), ...rec.files], async (p) => { const ask = () => get(d, p + (rec.files.includes(p) ? "?sb=" + Date.now() : ""), base); let r = await ask(); if (!r.code) r = await ask(); got.set(p, r); });
  for (const [p, r] of got) {
    const isFile = rec.files.includes(p), text = r.body.toString();
    if (r.code !== 200) { if (man.files[p]) down.push(p); shown.push({ p, bad: "answers " + (r.code || r.err) + ", not saved" + (r.code === 401 && p !== "/" ? `. If it is meant to ask for a password, run: add ${d} --drop ${p}` : "") }); continue; }
    const m = man.files[p], h = sha(r.body), sig = isFile ? undefined : lib.signature(text, d);
    if (m && m.sha256 === h) { same++; continue; }
    let miss = lib.missingLinks(text, "https://" + d + p, rec.watch[p] || [], !!m);
    if (miss.length && m) { const had = lib.missingLinks(String(kvGet(`snap:${d}:${p}`) || ""), "https://" + d + p, miss, true); miss = miss.filter((x) => !had.includes(x)); } // you approved the page without it before
    // a failed upload leaves an empty or cut-off file. The older copy is only read when its record doesn't say how it ended
    const ended = () => (m.sig && m.sig.v === lib.SIG ? m.sig.end : lib.signature(String(kvGet(`snap:${d}:${p}`) || ""), d).end);
    const cut = !r.body.length ? (!isFile || (m && m.size) ? "it is empty" : "") : !isFile && !sig.end && m && !opt["no-end-tags"] && ended() ? "it is cut off, its closing </html> is gone" : "";
    if ((cut || miss.length) && !named.includes(p)) { shown.push({ p, cut: !!cut && !!r.body.length, bad: [cut, r.body.length && miss.length ? "a watched link is missing: " + miss.join(", ") : ""].filter(Boolean).join(", and ") + ". Not saved. If that is right, approve this page by name" }); continue; }
    if (!m && !isFile && !sig.end && lib.signature(got.get("/").body.toString(), d).end) shown.push({ p, note: "has no closing </html>, so look whether the whole page arrived" });
    if (p === "/robots.txt" && lib.robotsBlocksAll(text)) shown.push({ p, note: "keeps Google out of the whole site" });
    if (!isFile && lib.blocksIndex(sig.robots + " " + lib.forGoogle(r.robots))) shown.push({ p, note: "is set to noindex" });
    if (!isFile && sig.canonical && sig.canonical !== "https://" + d + p) shown.push({ p, note: "says its real address is " + sig.canonical });
    const why = !m ? "new to the board" : isFile ? lib.judgeFile(p, String(kvGet(`snap:${d}:${p}`) || ""), text).map((x) => x.msg).join("; ") : lib.judge(m.sig && m.sig.v === lib.SIG ? m.sig : lib.signature(String(kvGet(`snap:${d}:${p}`) || ""), d), sig, false).map((x) => x.msg).join("; ");
    shown.push({ p, why, body: r.body, entry: { file: m ? m.file : fileOf(p), size: r.body.length, sha256: h, ...(sig ? { sig } : {}), taken: today, ...(!m || m.odd || differs(rep, m.file, h) ? { odd: 1 } : {}) } });
  }
  if (shown.filter((x) => x.cut).length > 4) shown.push({ p: "many pages", note: "lost their closing </html> at once. If a new tool of yours leaves it out, run approve with --no-end-tags" });
  const had = kvGet(`snap:${d}:.htaccess`), old = String(had || "");
  const none = had === null ? known(d) : !lib.normHt(old), fresh = rep && Date.now() - Date.parse(rep.t) < 30 * 60000, look = (l) => l.slice(0, 5).map((x) => x.replace(/\s{2,}/g, " ").slice(0, 200)).join(" / ") + (l.length > 5 ? ` / and ${l.length - 5} more` : "");
  // what the helper saw long ago is not what is there now
  if (rep && !fresh && (had !== null || none) && lib.normHt(rep.ht) !== lib.normHt(old)) shown.push({ p: ".htaccess", bad: `the helper last looked at it ${n(minutes(rep), "minute")} ago, and it was different then. Not saved. Look in agent.log on the server for why it stopped, then run this again` });
  else if (rep && had !== null && !(none && lib.normHt(rep.ht)) && lib.normHt(rep.ht) !== lib.normHt(old)) {
    const x = lib.diffLines(lib.normHt(old), lib.normHt(rep.ht)), lost = lib.listRedirects(old).filter((r) => !lib.listRedirects(rep.ht).some((y) => y.from === r.from));
    const away = x.added.join("\n").replace(/\\\n\s*/g, " ").split("\n").filter((l) => leaves(l, d)); // a line that ends in \ goes on in the next one
    // rules that break or hijack the site must never become the good copy
    if (down.length && (down.includes("/") || !named.includes(".htaccess"))) shown.push({ p: ".htaccess", bad: `it changed, and ${down.includes("/") ? "the home page does" : n(down.length, "page") + (down.length === 1 ? " does" : " do")} not open, so it was not saved. If you changed it, look for a mistake in it. If you removed or moved pages, run add first.${down.includes("/") ? "" : ` If those pages are meant to be closed to visitors, run: approve ${d} .htaccess, and then add ${d} --drop ${down.slice(0, 3).join(",")}`} If you don't know the change, leave it: the board puts the old rules back` });
    else if (!lib.normHt(rep.ht) && !named.includes(".htaccess")) shown.push({ p: ".htaccess", bad: "it is gone or empty now, so it was not saved. If you did that on purpose, approve .htaccess by name" });
    else shown.push(lost.length && !opt["redirects-gone"] ? { p: ".htaccess", bad: "redirects you approved on the board are gone from it: " + lost.map((r) => r.from).join(", ") + ". Put its self-healing block back, or add --redirects-gone if you meant it" }
      : away.length && !named.includes(".htaccess") ? { p: ".htaccess", bad: `a new line in it can send visitors to another site or run code: ${look(away)}. Not saved. If it is yours, approve .htaccess by name` }
      : { p: ".htaccess", why: `${n(x.added.length, "line")} added, ${x.gone.length} removed (as the helper read it at ${rep.t})`, body: Buffer.from(rep.ht), old });
    if (x.added.length) shown.push({ p: ".htaccess", note: "new in it: " + look(x.added) }); if (x.gone.length) shown.push({ p: ".htaccess", note: "gone from it: " + look(x.gone) });
    if (OLD_LETTERS.test(rep.ht)) shown.push({ p: ".htaccess", note: LETTERS });
  }
  if (fresh && none && lib.normHt(rep.ht)) { // never taken along in bulk: it can send every visitor elsewhere
    const lines = lib.normHt(rep.ht).split("\n"), row = named.includes(".htaccess") && !down.includes("/") ? { p: ".htaccess", why: "new to the board", body: Buffer.from(rep.ht), old: "" } : { p: ".htaccess", bad: "this server rules file is new and nobody approved it. Read it on the server. If it is yours, approve .htaccess by name. If not, delete it" + (down.includes("/") ? ". The home page does not open, so it can't be approved now" : "") };
    shown.push(row, { p: ".htaccess", note: "starts with: " + lines.slice(0, 5).join(" / ").slice(0, 300) });
  }
  shown.sort((a, b) => (a.p < b.p ? -1 : 1));
  return { shown, same, rep };
}
const print = (rows) => { for (const s of rows) console.log(s.bad ? "PROBLEM" : s.note ? "NOTE   " : "CHANGE ", s.p, "|", s.bad || s.note || s.why); };
// Can this line of server rules send visitors to another site, or run code on every page? A condition can't
function leaves(l, d) {
  if (/^\s*(#|RewriteCond\b)/i.test(l)) return false;
  if (/auto_(prepend|append)_file/i.test(l)) return true;
  if (!/^\s*(Rewrite|Redirect|ErrorDocument)|\b(refresh|location)\b/i.test(l)) return false;
  return [...l.matchAll(/(?:https?:)?\/\/([^\/\s"'?#]+)/gi)].some(([, h]) => { h = h.replace(/^.*@/, "").replace(/\$$/, ""); return !/^(www\.)?%\{(HTTP_HOST|SERVER_NAME)\}$/i.test(h) && !/^(www\.)?%\d$/.test(h) && bareHost(h) !== bareHost(d); });
}
const minutes = (rep) => Math.max(0, Math.round((Date.now() - Date.parse(rep.t)) / 60000));
const known = (d) => { const s = conf.sites[d] || {}; return !!s.healed || s.heal === "auto"; }; // repairs were on before, so the rules at that time were taken along
const OLD_LETTERS = /\uFFFD/, LETTERS = "has letters in an old format, so the board can't add redirects to it, and a repair changes those letters. Save the file as UTF-8, then approve it";
function approveRows(d, man, take) {
  const ht = take.find((s) => s.p === ".htaccess"); // the one file that can take the whole site down, so its older copy stays on this computer
  if (ht) { const name = `old-htaccess-${d}-${new Date().toISOString().replace(/\D/g, "").slice(0, 14)}.txt`; save(name, ht.old); console.log(`The server rules you had approved before are kept in my/${name}`); }
  const puts = take.map((s) => { if (s.entry) man.files[s.p] = s.entry; return [`snap:${d}:${s.p}`, s.body]; });
  if (take.length) man.at = new Date().toISOString(); // heal-on needs a helper report from after this
  return [...puts, ["snapman:" + d, JSON.stringify(stamp(d, "snapman", man))]];
}
const checkFolder = (x, what) => { if (typeof x !== "string" || !/^\/[A-Za-z0-9._\/-]+$/.test(x)) stop(`${what} must be a full folder path on the server, like /home/you/public_html`); return x.replace(/\/+$/, ""); };

const run = {
  async init() {
    const name = opt.name || conf.name; if (!/^[a-z0-9][a-z0-9-]{1,50}$/.test(name || "")) stop("--name is needed: small letters, numbers and dashes, like my-sites-board");
    const email = opt.email || conf.email; if (!/^[^\s@'"\\]+@[^\s@'"\\]+\.[^\s@'"\\]+$/.test(email || "")) stop("--email is needed: the address alerts go to");
    const from = opt.from || conf.from || ""; if (from && !/^[^\s@'"\\]+@[^\s@'"\\]+$/.test(from)) stop("--from must be an email address on your own domain");
    const timezone = opt.timezone || conf.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone; try { Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { stop("--timezone is not one I know, use one like America/New_York"); }
    if (opt.webhook && !/^https:\/\//.test(opt.webhook)) stop("--webhook must be an https address");
    if ((conf.kv || conf.url) && conf.name && name !== conf.name) stop(`this board is called ${conf.name}, and a new name would make a second board. Leave --name out, or use a fresh copy of this folder for another board`);
    const acc = process.env.CLOUDFLARE_ACCOUNT_ID; if (/^[0-9a-f]{32}$/i.test(acc || "") && !(conf.kv && conf.account)) conf.account = acc;
    if (!fake && !conf.kv && !conf.url) { mkMy(); if (wrangler(`deployments list --name ${name} --json`, /\[code: (10007|10090)\]/) !== null) stop(`your Cloudflare account already has a Worker called ${name}, and init would replace it. If that is your own board, copy the my folder of that board into this folder and run init again. If not, pick another --name`); }
    Object.assign(conf, { name, email, from, timezone }); save("board.json", conf);
    const s = keys || Object.fromEntries(["BOARD_PASSWORD", "SESSION_SECRET", "API_TOKEN", "ALERT_TOKEN", "AGENT_TOKEN"].map((k) => [k, randomBytes(k === "BOARD_PASSWORD" ? 12 : 32).toString(k === "BOARD_PASSWORD" ? "base64url" : "hex")]));
    if (!keys && Object.keys(conf.sites).length) console.log("my/secrets.json was missing, so there are new keys. Run helper for every site and replace its files on the server.");
    if (opt.webhook) s.ALERT_WEBHOOK = opt.webhook;
    save("secrets.json", s);
    if (!fake) {
      if (!conf.kv) { const id = (String(wrangler(`kv namespace create ${name}`)).match(/[0-9a-f]{32}/) || [])[0]; if (!id) stop("Cloudflare did not give back a storage id"); conf.kv = id; save("board.json", conf); }
      save("wrangler.toml", `name = "${name}"\n${conf.account ? `account_id = "${conf.account}"\n` : ""}main = ${JSON.stringify(path.relative(my, path.join(root, "worker", "worker.js")).replace(/\\/g, "/"))}\ncompatibility_date = "2026-11-01"\nworkers_dev = true\npreview_urls = false\n\n[[kv_namespaces]]\nbinding = "BOARD"\nid = "${conf.kv}"\n\n[triggers]\ncrons = ["*/5 * * * *"]\n\n[observability]\nenabled = true\n`);
      const url = (String(wrangler("deploy")).match(/https:\/\/[a-z0-9.-]+\.workers\.dev/) || [])[0] || conf.url; if (!url) stop("deployed, but no workers.dev address came back. Open Workers in the Cloudflare dashboard once to pick your workers.dev name, then run init again");
      conf.url = url; wrangler("secret bulk secrets.json");
    } else conf.url = conf.url || "https://board.example";
    save("board.json", conf);
    if (opt.webhook && !fake) console.log("Next, wait a few minutes for the new address, then run: test-alert");
    console.log(`Board: ${conf.url}\nThe password is BOARD_PASSWORD in my/secrets.json. Open that file yourself, don't paste it into a chat.`);
  },
  // sent by the board itself, from Cloudflare, because that is the road a real alert takes
  async "test-alert"() {
    const r = await api("/api/test-alert", "POST");
    console.log(r.ok ? "Test alert sent from the board. Check that it arrived." : "The alert did NOT go out: " + r.why + (/^429/.test(r.why) ? "\nThat service limits how many messages come from Cloudflare. The board tries again every 5 minutes, but use Slack or Discord for alerts you rely on." : ""));
    if (!r.ok) process.exitCode = 1;
  },
  async add() {
    const d = args[0] || ""; board();
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) stop("which site? For example: add example.com");
    const first = await get(d, "/", base);
    if (first.code >= 300 && first.code < 400 && URL.canParse(first.to, "https://" + d) && new URL(first.to, "https://" + d).hostname === d) stop(`the home page of ${d} sends visitors on to ${first.to}. This tool needs a home page that opens without a redirect`);
    if (first.code >= 300 && first.code < 400) stop(`${d} sends visitors to ${first.to}. Add that address instead`);
    if (first.code !== 200) stop(`the home page of ${d} answers ${first.code || first.err}`);
    const s = conf.sites[d] = { heal: "watch", watch_links: [], ...conf.sites[d] };
    if (opt.home) s.home = checkFolder(opt.home, "--home"); if (opt.docroot) s.docroot = checkFolder(opt.docroot, "--docroot"); if (opt.php) s.php = checkFolder(opt.php, "--php");
    if (opt["watch-links"]) s.watch_links = list(opt["watch-links"]); if (opt.feed) s.feed = list(opt.feed).map((x) => (x.startsWith("/") ? x : "/" + x)); if (opt.drop) s.drop = list(opt.drop).map((x) => (x.startsWith("/") ? x : "/" + x)); if (opt.sitemap) s.sitemaps = list(opt.sitemap); if (opt.registrar) s.registrar = String(opt.registrar);
    if (opt.report && !s.report) s.report = { tag: "", edit: [], logs: "", skip: ["cgi-bin"] };
    const found = await crawl(d, { sitemaps: s.sitemaps, base }), { notes, bad, read, tops, unread } = found, dropped = (p) => p !== "/" && (s.drop || []).some((x) => x === p), pages = found.pages.filter((p) => !dropped(p.path)), home = pages.find((p) => p.path === "/"); if (!home) stop("the home page is not an HTML page");
    if (/wordpress/i.test(home.generator) || /\/wp-(content|includes)\//.test(home.body.toString())) if (!opt.anyway) stop("this is a WordPress site. Its pages are built on every visit, so there is no file to put back and nearly every visit would look like a change. This tool is for sites made of HTML files");
    if (unread.length) { const m = "could not read the sitemap " + unread.join(", "); if (opt.sitemap) stop(m); notes.push(m); }
    for (const p of opt.sitemap ? [] : s.maps || []) { const m = read.get(p) || await readMap(d, p, base); if (!m.ok && !gone(m.code)) stop(`the sitemap ${p} worked before and now ${m.why}. Nothing was changed, try again when it works`); }
    s.maps = [...read].filter(([, m]) => m.ok).map(([p]) => p);
    const before = load(d, "snapman"); if (!before && s.added) stop("Cloudflare's storage has not caught up yet. Nothing was changed, try again in a minute");
    const man = before || { files: {} }, was = s.files || [], left = {}; for (const p of Object.keys(man.files)) if (dropped(p)) { delete man.files[p]; notes.push(p + " is dropped from the board, as you asked"); }
    if (opt.drop) for (const p of s.drop) if (p !== "/" && !(before && Object.hasOwn(before.files, p)) && !found.pages.some((x) => x.path === p) && !bad.has(p) && !notes.some((x) => x.startsWith(p + " is dropped"))) notes.push(p + " in --drop is no page of this site. Write the path like /about.html")
    const twice = []; await pool(pages.slice(0, 12), async (p) => { const r = await get(d, p.path, base); if (r.code === 200 && !r.body.equals(p.body)) twice.push(p.path); });
    if (twice.length) notes.push("different on every visit, so they would wait for your OK all the time: " + twice.join(", ") + ". Put pages that update themselves in --feed");
    const shared = sharedFiles(home.body.toString(), d, 99), isMap = (p) => /^\/sitemap[^/]*\.xml$/.test(p); if (shared.length > 6) notes.push("only the first 6 style and script files of the home page are watched, not " + shared.slice(6).join(", "));
    for (const p of tops) if (!isMap(p)) notes.push(p + " was read to find pages, but it is not watched for changes");
    const files = [...new Set([...was, "/robots.txt", "/sitemap.xml", ...tops.filter(isMap), ...shared.slice(0, 6)])].filter((p) => !dropped(p)).filter((p) => !s.report || ![s.report.newmap || "sitemap-new.xml", ...(s.report.edit || [])].includes(p.slice(1))); // sitemaps the report updates are not watched for changes
    const live = []; for (const p of files) { const x = await get(d, p + "?sb=1", base); if (x.code === 200 && (p !== "/sitemap.xml" || /<(urlset|sitemapindex)\b/.test(x.body.toString()))) live.push(p); else if (man.files[p]) { if (gone(x.code)) left[p] = `answers ${x.code}`; else live.push(p); } } s.files = live;
    // A page that was approved before leaves the board only when its own address says it is gone. An error or a missing sitemap line is no reason.
    const failing = []; await pool(Object.keys(man.files).filter((p) => !/\.(css|js|xml|txt)$/i.test(p) && !was.includes(p) && !live.includes(p) && !pages.some((x) => x.path === p)), async (p) => {
      const r = bad.get(p) || await get(d, p, base); bad.delete(p);
      if (gone(r.code)) left[p] = `answers ${r.code}${r.to ? " to " + r.to : ""}`; else if (r.code === 200) pages.push({ path: p, body: r.body, ...readPage(r.body.toString(), "https://" + d + p) }); else failing.push([p, r]);
    });
    if (failing.length > 20) stop(`${failing.length} pages that worked before fail now, like ${failing[0][0]}, which answers ${failing[0][1].code || failing[0][1].err}. Nothing was changed, try again when the site works`);
    for (const [p] of failing) { const body = kvGet(`snap:${d}:${p}`) || Buffer.alloc(0); pages.push({ path: p, body, ...readPage(body.toString(), "https://" + d + p) }); }
    for (const [p, r] of bad) if (!dropped(p)) notes.push(`${p} answers ${r.code || r.err}${r.to ? " to " + r.to : ""}, so it is not watched`);
    pages.sort((a, b) => (a.path < b.path ? -1 : 1));
    s.dirs = pages.filter((p) => p.path !== "/" && p.path.endsWith("/")).length * 2 >= pages.length - 1 && pages.length > 1;
    s.html = pages.filter((p) => p.path.endsWith(".html")).length * 2 >= pages.length - 1 && pages.length > 1;
    s.added = true; const rec = record(d, s, pages, live), had = (kvJ("site:" + d) || {}).watch || {}, want = s.watch_links.map(bareHost);
    // a watched link that is gone from a changed page stays watched there, until you approve the page without it
    for (const p of pages) { const m = man.files[p.path]; if (m && m.sha256 !== sha(p.body)) for (const l of had[p.path] || []) if (want.includes(hostOf(new URL(l))) && !(rec.watch[p.path] || []).includes(l)) (rec.watch[p.path] = rec.watch[p.path] || []).push(l); }
    for (const h of s.watch_links.map(bareHost)) if (!rec.products.includes(h) && !Object.values(rec.watch).flat().some((l) => hostOf(new URL(l)) === h)) notes.push(`no page links to ${h}, so there is nothing to watch for it`);
    const { shown, same } = await compare(d, rec, man), changed = shown.filter((x) => x.body && man.files[x.p]), fresh = shown.filter((x) => x.body && x.entry && !man.files[x.p]);
    for (const p of Object.keys(man.files)) if (!rec.pages.some((x) => x.path === p) && !live.includes(p)) { notes.push(p + (left[p] ? ` is gone from the site (it ${left[p]})` : (s.report && /\.xml$/.test(p) ? " is updated by the hourly report now" : " is not used by the home page any more")) + ", so the board stopped watching it"); delete man.files[p]; }
    const names = [...new Set([...(kvJ("sites") || []), ...Object.keys(conf.sites), d])]; // storage can answer with an old list for a minute, so this computer's own list counts too
    kvPut([...approveRows(d, man, fresh), ["site:" + d, JSON.stringify(stamp(d, "site", rec))], ["sites", JSON.stringify(names)]]); save("board.json", conf);
    await seen(d, () => true, "the site");
    print(shown.filter((x) => x.bad || x.note)); for (const x of notes) console.log("NOTE   ", x);
    // look at this list before trusting the copies: a site that is already hacked must not become the good copy
    const sigs = Object.values(man.files).filter((m) => m.sig).map((m) => m.sig), all = (k) => [...new Set(sigs.flatMap((x) => x[k]))];
    const away = (x) => { try { const u = new URL(x, "https://" + d); return !/^https?:$/.test(u.protocol) || bareHost(u.hostname) !== bareHost(d); } catch { return true; } }; // as a browser reads it
    if (before && fresh.length) {
      const code = (x) => (((x.entry || {}).sig || {}).scripts || []).filter((c) => !c.startsWith("src ")), old = new Set(Object.values(before.files).flatMap((m) => (fresh.some((x) => x.entry === m) ? [] : ((m.sig || {}).scripts || []))));
      console.log(`\nNEW, and approved now. If you didn't make one of these, delete it on the server and run add again:\n` + fresh.slice(0, 200).map((x) => "  " + x.p + (code(x).some((c) => !old.has(c)) ? "  (has code inside that no older page has)" : "")).join("\n") + (fresh.length > 200 ? `\n  and ${fresh.length - 200} more` : ""));
    }
    console.log("\nLOOK AT THESE. If you don't know one, the site may already be hacked, so clean it before you go on:\n  scripts from other sites: " + (all("scripts").filter((x) => x.startsWith("src ")).map((x) => x.slice(4)).filter(away).join(", ") || "none") + "\n  frames: " + (all("frames").filter(away).join(", ") || "none") + "\n  spam words: " + (all("spam").join(", ") || "none"));
    console.log(`\n${d}: ${n(pages.length, "page")} and ${n(live.length, "shared file")} on the board, ${fresh.length} new approved copies, ${same} unchanged, watching ${n(rec.sends.length, "outgoing link")}.`);
    if (changed.length) console.log(`${n(changed.length, "page")} changed since you approved them. Run: check ${d}, then approve ${d}`);
    console.log(rec.heal === "auto" ? (fresh.length ? `Run heal-on ${d} again so the new pages can be repaired too.` : "") : `Repairs are off until the helper is on the server: helper ${d}, then heal-on ${d}.`);
  },
  async helper() {
    const d = args[0], s = site(d); if (!s.home || !s.docroot) stop(`add ${d} --home <your home folder on the server> --docroot <the folder with its index.html> first`);
    if (s.home === s.docroot || s.home.startsWith(s.docroot + "/")) stop("--home must be outside the public folder");
    const name = "selfheal-" + d, P = `${s.home}/${name}`, out = path.join(my, "out", name), php = s.php || "/usr/local/bin/php"; fs.rmSync(out, { recursive: true, force: true }); mkMy(); fs.mkdirSync(path.join(out, "404"), { recursive: true, mode: 0o700 }); fs.mkdirSync(path.join(out, "optional"), { mode: 0o700 });
    const q = (o) => "<?php return [" + Object.entries(o).map(([k, v]) => `'${k}' => ${v === true ? "true" : `'${String(v).replace(/[\\']/g, "\\$&")}'`}`).join(", ") + "];\n", w = (x, b) => fs.writeFileSync(path.join(out, x), b, /config\.php$/.test(x) ? { mode: 0o600 } : {}), src = (x) => fs.readFileSync(path.join(root, "host", x), "utf8").replaceAll("{PRIVATE}", P);
    for (const x of ["agent.php", "mailer.php", "log404.php", "seen.php", "report.php", "optional/404.php", "optional/seen.php", "optional/visit.js"]) w(x, src(x));
    const mailer = conf.mailer && conf.sites[conf.mailer] ? conf.mailer : (conf.mailer = d); save("board.json", conf);
    w("agent-config.php", q({ board: conf.url, token: createHmac("sha256", keys.AGENT_TOKEN).update(d).digest("hex"), domain: d, docroot: s.docroot, backups: P + "/backups" }));
    w("config.php", q({ board: conf.url, token: keys.ALERT_TOKEN, to: conf.email, from: conf.from || "alerts@" + d.replace(/^www\./, ""), timezone: conf.timezone, ...(mailer === d ? {} : { only404: true }) }));
    w("sites.json", JSON.stringify({ [d]: { own: [d.replace(/^www\./, "")], ...s.report, dirs: !!s.dirs, ends_html: !!s.html, docroot: s.docroot } })); w(".htaccess", "Require all denied\n"); w("404/.keep", "");
    const tar = name + ".tar.gz"; execSync(`tar -czf ${tar} ${name}`, { cwd: path.join(my, "out") }); fs.chmodSync(path.join(my, "out", tar), 0o600); const log = (x) => `${php} ${P}/${x}.php >> ${P}/${x}.log 2>&1`;
    console.log(`Made my/out/${tar}. It holds keys, so don't share it.\n\n1. Unpack it in ${s.home} on the server. You get ${P}/, outside the public folder. Delete the uploaded archive. Then close it to other users, over SSH or with the file manager's permissions:\n\nchmod 700 ${P} && chmod 600 ${P}/config.php ${P}/agent-config.php\n\n2. Add these cron jobs:\n\n4-59/5 * * * * ${log("agent")}\n*/10 * * * * ${log("mailer")}${s.report ? "\n48 * * * * " + log("report") : ""}\n\n3. Test the email: ${php} ${P}/mailer.php --test\n4. Wait 5 minutes, then: heal-on ${d}`);
  },
  async "heal-on"() {
    const d = args[0], s = site(d), rec = load(d, "site") || stop("the board has no record of that site, run add"), man = load(d, "snapman") || stop("could not read the approved list, run add"), rep = kvJ("agent:" + d);
    if (!rep) stop("the helper has not checked in yet. Is its cron job running? Look at agent.log in its folder");
    const mins = Math.round((Date.now() - Date.parse(rep.t)) / 60000); if (mins > 30) stop(`the helper last checked in ${mins} minutes ago. Look at agent.log in its folder`);
    const can = (x) => /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(html|css|js|txt|xml)$/.test(x) && !/\.\.|\.(php|phtml|phar|cgi|pl|py|sh)\b/i.test(x); // the same rule as in host/agent.php
    if (Object.values(man.files).some((m) => can(m.file) && !(m.file in rep.files))) stop("the helper has not read every page yet, try again in 5 minutes");
    const odd = [], now = []; for (const [p, m] of Object.entries(man.files)) { const known = !m.odd && can(m.file); delete m.odd; if (rep.files[m.file] !== m.sha256) { if (known) { now.push([p, m]); continue; } m.odd = 1; odd.push([p, !can(m.file) ? "the helper only puts back html, css, js, txt and xml files with plain names" : rep.files[m.file] === null ? `there is no ${m.file} in ${s.docroot}` : "visitors get something other than the file (changed since you approved it, or altered on the way by a CDN)"]); } }
    const early = man.at && rep.t < man.at ? odd.filter(([p]) => can(man.files[p].file)) : []; if (early.length) stop(`the helper's last report is from before your last approve, and ${early[0][0]}${early.length > 1 ? ` and ${early.length - 1} more do` : " does"} not match it. Nothing was changed. Wait 5 minutes and run this again. If no file changed on the server since, the next report can take 20 minutes`);
    const all = Object.keys(man.files).length; if (odd.length + now.length === all) stop(`none of the ${all} pages match a file in ${s.docroot}. Is that the right folder?${odd.length ? " First one: " + odd[0].join(": ") : ""}`);
    const puts = [], had = kvGet(`snap:${d}:.htaccess`); let rulesNew = "";
    if (lib.normHt(rep.ht) && had === null) { // only the first time, and only while the site works
      const waits = ((kvJ("status:" + d) || {}).held || {})[".htaccess"], home = await get(d, "/", base);
      if (known(d) || waits || home.code !== 200) rulesNew = `There is an .htaccess file nobody approved${home.code !== 200 ? ", and the home page does not open" : ""}. The board leaves it alone. Read it, and if it is yours, run: approve ${d} .htaccess`; else puts.push([`snap:${d}:.htaccess`, rep.ht]);
    }
    s.heal = rec.heal = "auto"; s.healed = true; rec.docroot = s.docroot; kvPut([...puts, ["snapman:" + d, JSON.stringify(stamp(d, "snapman", man))], ["site:" + d, JSON.stringify(stamp(d, "site", rec))]]); save("board.json", conf); await seen(d, (x) => x.heal === "auto", "that repairs are on");
    for (const [p, why] of odd) console.log("WATCH ONLY", p, "|", why);
    for (const [p, m] of now) console.log("LOOK", p, "|", rep.files[m.file] === null ? "its file is missing right now. The board puts it back" : "its file is not the approved copy right now. If you changed it, approve it. If not, put the old one back on the board");
    if (OLD_LETTERS.test(rep.ht)) console.log("NOTE    .htaccess " + LETTERS);
    console.log(`Repairs are on for ${all - odd.length} of ${all} pages and files${rulesNew ? "" : rep.ht ? " and the server rules" : ". There is no .htaccess file, so redirects can't be added from the board"}.`);
    if (rulesNew) console.log("LOOK    " + rulesNew);
  },
  async "heal-off"() { const d = args[0], s = site(d), rec = load(d, "site") || stop("the board has no record of that site, run add"); s.heal = rec.heal = "watch"; kvPut([["site:" + d, JSON.stringify(stamp(d, "site", rec))]]); save("board.json", conf); await seen(d, (x) => x.heal !== "auto", "that repairs are off"); console.log("Repairs are off. The board still watches " + d); },
  async check(go) {
    const d = args[0], s = site(d), rec = load(d, "site") || stop("no record of that site, run add"), man = load(d, "snapman") || stop("could not read the approved list"), only = args.slice(1);
    const lost = only.filter((p) => p !== ".htaccess" && !rec.files.includes(p) && !rec.pages.some((x) => x.path === p)); if (lost.length) stop(`${lost.join(", ")} is not on the board. Write the path like /about.html. For a new page, run add`);
    const { shown, same, rep } = await compare(d, rec, man, only), take = shown.filter((s) => s.body && (!only.length || only.includes(s.p))); print(shown);
    const fresh = take.filter((x) => x.entry && x.entry.odd && !(man.files[x.p] || {}).odd).map((x) => x.p);
    if (go && take.length) { kvPut(approveRows(d, man, take)); save("board.json", conf); }
    if (rep) { const m = minutes(rep); console.log(`The helper's last report on the server's files, .htaccess included, is ${n(m, "minute")} old. ${m >= 30 ? "It has stopped, so look in agent.log on the server for why. Changes to .htaccess after that are not seen" : "If you changed .htaccess after that, wait 5 minutes and run this again"}.`); }
    if (go && fresh.length && s.heal === "auto") console.log(`NOT REPAIRED for now, because they do not match the files the helper last read on the server: ${fresh.join(", ")}. Wait 5 minutes, then run heal-on ${d}.`);
    console.log(`${same} match, ${take.length} ${go ? "approved" : "would be approved"}, ${shown.filter((s) => s.bad).length} with a problem.`);
  },
  async approve() { await run.check(true); },
  async links() {
    const [d, what, url, group, ...note] = args; const s = site(d), got = kvJ("links:" + d), c = (old(d, "links", got) ? s.wrote.links.list : got) || { hosts: [d.replace(/^www\./, "")], links: [] };
    const put = () => { stamp(d, "links", c); s.wrote.links.list = c; kvPut([["links:" + d, JSON.stringify(c)]]); save("board.json", conf); }; // storage can answer with an old list, so the newest one is kept here too
    if (what === "add") {
      if (!/^https?:\/\//.test(url || "") || !["paid", "press", "own", "profile", "redirect"].includes(group)) stop("links <domain> add <page address> <paid|press|own|profile|redirect> [note]");
      const l = { url, group }; if (note.length) l.note = note.join(" "); const r = await L.readBacklink(l, d.replace(/^www\./, ""), c.hosts); if (r.s !== "ok") stop("not added: " + L.verdict({ ...l, want: {} }, r).why);
      const x = L.pick(r.links, { to: "https://" + d + "/", text: "" }); l.want = { to: x.to, text: x.text, nf: x.nf, ni: r.ni }; c.links = [...c.links.filter((y) => y.url !== url), l]; put();
      console.log(`Watching it: "${x.text}" to ${x.to}, ${x.nf ? "nofollow" : "dofollow"}.`);
    } else if (what === "remove") { const was = c.links.length; c.links = c.links.filter((l) => l.url !== url); if (was === c.links.length) stop("that page is not on the list"); put(); console.log("Removed."); }
    else for (const l of c.links) console.log([l.off ? "off" : "on", l.group, l.url, l.want.nf ? "nofollow" : "dofollow", l.want.text, l.want.to].join(" | "));
  },
  async run() { const s = site(args[0]); if (args[1]) { const rec = load(args[0], "site"), all = [...((rec || {}).pages || []).map((x) => x.path), ...((rec || {}).files || [])]; if (rec && !all.includes(args[1])) stop(`${args[1]} is not on the board. Write the path like /about.html`); } const r = await api("/api/run?domain=" + args[0] + (args[1] ? "&page=" + encodeURIComponent(args[1]) : ""), "POST"); for (const x of r.failing || []) console.log(`FAILED ${x.times} ${x.times === 1 ? "time" : "times in a row"}: ${x.id} ${x.why}`); console.log(`Checked${(r.failing || []).length ? "" : ", every page in this round works"}. A page counts as broken after two failed checks in a row. status can be a minute behind.`); },
  async status() {
    const s = await api("/api/state"); console.log(`${conf.url}\nBoard: ${s.health.length ? s.health.join(", ") : "all good"}`);
    for (const x of s.sites) console.log(`\n${x.domain}: ${x.checked} of ${x.total} checked, last run ${x.last_run || "not yet"}, repairs ${x.heal === "auto" ? "on" : "off"}, domain days left ${x.days_left ?? "unknown"}\n  broken: ${x.down.map((y) => y.id + " " + y.why + (y.fix_note ? " (" + y.fix_note + ")" : "")).join("; ") || "none"}\n  waiting for your OK: ${x.held.map((y) => y.id + " (" + y.reasons.join(", ") + ")").join("; ") || "none"}\n  hidden from Google: ${x.hidden_from_google.map((y) => y.id).join(", ") || "none"}${x.links_to_us ? `\n  links to you: ${x.links_to_us.in_place} of ${x.links_to_us.watched} in place` : ""}\n  lately: ${x.recent_log.slice(0, 5).map((l) => l.kind + " " + l.msg).join(" / ") || "nothing"}`);
  },
  async remove() { const d = args[0]; site(d); kvPut([["sites", JSON.stringify([...new Set([...(kvJ("sites") || []), ...Object.keys(conf.sites)])].filter((x) => x !== d))]]); delete conf.sites[d]; if (conf.mailer === d) { delete conf.mailer; if (Object.keys(conf.sites).length) console.log("That site's server sent the emails. Run helper for another site and install it again so emails keep coming."); } save("board.json", conf); console.log(`The board stopped watching ${d}. Delete its cron jobs and its selfheal-${d} folder on the server.`); },
};
if (!run[cmd]) { console.log(HELP); process.exit(cmd ? 1 : 0); }
try { readArgs(); await run[cmd](); } catch (e) { if (!(e instanceof Stop)) throw e; console.error("STOPPED: " + e.message); process.exitCode = 1; }
