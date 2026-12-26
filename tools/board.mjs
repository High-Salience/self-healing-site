#!/usr/bin/env node
// Sets up and runs your board. node tools/board.mjs <command>
import fs from "node:fs"; import path from "node:path"; import { execSync } from "node:child_process"; import { createHash, createHmac, randomBytes } from "node:crypto"; import { fileURLToPath } from "node:url";
import * as lib from "../worker/lib.js"; import * as L from "../worker/links.js"; import { crawl, get, pool, sharedFiles } from "./crawl.mjs";

const HELP = `Self-Healing Site

  init --name <board-name> --email <you@example.com> [--from <alerts@your-site>] [--timezone <America/New_York>] [--webhook <https address>]
                                 make the board on your Cloudflare account (safe to run again)
  test-alert                     send a test alert from the board to the webhook
  add <domain> [--home <folder>] [--docroot <folder>] [--php <path>] [--sitemap <address>] [--watch-links <domain,domain>] [--feed </path,/blog*>] [--registrar <name>] [--report]
                                 read the site and save an approved copy of every page (run again after adding pages)
  helper <domain>                make the files that go on the site's server
  heal-on <domain>               check the helper and switch repairs on
  heal-off <domain>              only watch, repair nothing
  check <domain>                 what differs from the approved copies (changes nothing)
  approve <domain> [path ...]    save what is live now as the approved copies. Run it after every update you make
  links <domain> add <page> <paid|press|own|profile|redirect> [note]     watch a page that links to you
  links <domain> list | remove <page>
  run <domain>                   check the site right now
  status                         what the board sees
  remove <domain>                stop watching a site`;

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), my = process.env.SH_MY || path.join(root, "my"), base = process.env.SH_TEST_BASE;
const [cmd, ...rest] = process.argv.slice(2).map((a) => a.replace(/^[A-Za-z]:\/(Program Files\/Git|msys64)(?=\/)/i, "")), // Git Bash on Windows rewrites /paths
  opt = {}, args = [];
for (let i = 0; i < rest.length; i++) { const a = rest[i]; if (a.startsWith("--")) opt[a.slice(2)] = rest[i + 1] === undefined || rest[i + 1].startsWith("--") ? true : rest[++i]; else args.push(a); }
class Stop extends Error {} const stop = (m) => { throw new Stop(m); };
const f = (n) => path.join(my, n), readJ = (n) => (fs.existsSync(f(n)) ? JSON.parse(fs.readFileSync(f(n), "utf8")) : null);
const save = (n, o) => { fs.mkdirSync(my, { recursive: true }); fs.writeFileSync(f(n), typeof o === "string" ? o : JSON.stringify(o, null, 1), { mode: 0o600 }); };
const sha = (b) => createHash("sha256").update(b).digest("hex"), today = new Date().toISOString().slice(0, 10), list = (s) => (typeof s === "string" ? s.split(",").map((x) => x.trim()).filter(Boolean) : []);
const n = (c, one, many) => c + " " + (c === 1 ? one : many || one + "s");

// ---- Cloudflare, through its own command line tool ----
let wr = "";
function wrangler(line, quiet) {
  if (!wr) { try { execSync("wrangler --version", { stdio: "ignore" }); wr = "wrangler"; } catch { wr = "npx --yes wrangler@4"; } }
  try { return execSync(`${wr} ${line}`, { cwd: my, maxBuffer: 2e8, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } }); }
  catch (e) { if (quiet && /404|not found/i.test(String(e.stderr || "") + String(e.stdout || ""))) return null; stop(`Cloudflare's tool refused "${line.split(" ").slice(0, 3).join(" ")}":\n` + String(e.stderr || "") + String(e.stdout || "")); }
}
const fake = process.env.SH_TEST_KV, at = (k) => path.join(fake, encodeURIComponent(k)); // the tests keep storage in a folder
const kvGet = (k) => { if (fake) return fs.existsSync(at(k)) ? fs.readFileSync(at(k)) : null; return wrangler(`kv key get "${k}" --binding BOARD --remote`, true); };
const kvJ = (k) => { const v = kvGet(k); if (!v) return null; try { return JSON.parse(v.toString()); } catch { return null; } };
function kvPut(rows) { // [key, text or bytes]
  if (fake) { for (const [k, v] of rows) fs.writeFileSync(at(k), v); return; }
  for (let i = 0; i < rows.length; i += 200) {
    save("bulk.json", rows.slice(i, i + 200).map(([key, v]) => ({ key, value: Buffer.from(v).toString("base64"), base64: true })));
    try { wrangler("kv bulk put bulk.json --binding BOARD --remote"); } finally { fs.rmSync(f("bulk.json"), { force: true }); }
  }
}
const conf = readJ("board.json") || { sites: {} }, keys = readJ("secrets.json");
const board = () => (conf.url ? conf : stop("there is no board yet, run init first"));
function site(d) { board(); return conf.sites[d] || stop(`${d || "that site"} is not on the board, run add first`); }
async function api(p, method = "GET") {
  const r = await fetch(board().url + p, { method, headers: { Authorization: "Bearer " + keys.API_TOKEN } }).catch(() => null);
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
function record(d, s, pages, files) {
  const sends = new Map(), others = new Map(), watch = {}, want = s.watch_links.map((x) => x.replace(/^www\./, ""));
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
async function compare(d, rec, man) {
  const shown = [], rep = kvJ("agent:" + d); let same = 0;
  await pool([...rec.pages.map((p) => p.path), ...rec.files], async (p) => {
    const isFile = rec.files.includes(p), r = await get(d, p + (isFile ? "?sb=" + Date.now() : ""), base), text = r.body.toString();
    if (r.code !== 200) return void shown.push({ p, bad: "answers " + (r.code || r.err) + ", not saved" });
    const miss = (rec.watch[p] || []).filter((x) => !text.includes(x) && !text.includes(x.replace(/&/g, "&amp;")));
    if (miss.length) return void shown.push({ p, bad: "a watched link is missing, not saved: " + miss.join(", ") });
    const m = man.files[p], h = sha(r.body), sig = isFile ? undefined : lib.signature(text, d);
    if (m && m.sha256 === h) { same++; return; }
    if (!isFile && lib.blocksIndex(sig.robots + " " + r.robots)) shown.push({ p, note: "is set to noindex" });
    if (!isFile && sig.canonical && sig.canonical !== "https://" + d + p) shown.push({ p, note: "says its real address is " + sig.canonical });
    const why = !m ? "new to the board" : isFile ? lib.judgeFile(p, String(kvGet(`snap:${d}:${p}`) || ""), text).map((x) => x.msg).join("; ") : lib.judge(m.sig, sig, false).map((x) => x.msg).join("; ");
    shown.push({ p, why, body: r.body, entry: { file: m ? m.file : fileOf(p), size: r.body.length, sha256: h, ...(sig ? { sig } : {}), taken: today, ...(!m || m.odd ? { odd: 1 } : {}) } });
  });
  const old = String(kvGet(`snap:${d}:.htaccess`) || "");
  if (rep && old && lib.normHt(rep.ht) !== lib.normHt(old)) {
    const x = lib.diffLines(lib.normHt(old), lib.normHt(rep.ht)), lost = lib.listRedirects(old).filter((r) => !lib.listRedirects(rep.ht).some((y) => y.from === r.from));
    shown.push(lost.length && !opt["redirects-gone"] ? { p: ".htaccess", bad: "redirects you approved on the board are gone from it: " + lost.map((r) => r.from).join(", ") + ". Put its self-healing block back, or add --redirects-gone if you meant it" }
      : { p: ".htaccess", why: `${n(x.added.length, "line")} added, ${x.gone.length} removed (as the helper read it at ${rep.t})`, body: Buffer.from(rep.ht) });
  }
  shown.sort((a, b) => (a.p < b.p ? -1 : 1));
  return { shown, same };
}
const print = (rows) => { for (const s of rows) console.log(s.bad ? "PROBLEM" : s.note ? "NOTE   " : "CHANGE ", s.p, "|", s.bad || s.note || s.why); };
function approveRows(d, man, take) {
  const puts = take.map((s) => { if (s.entry) man.files[s.p] = s.entry; else man.htaccess = { sha256: sha(s.body), taken: today }; return [`snap:${d}:${s.p}`, s.body]; });
  return [...puts, ["snapman:" + d, JSON.stringify(man)]];
}
const checkFolder = (x, what) => { if (typeof x !== "string" || !/^\/[A-Za-z0-9._\/-]+$/.test(x)) stop(`${what} must be a full folder path on the server, like /home/you/public_html`); return x.replace(/\/+$/, ""); };

const run = {
  async init() {
    const name = opt.name || conf.name; if (!/^[a-z0-9][a-z0-9-]{1,50}$/.test(name || "")) stop("--name is needed: small letters, numbers and dashes, like my-sites-board");
    const email = opt.email || conf.email; if (!/^[^\s@'"\\]+@[^\s@'"\\]+\.[^\s@'"\\]+$/.test(email || "")) stop("--email is needed: the address alerts go to");
    const from = opt.from || conf.from || ""; if (from && !/^[^\s@'"\\]+@[^\s@'"\\]+$/.test(from)) stop("--from must be an email address on your own domain");
    const timezone = opt.timezone || conf.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone; try { Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { stop("--timezone is not one I know, use one like America/New_York"); }
    if (opt.webhook && !/^https:\/\//.test(opt.webhook)) stop("--webhook must be an https address");
    Object.assign(conf, { name, email, from, timezone }); save("board.json", conf);
    const s = keys || Object.fromEntries(["BOARD_PASSWORD", "SESSION_SECRET", "API_TOKEN", "ALERT_TOKEN", "AGENT_TOKEN"].map((k) => [k, randomBytes(k === "BOARD_PASSWORD" ? 12 : 32).toString(k === "BOARD_PASSWORD" ? "base64url" : "hex")]));
    if (opt.webhook) s.ALERT_WEBHOOK = opt.webhook;
    save("secrets.json", s);
    if (!fake) {
      if (!conf.kv) { const id = (String(wrangler(`kv namespace create ${name}`)).match(/[0-9a-f]{32}/) || [])[0]; if (!id) stop("Cloudflare did not give back a storage id"); conf.kv = id; save("board.json", conf); }
      save("wrangler.toml", `name = "${name}"\nmain = ${JSON.stringify(path.relative(my, path.join(root, "worker", "worker.js")).replace(/\\/g, "/"))}\ncompatibility_date = "2026-11-01"\nworkers_dev = true\npreview_urls = false\n\n[[kv_namespaces]]\nbinding = "BOARD"\nid = "${conf.kv}"\n\n[triggers]\ncrons = ["*/5 * * * *"]\n\n[observability]\nenabled = true\n`);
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
    const d = String(args[0] || "").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""); board();
    if (!/^([a-z0-9-]+\.)+[a-z]{2,}$/.test(d)) stop("which site? For example: add example.com");
    const first = await get(d, "/", base);
    if (first.code >= 300 && first.code < 400) stop(`${d} sends visitors to ${first.to}. Add that address instead`);
    if (first.code !== 200) stop(`the home page of ${d} answers ${first.code || first.err}`);
    const s = conf.sites[d] = { heal: "watch", watch_links: [], ...conf.sites[d] };
    if (opt.home) s.home = checkFolder(opt.home, "--home"); if (opt.docroot) s.docroot = checkFolder(opt.docroot, "--docroot"); if (opt.php) s.php = checkFolder(opt.php, "--php");
    if (opt["watch-links"]) s.watch_links = list(opt["watch-links"]); if (opt.feed) s.feed = list(opt.feed); if (opt.sitemap) s.sitemaps = list(opt.sitemap); if (opt.registrar) s.registrar = String(opt.registrar);
    if (opt.report && !s.report) s.report = { tag: "", edit: [], logs: "", skip: ["cgi-bin"] };
    const { pages, notes } = await crawl(d, { sitemaps: s.sitemaps, base }), home = pages.find((p) => p.path === "/"); if (!home) stop("the home page is not an HTML page");
    if (/wordpress/i.test(home.generator) || /\/wp-(content|includes)\//.test(home.body.toString())) if (!opt.anyway) stop("this is a WordPress site. Its pages are built on every visit, so there is no file to put back and nearly every visit would look like a change. This tool is for sites made of HTML files");
    const twice = []; await pool(pages.slice(0, 12), async (p) => { const r = await get(d, p.path, base); if (r.code === 200 && !r.body.equals(p.body)) twice.push(p.path); });
    if (twice.length) notes.push("different on every visit, so they would wait for your OK all the time: " + twice.join(", ") + ". Put pages that update themselves in --feed");
    const files = [...new Set([...(s.files || []), "/robots.txt", "/sitemap.xml", ...sharedFiles(home.body.toString(), d)])].filter((p) => !((s.report || {}).edit || []).includes(p.slice(1))); // sitemaps the report updates are not watched for changes
    const live = []; for (const p of files) { const x = await get(d, p + "?sb=1", base); if (x.code === 200 && (p !== "/sitemap.xml" || /<(urlset|sitemapindex)\b/.test(x.body.toString()))) live.push(p); } s.files = live;
    s.dirs = pages.filter((p) => p.path !== "/" && p.path.endsWith("/")).length * 2 >= pages.length - 1 && pages.length > 1;
    s.html = pages.filter((p) => p.path.endsWith(".html")).length * 2 >= pages.length - 1 && pages.length > 1;
    const old = kvJ("snapman:" + d); if (!old && s.added) stop("Cloudflare's storage has not caught up yet. Nothing was changed, try again in a minute");
    s.added = true; const man = old || { files: {} }, rec = record(d, s, pages, live);
    const { shown, same } = await compare(d, rec, man), changed = shown.filter((x) => x.body && man.files[x.p]), fresh = shown.filter((x) => x.body && x.entry && !man.files[x.p]);
    for (const p of Object.keys(man.files)) if (!rec.pages.some((x) => x.path === p) && !live.includes(p)) { notes.push(p + " is no longer on the site, so the board stopped watching it"); delete man.files[p]; }
    const names = [...new Set([...(kvJ("sites") || []), ...Object.keys(conf.sites), d])]; // storage can answer with an old list for a minute, so this computer's own list counts too
    kvPut([...approveRows(d, man, fresh), ["site:" + d, JSON.stringify(rec)], ["sites", JSON.stringify(names)]]); save("board.json", conf);
    await seen(d, () => true, "the site");
    print(shown.filter((x) => x.bad || x.note)); for (const x of notes) console.log("NOTE   ", x);
    // look at this list before trusting the copies: a site that is already hacked must not become the good copy
    const sigs = Object.values(man.files).filter((m) => m.sig).map((m) => m.sig), all = (k) => [...new Set(sigs.flatMap((x) => x[k]))];
    console.log("\nLOOK AT THESE. If you don't know one, the site may already be hacked, so clean it before you go on:\n  scripts from other sites: " + (all("scripts").filter((x) => /^src (https?:)?\/\//.test(x)).map((x) => x.slice(4)).join(", ") || "none") + "\n  frames: " + (all("frames").filter((x) => /^(https?:)?\/\//.test(x)).join(", ") || "none") + "\n  spam words: " + (all("spam").join(", ") || "none"));
    console.log(`\n${d}: ${n(pages.length, "page")} and ${n(live.length, "shared file")} on the board, ${fresh.length} new approved copies, ${same} unchanged, watching ${n(rec.sends.length, "outgoing link")}.`);
    if (changed.length) console.log(`${n(changed.length, "page")} changed since you approved them. Run: check ${d}, then approve ${d}`);
    console.log(rec.heal === "auto" ? (fresh.length ? `Run heal-on ${d} again so the new pages can be repaired too.` : "") : `Repairs are off until the helper is on the server: helper ${d}, then heal-on ${d}.`);
  },
  async helper() {
    const d = args[0], s = site(d); if (!s.home || !s.docroot) stop(`add ${d} --home <your home folder on the server> --docroot <the folder with its index.html> first`);
    if (s.home === s.docroot || s.home.startsWith(s.docroot + "/")) stop("--home must be outside the public folder");
    const name = "selfheal-" + d, P = `${s.home}/${name}`, out = path.join(my, "out", name), php = s.php || "/usr/local/bin/php"; fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(path.join(out, "404"), { recursive: true }); fs.mkdirSync(path.join(out, "optional"));
    const q = (o) => "<?php return [" + Object.entries(o).map(([k, v]) => `'${k}' => ${v === true ? "true" : `'${String(v).replace(/[\\']/g, "\\$&")}'`}`).join(", ") + "];\n", w = (x, b) => fs.writeFileSync(path.join(out, x), b), src = (x) => fs.readFileSync(path.join(root, "host", x), "utf8").replaceAll("{PRIVATE}", P);
    for (const x of ["agent.php", "mailer.php", "log404.php", "seen.php", "report.php", "optional/404.php", "optional/seen.php", "optional/visit.js"]) w(x, src(x));
    const mailer = conf.mailer && conf.sites[conf.mailer] ? conf.mailer : (conf.mailer = d); save("board.json", conf);
    w("agent-config.php", q({ board: conf.url, token: createHmac("sha256", keys.AGENT_TOKEN).update(d).digest("hex"), domain: d, docroot: s.docroot, backups: P + "/backups" }));
    w("config.php", q({ board: conf.url, token: keys.ALERT_TOKEN, to: conf.email, from: conf.from || "alerts@" + d.replace(/^www\./, ""), timezone: conf.timezone, ...(mailer === d ? {} : { only404: true }) }));
    w("sites.json", JSON.stringify({ [d]: { own: [d.replace(/^www\./, "")], ...s.report, dirs: !!s.dirs, ends_html: !!s.html, docroot: s.docroot } })); w(".htaccess", "Require all denied\n"); w("404/.keep", "");
    const tar = name + ".tar.gz"; execSync(`tar -czf ${tar} ${name}`, { cwd: path.join(my, "out") }); const log = (x) => `${php} ${P}/${x}.php >> ${P}/${x}.log 2>&1`;
    console.log(`Made my/out/${tar}. It holds keys, so don't share it.\n\n1. Unpack it in ${s.home} on the server. You get ${P}/, outside the public folder. Delete the uploaded archive.\n2. Add these cron jobs:\n\n4-59/5 * * * * ${log("agent")}\n*/10 * * * * ${log("mailer")}${s.report ? "\n48 * * * * " + log("report") : ""}\n\n3. Test the email: ${php} ${P}/mailer.php --test\n4. Wait 5 minutes, then: heal-on ${d}`);
  },
  async "heal-on"() {
    const d = args[0], s = site(d), rec = kvJ("site:" + d) || stop("the board has no record of that site, run add"), man = kvJ("snapman:" + d), rep = kvJ("agent:" + d);
    if (!rep) stop("the helper has not checked in yet. Is its cron job running? Look at agent.log in its folder");
    const mins = Math.round((Date.now() - Date.parse(rep.t)) / 60000); if (mins > 30) stop(`the helper last checked in ${mins} minutes ago. Look at agent.log in its folder`);
    const can = (x) => /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(html|css|js|txt|xml)$/.test(x) && !/\.\.|\.(php|phtml|phar|cgi|pl|py|sh)\b/i.test(x); // the same rule as in host/agent.php
    if (Object.values(man.files).some((m) => can(m.file) && !(m.file in rep.files))) stop("the helper has not read every page yet, try again in 5 minutes");
    const odd = []; for (const [p, m] of Object.entries(man.files)) { delete m.odd; if (rep.files[m.file] !== m.sha256) { m.odd = 1; odd.push([p, !can(m.file) ? "the helper only puts back html, css, js, txt and xml files with plain names" : rep.files[m.file] === null ? `there is no ${m.file} in ${s.docroot}` : "visitors get something other than the file (changed since you approved it, or altered on the way by a CDN)"]); } }
    const all = Object.keys(man.files).length; if (odd.length === all) stop(`none of the ${all} pages match a file in ${s.docroot}. Is that the right folder? First one: ${odd[0].join(": ")}`);
    const puts = [], had = kvGet(`snap:${d}:.htaccess`); if (rep.ht && !had) { puts.push([`snap:${d}:.htaccess`, rep.ht]); man.htaccess = { sha256: sha(rep.ht), taken: today }; }
    s.heal = rec.heal = "auto"; rec.docroot = s.docroot; kvPut([...puts, ["snapman:" + d, JSON.stringify(man)], ["site:" + d, JSON.stringify(rec)]]); save("board.json", conf); await seen(d, (x) => x.heal === "auto", "that repairs are on");
    for (const [p, why] of odd) console.log("WATCH ONLY", p, "|", why);
    console.log(`Repairs are on for ${all - odd.length} of ${all} pages and files${rep.ht ? " and the server rules" : ". There is no .htaccess file, so redirects can't be added from the board"}.`);
  },
  async "heal-off"() { const d = args[0], s = site(d), rec = kvJ("site:" + d); s.heal = rec.heal = "watch"; kvPut([["site:" + d, JSON.stringify(rec)]]); save("board.json", conf); await seen(d, (x) => x.heal !== "auto", "that repairs are off"); console.log("Repairs are off. The board still watches " + d); },
  async check(go) {
    const d = args[0]; site(d); const rec = kvJ("site:" + d) || stop("no record of that site, run add"), man = kvJ("snapman:" + d) || stop("could not read the approved list"), only = args.slice(1);
    const { shown, same } = await compare(d, rec, man), take = shown.filter((s) => s.body && (!only.length || only.includes(s.p))); print(shown);
    if (go && take.length) kvPut(approveRows(d, man, take));
    console.log(`${same} match, ${take.length} ${go ? "approved" : "would be approved"}, ${shown.filter((s) => s.bad).length} with a problem.`);
  },
  async approve() { await run.check(true); },
  async links() {
    const [d, what, url, group, ...note] = args; site(d); const c = kvJ("links:" + d) || { hosts: [d.replace(/^www\./, "")], links: [] };
    if (what === "add") {
      if (!/^https?:\/\//.test(url || "") || !["paid", "press", "own", "profile", "redirect"].includes(group)) stop("links <domain> add <page address> <paid|press|own|profile|redirect> [note]");
      const l = { url, group }; if (note.length) l.note = note.join(" "); const r = await L.readBacklink(l, d.replace(/^www\./, ""), c.hosts); if (r.s !== "ok") stop("not added: " + L.verdict({ ...l, want: {} }, r).why);
      const x = L.pick(r.links, { to: "https://" + d + "/", text: "" }); l.want = { to: x.to, text: x.text, nf: x.nf, ni: r.ni }; c.links = [...c.links.filter((y) => y.url !== url), l]; kvPut([["links:" + d, JSON.stringify(c)]]);
      console.log(`Watching it: "${x.text}" to ${x.to}, ${x.nf ? "nofollow" : "dofollow"}.`);
    } else if (what === "remove") { const was = c.links.length; c.links = c.links.filter((l) => l.url !== url); if (was === c.links.length) stop("that page is not on the list"); kvPut([["links:" + d, JSON.stringify(c)]]); console.log("Removed."); }
    else for (const l of c.links) console.log([l.off ? "off" : "on", l.group, l.url, l.want.nf ? "nofollow" : "dofollow", l.want.text, l.want.to].join(" | "));
  },
  async run() { site(args[0]); const r = await api("/api/run?domain=" + args[0] + (args[1] ? "&page=" + encodeURIComponent(args[1]) : ""), "POST"); for (const x of r.failing || []) console.log(`FAILED ${x.times} ${x.times === 1 ? "time" : "times in a row"}: ${x.id} ${x.why}`); console.log(`Checked${(r.failing || []).length ? "" : ", every page in this round works"}. A page counts as broken after two failed checks in a row. status can be a minute behind.`); },
  async status() {
    const s = await api("/api/state"); console.log(`${conf.url}\nBoard: ${s.health.length ? s.health.join(", ") : "all good"}`);
    for (const x of s.sites) console.log(`\n${x.domain}: ${x.checked} of ${x.total} checked, last run ${x.last_run || "not yet"}, repairs ${x.heal === "auto" ? "on" : "off"}, domain days left ${x.days_left ?? "unknown"}\n  broken: ${x.down.map((y) => y.id + " " + y.why + (y.fix_note ? " (" + y.fix_note + ")" : "")).join("; ") || "none"}\n  waiting for your OK: ${x.held.map((y) => y.id + " (" + y.reasons.join(", ") + ")").join("; ") || "none"}\n  hidden from Google: ${x.hidden_from_google.map((y) => y.id).join(", ") || "none"}${x.links_to_us ? `\n  links to you: ${x.links_to_us.in_place} of ${x.links_to_us.watched} in place` : ""}\n  lately: ${x.recent_log.slice(0, 5).map((l) => l.kind + " " + l.msg).join(" / ") || "nothing"}`);
  },
  async remove() { const d = args[0]; site(d); kvPut([["sites", JSON.stringify([...new Set([...(kvJ("sites") || []), ...Object.keys(conf.sites)])].filter((x) => x !== d))]]); delete conf.sites[d]; if (conf.mailer === d) { delete conf.mailer; if (Object.keys(conf.sites).length) console.log("That site's server sent the emails. Run helper for another site and install it again so emails keep coming."); } save("board.json", conf); console.log(`The board stopped watching ${d}. Delete its cron jobs and its selfheal-${d} folder on the server.`); },
};
if (!run[cmd]) { console.log(HELP); process.exit(cmd ? 1 : 0); }
try { await run[cmd](); } catch (e) { if (!(e instanceof Stop)) throw e; console.error("STOPPED: " + e.message); process.exitCode = 1; }
