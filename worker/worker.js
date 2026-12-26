// Self-Healing Site: checks your sites from Cloudflare, puts broken pages back, and holds changes until you approve them.
import { signature, judge, judgeFile, sameIndex, diffText, diffLines, textOf, blocksIndex, normHt, listRedirects, setRedirects, redirectProblem, suggest, isProbe, OK_PATH, bareP } from "./lib.js";
import { UA, readBacklink, verdict, fold, plain } from "./links.js";

const BATCH = 20;
const EVERY_RUN = 24; // pages and files checked on every run; the free plan allows 50 outside requests per run
const HEALS_PER_RUN = 1;
const EXPIRY_STEPS = [60, 30, 14, 7, 1];
const DAY = 86400000;

const enc = new TextEncoder();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function hmac(secret, msg) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function same(a, b, secret) {
  return (await hmac(secret, a)) === (await hmac(secret, b));
}
async function signedIn(req, env) {
  const m = (req.headers.get("Cookie") || "").match(/(?:^|;\s*)sb=(\d+)\.([0-9a-f]+)/);
  if (!m || Number(m[1]) < Date.now()) return false;
  return (await hmac(env.SESSION_SECRET, m[1])) === m[2];
}
async function apiOk(req, env) {
  const h = req.headers.get("Authorization") || "";
  return h.startsWith("Bearer ") && (await same(h.slice(7), env.API_TOKEN, env.SESSION_SECRET));
}
// The mailer on the server holds this smaller key: it can read alerts and hand in 404 counts, nothing else.
async function mailerOk(req, env) {
  const h = req.headers.get("Authorization") || "";
  return !!env.ALERT_TOKEN && h.startsWith("Bearer ") && (await same(h.slice(7), env.ALERT_TOKEN, env.SESSION_SECRET));
}
// Each site's helper has its own key, made from AGENT_TOKEN and the domain, so one site's server can't speak for another.
async function agentOk(req, env, domain) {
  const h = req.headers.get("Authorization") || "";
  return !!env.AGENT_TOKEN && !!domain && h.startsWith("Bearer ") && (await same(h.slice(7), await hmac(env.AGENT_TOKEN, String(domain)), env.SESSION_SECRET));
}

async function getJSON(env, key, fallback) {
  const v = await env.BOARD.get(key, "json");
  return v ?? fallback;
}
const blankStatus = () => ({ urls: {}, cursor: 0, lastRun: null, lastPass: null, expiry: {}, fired: [], log: [] });

function addLog(st, kind, msg) {
  st.log.unshift({ t: new Date().toISOString(), kind, msg });
  st.log = st.log.slice(0, 200);
}

// urgent = emailed within minutes, the rest waits for the morning email
function alertOf(st, urgent, msg) {
  st.seq = (st.seq || 0) + 1;
  st.alerts = [...(st.alerts || []), { n: st.seq, t: new Date().toISOString(), urgent, msg }].slice(-100);
}

const bareHost = (d) => d.replace(/^www\./, "");
const isFeed = (site, path) => (site.feed || []).some((p) => (p.endsWith("*") ? path.startsWith(p.slice(0, -1)) : p === path));

function checkList(site) {
  const list = site.pages.map((p) => ({ id: p.path, url: "https://" + site.domain + p.path, expect: p.code || 200, watch: site.watch[p.path] || null, kind: "page" }));
  // Cloudflare in front of a site keeps shared files for hours or days, so ask for an address it has not stored
  for (const p of site.files || []) list.push({ id: p, url: "https://" + site.domain + p + "?sb=" + Date.now(), expect: 200, watch: null, kind: "file" });
  for (const t of site.targets_check || []) list.push({ id: t, url: t, expect: 200, kind: "target" });
  return list;
}

async function sha256hex(buf) {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

async function checkOne(item, wantBody) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(item.url, { cache: "no-store", redirect: item.kind === "target" ? "follow" : "manual", headers: { "User-Agent": UA, "Cache-Control": "no-cache", "X-Self-Healing": "1" }, signal: ctl.signal });
    let why = "";
    let ok = r.status === item.expect;
    if (item.kind === "target") {
      // someone else's server: a bot wall is not an outage, and a redirect is worth a note
      if (r.body) await r.body.cancel();
      if ([401, 403, 429, 503].includes(r.status)) return { c: r.status, ok: true, why: "", note: "check blocked (" + r.status + "), not counted as down" };
      if (ok && r.redirected && r.url !== item.url) return { c: 200, ok: true, why: "", note: "redirects to " + r.url };
      return { c: r.status, ok, why: ok ? "" : "answers " + r.status + ", expected 200" };
    }
    let body = null;
    if (!ok) {
      const loc = r.headers.get("Location");
      why = "answers " + r.status + (loc ? " to " + loc : "") + ", expected " + item.expect;
      if (r.body) await r.body.cancel();
    } else if (item.watch || wantBody) {
      body = await r.arrayBuffer();
      if (item.watch) {
        const text = new TextDecoder().decode(body);
        const missing = item.watch.filter((h) => !text.includes(h) && !text.includes(h.replace(/&/g, "&amp;")));
        if (missing.length) {
          ok = false;
          why = "link missing: " + missing.join(", ");
        }
      }
    } else if (r.body) {
      await r.body.cancel();
    }
    // a noindex or canonical can also arrive in the response headers, where the page's own code never shows it
    let hide = "";
    if (ok && item.kind === "page" && item.expect === 200) {
      const canon = ((r.headers.get("Link") || "").match(/<([^>]+)>\s*;[^,]*rel="?canonical/i) || [])[1];
      if (blocksIndex(r.headers.get("X-Robots-Tag"))) hide = "The server tells Google not to index it (X-Robots-Tag: " + r.headers.get("X-Robots-Tag").slice(0, 80) + ")";
      else if (canon && canon !== item.url) hide = "The server names another address as the real one: " + canon.slice(0, 200);
    }
    return { c: r.status, ok, why, hide, body: ok ? body : null };
  } catch (e) {
    return { c: 0, ok: false, why: "no answer (" + (e && e.name === "AbortError" ? "timed out" : String((e && e.message) || e).slice(0, 80)) + ")" };
  } finally {
    clearTimeout(timer);
  }
}

async function checkExpiry(site, st) {
  const now = Date.now();
  const fresh = st.expiry.checked && now - Date.parse(st.expiry.checked) < 20 * 3600000 && st.expiry.date;
  if (!fresh) {
    try {
      let r = null; // www.example.com and blog.example.com are renewed as example.com
      for (let n = site.domain; n.includes(".") && !(r && r.ok); n = n.slice(n.indexOf(".") + 1)) r = await fetch("https://rdap.org/domain/" + n, { headers: { Accept: "application/rdap+json", "User-Agent": UA } });
      if (!r || !r.ok) throw new Error("RDAP " + (r ? r.status : "has no answer"));
      const d = await r.json();
      const ev = (d.events || []).find((e) => e.eventAction === "expiration");
      if (!ev) throw new Error("no expiry date in RDAP");
      st.expiry = { date: ev.eventDate, checked: new Date().toISOString(), status: (d.status || []).join(", ") };
    } catch (e) {
      st.expiry = { ...st.expiry, checked: new Date().toISOString(), err: String(e.message || e) };
    }
  }
  if (!st.expiry.date) return;
  const days = Math.floor((Date.parse(st.expiry.date) - now) / DAY);
  if (days > 60) st.fired = [];
  for (const step of EXPIRY_STEPS) {
    if (days <= step && !st.fired.includes(step)) {
      st.fired.push(step);
      alertOf(st, true, "The domain " + site.domain + " runs out in " + days + " day" + (days === 1 ? "" : "s") + ", on " + st.expiry.date.slice(0, 10) + (site.registrar ? ". Renew it at " + site.registrar : "") + ".");
      addLog(st, "expiry", site.domain + " expires in " + days + " day" + (days === 1 ? "" : "s") + " (" + st.expiry.date.slice(0, 10) + "), " + step + "-day alert");
    }
  }
}

// ---- the helper on the site's server asks for work every 5 minutes, so no hosting key is ever stored here ----
const canWrite = (site) => site.heal === "auto" && !!site.docroot;
const ODD = "this page isn't confirmed as a plain file on the server, so the board won't write to it (run heal-on)";
const jobsKey = (d) => "jobs:" + d;
const HOUR = 3600000;
async function agentRep(env, site) {
  const r = await getJSON(env, "agent:" + site.domain, null);
  if (!r || Date.now() - Date.parse(r.t) > 30 * 60000) throw new Error("the helper on the server has not checked in");
  return r;
}
const openJobs = async (env, d) => (await getJSON(env, jobsKey(d), [])).filter((j) => Date.now() - Date.parse(j.t) < HOUR);
async function queue(env, site, job) {
  const jobs = await openJobs(env, site.domain);
  if (jobs.some((j) => j.rel === job.rel)) throw new Error("that file already has a change on its way, try again in 5 minutes");
  jobs.push({ id: crypto.randomUUID(), t: new Date().toISOString(), ...job });
  await env.BOARD.put(jobsKey(site.domain), JSON.stringify(jobs));
}
// A working helper reports at least every 20 minutes. Quiet for longer usually means its server is down too, so nobody should wait for it.
const silent = (rep) => Date.now() - Date.parse(rep.t || 0) > 22 * 60000;
async function healByAgent(env, site, man, item, since) {
  const m = man.files[item.id];
  if (!m) return { action: "none", msg: "no saved copy of this page, needs you" };
  if (m.odd) return { action: "none", msg: ODD + ", needs you" };
  const rep = await agentRep(env, site);
  const snap = await env.BOARD.get("snap:" + site.domain + ":.htaccess"), rules = !!snap && normHt(rep.ht) !== normHt(snap);
  // a report from before we saw the break, with nothing wrong in it, says nothing about it: wait for the next one, it costs no try
  if (rep.files[m.file] === undefined || (rep.files[m.file] === m.sha256 && !rules && since && rep.t < since)) return { wait: true, silent: silent(rep) };
  if (rep.files[m.file] !== m.sha256) {
    await queue(env, site, { rel: m.file, page: item.id, key: "snap:" + site.domain + ":" + item.id, sha: m.sha256, kind: "heal" });
    return { queued: true, msg: "the helper on the server is putting the saved copy back" };
  }
  if (rules) {
    await queue(env, site, { rel: ".htaccess", page: item.id, key: "snap:" + site.domain + ":.htaccess", sha: await sha256hex(enc.encode(snap)), kind: "heal" });
    return { queued: true, msg: "the helper on the server is putting the saved server rules back" };
  }
  return { action: "none", msg: "the page file and .htaccess both match the saved copy, so the cause is elsewhere, needs you" };
}
function fixedNow(st, site, item, msg) {
  const u = st.urls[item.id] || (st.urls[item.id] = { kind: item.kind });
  delete u.heal; // a fix that worked clears the retry wait, so a new break gets fixed at once
  if (!u.told) alertOf(st, false, site.domain + item.id + " broke and the board put it back: " + msg + ".");
  else alertOf(st, true, site.domain + item.id + " works again: " + msg + ".");
  delete u.told;
  Object.assign(u, { f: 0, since: null, why: "", c: item.expect });
  addLog(st, "fix", site.domain + item.id + ": " + msg);
}
// What the helper hands in: the state of the files, and how its last jobs went.
async function takeAgent(env, b) {
  const site = await getJSON(env, "site:" + b.domain, null);
  if (!site) return null;
  const d = site.domain, now = new Date().toISOString();
  const man = await getJSON(env, "snapman:" + d, { files: {} });
  let ht = "";
  try { ht = new TextDecoder().decode(Uint8Array.from(atob(String(b.ht || "")), (c) => c.charCodeAt(0))).slice(0, 300000); } catch { return null; }
  const files = {};
  for (const [k, v] of Object.entries(b.files || {}).slice(0, 5000)) if (/^[A-Za-z0-9._\/-]{1,300}$/.test(k) && (v === null || /^[0-9a-f]{64}$/.test(v))) files[k] = v;
  const old = await getJSON(env, "agent:" + d, null);
  if (!old || old.ht !== ht || JSON.stringify(old.files) !== JSON.stringify(files) || Date.now() - Date.parse(old.t) > 14 * 60000) await env.BOARD.put("agent:" + d, JSON.stringify({ t: now, files, ht }));
  if (!canWrite(site)) return { jobs: [], watch: Object.values(man.files).map((m) => m.file) }; // repairs are not switched on yet
  let jobs = await openJobs(env, d);
  const done = (Array.isArray(b.done) ? b.done : []).slice(0, 10).map((r) => ({ r, j: jobs.find((j) => j.id === r.id) })).filter((x) => x.j);
  if (done.length) {
    const st = await getJSON(env, "status:" + d, blankStatus());
    const nf = await getJSON(env, "nf:" + d, {}), nf0 = JSON.stringify(nf);
    for (const { r, j } of done) await finish(env, site, st, man, nf, j, { ok: r.ok === true, msg: String(r.msg || "").slice(0, 200), was: String(r.was || "") });
    const ids = done.map((x) => x.j.id);
    jobs = jobs.filter((j) => !ids.includes(j.id));
    await env.BOARD.put(jobsKey(d), JSON.stringify(jobs));
    if (JSON.stringify(nf) !== nf0) await env.BOARD.put("nf:" + d, JSON.stringify(nf));
    await env.BOARD.put("snapman:" + d, JSON.stringify(man));
    await env.BOARD.put("status:" + d, JSON.stringify(st));
  }
  const out = [];
  for (const j of jobs.slice(0, 3)) {
    const body = await env.BOARD.get(j.key, "arrayBuffer");
    if (!body || (await sha256hex(body)) !== j.sha) continue; // storage still settling, or replaced since: next time or never
    let s = ""; const u8 = new Uint8Array(body);
    for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192));
    out.push({ id: j.id, rel: j.rel, sha: j.sha, base: j.base || "", test: j.test || null, body: btoa(s) });
  }
  return { jobs: out, watch: Object.values(man.files).map((m) => m.file) };
}
async function finish(env, site, st, man, nf, j, r) {
  const d = site.domain, held = (st.held || {})[j.page];
  if (j.kind === "heal") {
    const item = checkList(site).find((i) => i.id === j.page);
    if (!item) return;
    const what = j.rel === ".htaccess" ? "restored .htaccess from the saved copy, old one backed up" : "restored " + j.rel + " from the saved copy (" + (r.was === "missing" ? "the file was missing" : "the file had changed, old copy backed up") + ")";
    let t = r.ok ? await checkOne(item) : { ok: false };
    for (let i = 0; r.ok && !t.ok && i < 3; i++) { await pause(env); t = await checkOne(item); }
    if (t.ok) return fixedNow(st, site, item, what);
    const u = st.urls[item.id], msg = r.ok ? what + ", but it still fails: " + t.why : "not fixed: " + r.msg;
    if (u) u.heal = { n: (u.heal || { n: 1 }).n, t: new Date().toISOString(), msg };
    addLog(st, "not fixed", d + item.id + ": " + msg);
  } else if (j.kind === "putback") {
    if (!r.ok) {
      if (held) delete held.busy;
      return alertOf(st, true, labelOf(d, j.page) + ": the old copy could not be put back: " + r.msg + ".");
    }
    if (st.held) delete st.held[j.page];
    addLog(st, "put back", labelOf(d, j.page) + ": you put the approved copy back, the changed one is saved");
    st.undo = (st.undo || []).filter((u) => !(u.what === "putback" && u.path === j.page));
    remember(st, { what: "putback", path: j.page });
  } else if (j.kind === "unputback") {
    if (!r.ok) return alertOf(st, true, labelOf(d, j.page) + ": the undo did not work: " + r.msg + ".");
    addLog(st, "undone", labelOf(d, j.page) + ": the changed copy is live again");
  } else if (j.kind === "redirect" || j.kind === "unredirect") {
    const add = j.kind === "redirect", e = nf[j.from];
    if (!r.ok) {
      if (e && add) e.state = "new";
      return alertOf(st, true, d + j.from + ": " + (add ? "no redirect was made" : "the redirect is still there") + ", " + r.msg + ".");
    }
    const next = await env.BOARD.get(j.key, "arrayBuffer");
    if (next) {
      await env.BOARD.put(snapKey(d, ".htaccess"), next);
      man.htaccess = { sha256: j.sha, taken: new Date().toISOString().slice(0, 10) };
    }
    if (e) e.state = add ? "redirected" : "new";
    addLog(st, add ? "redirect" : "undone", d + j.from + (add ? " now goes to " + j.to : ": redirect removed"));
    if (add) remember(st, { what: "redirect", path: j.from, to: j.to });
  }
}

async function healSite(env, site, st, man, list, now) {
  let done = 0;
  for (const item of list) {
    if (done >= HEALS_PER_RUN) break;
    const u = st.urls[item.id];
    if (!u || item.kind === "target" || u.f < 2) continue;
    const hl = u.heal || { n: 0, t: null };
    if (hl.n >= 3 || (hl.t && Date.parse(now) - Date.parse(hl.t) < 6 * 3600000)) continue;
    done++;
    let res;
    try {
      res = await healByAgent(env, site, man, item, u.since);
    } catch (e) {
      res = { action: "error", msg: "fix did not run: " + String((e && e.message) || e).slice(0, 160) };
    }
    if (res.wait) { u.heal = { n: hl.n, t: null, wait: true, silent: res.silent, msg: res.silent ? "the helper on the server has gone quiet too" : "waiting for the helper on the server" }; continue; }
    u.heal = { n: hl.n + 1, t: now, msg: res.msg };
    if (res.queued) { u.heal.queued = true; continue; } // the helper reports back how it went
    addLog(st, "not fixed", site.domain + item.id + ": " + res.msg + (hl.n + 1 >= 3 ? " (third try, giving up)" : ""));
  }
}

const snapKey = (d, id) => "snap:" + d + ":" + id;
const heldKey = (d, id) => "held:" + d + ":" + id;
const prevKey = (d, id) => "prev:" + d + ":" + id;
const labelOf = (domain, id) => (id === ".htaccess" ? domain + " server rules" : domain + id);

// Put a change on hold: the approved copy stays as it is until someone says yes on the board.
async function hold(env, site, st, id, body, sha, reasons, diff, key) {
  st.held = st.held || {};
  const was = st.held[id];
  const urgent = reasons.some((r) => r.urgent);
  await env.BOARD.put(heldKey(site.domain, id), body);
  st.held[id] = { t: was ? was.t : new Date().toISOString(), sha, key, urgent, reasons: reasons.map((r) => r.msg.slice(0, 300)).slice(0, 8), diff: diff || null };
  if (was && was.key === key) return; // same change, seen again on a page that also updates itself
  const msg = labelOf(site.domain, id) + ": " + st.held[id].reasons.join(". ");
  addLog(st, "changed", msg);
  alertOf(st, urgent, msg + ".");
}
function release(st, domain, id) {
  if (!st.held || !st.held[id]) return;
  delete st.held[id];
  addLog(st, "cleared", labelOf(domain, id) + " matches its approved copy again");
}

// Compare one healthy page with its approved copy.
async function compare(env, site, st, man, item, body, now) {
  const m = man.files[item.id];
  const sha = await sha256hex(body);
  if (sha === m.sha256) { release(st, site.domain, item.id); return false; }
  const was = (st.held || {})[item.id];
  if (was && was.sha === sha) return false;
  const text = new TextDecoder().decode(body);
  if (item.kind === "file") {
    const old = (await env.BOARD.get(snapKey(site.domain, item.id))) || "";
    if (sameIndex(item.id, old, text)) {
      // only the hourly job's dates moved: this becomes the saved copy
      await env.BOARD.put(snapKey(site.domain, item.id), body);
      man.files[item.id] = { ...m, size: body.byteLength, sha256: sha, taken: now.slice(0, 10) };
      release(st, site.domain, item.id);
      return true;
    }
    const d = diffLines(old, text);
    await hold(env, site, st, item.id, body, sha, judgeFile(item.id, old, text), { was: d.gone.slice(0, 6).join("\n").slice(0, 400), now: d.added.slice(0, 6).join("\n").slice(0, 400) }, sha);
    return false;
  }
  const feed = isFeed(site, item.id);
  let old = null;
  if (!m.sig) {
    old = await env.BOARD.get(snapKey(site.domain, item.id));
    if (old === null) return false;
    m.sig = signature(old, site.domain);
  }
  const sig = signature(text, site.domain);
  const reasons = judge(m.sig, sig, feed);
  if (!reasons.length) {
    // an ordinary update on a page that updates itself: nothing risky moved, so it becomes the saved copy
    await env.BOARD.put(snapKey(site.domain, item.id), body);
    man.files[item.id] = { ...m, size: body.byteLength, sha256: sha, sig, taken: now.slice(0, 10) };
    release(st, site.domain, item.id);
    return true;
  }
  if (old === null) old = (await env.BOARD.get(snapKey(site.domain, item.id))) || "";
  await hold(env, site, st, item.id, body, sha, reasons, diffText(textOf(old), textOf(text)), feed ? JSON.stringify(reasons) : sha);
  return false;
}

async function compareHt(env, site, st) {
  const live = (await agentRep(env, site)).ht;
  const old = await env.BOARD.get(snapKey(site.domain, ".htaccess"));
  if (old === null) return;
  if (normHt(live) === normHt(old)) { delete st.htf; return release(st, site.domain, ".htaccess"); }
  // the helper's report can be minutes older than a change we just made, so look twice
  st.htf = (st.htf || 0) + 1;
  if (st.htf < 2 || (await openJobs(env, site.domain)).some((j) => j.rel === ".htaccess")) return;
  const sha = await sha256hex(enc.encode(normHt(live)));
  if (((st.held || {})[".htaccess"] || {}).sha === sha) return;
  const d = diffLines(normHt(old), normHt(live));
  const reasons = judgeFile(".htaccess");
  if (listRedirects(old).length > listRedirects(live).length) reasons.push({ urgent: true, msg: "Redirects you approved on this board are gone from it" });
  await hold(env, site, st, ".htaccess", live, sha, reasons, { was: d.gone.slice(0, 8).join("\n").slice(0, 500), now: d.added.slice(0, 8).join("\n").slice(0, 500) }, sha);
}

// ---- links to you: a few pages on other sites per run, each one about once a day ----
const LINKS_PER_RUN = 3;
const linkWord = (l) => (l.group === "redirect" ? "The old domain " + l.url : "The link on " + l.url) + (l.want.text && l.group !== "redirect" ? ' ("' + l.want.text.slice(0, 60) + '")' : "") + (l.group === "paid" ? " (paid)" : "");
function takeLink(site, st, l, res, now) {
  const v = verdict(l, res);
  const { rec, event } = fold(st.back[l.url], v, now);
  st.back[l.url] = rec;
  if (event === "lost") {
    addLog(st, "link lost", l.url + ": " + rec.why);
    alertOf(st, false, linkWord(l) + " to " + (l.want.to || site.domain) + ": " + rec.why + ".");
  } else if (event === "back") {
    addLog(st, "link back", l.url);
    alertOf(st, false, linkWord(l) + " is fine again.");
  }
}
async function checkLinks(env, site, st) {
  const conf = await getJSON(env, "links:" + site.domain, null);
  if (!conf) return;
  const on = conf.links.filter((l) => !l.off), byUrl = new Map(on.map((l) => [l.url, l]));
  st.back = st.back || {};
  for (const u of Object.keys(st.back)) if (!byUrl.has(u)) delete st.back[u];
  const now = Date.now();
  const due = on.filter((l) => ((st.back[l.url] || {}).next || 0) <= now).sort((a, b) => ((st.back[a.url] || {}).next || 0) - ((st.back[b.url] || {}).next || 0)).slice(0, LINKS_PER_RUN);
  const got = await Promise.all(due.map((l) => readBacklink(l, bareHost(site.domain), conf.hosts)));
  due.forEach((l, i) => takeLink(site, st, l, got[i], now));
}

async function runSite(env, domain, page) {
  const site = await getJSON(env, "site:" + domain, null);
  if (!site) return null;
  const st = await getJSON(env, "status:" + domain, blankStatus());
  const man = await getJSON(env, "snapman:" + domain, { files: {} });
  const list = checkList(site);
  const ids = new Set(list.map((i) => i.id));
  for (const k of Object.keys(st.urls)) if (!ids.has(k)) delete st.urls[k];
  // the home page, shared files and pages with watched links are checked on every run, the rest in turns
  const rank = (i) => (i.id === "/" ? 0 : i.kind === "file" ? 1 : (site.always || []).includes(i.id) ? 2 : i.watch ? 3 : 9);
  const prio = list.filter((i) => i.kind !== "target" && rank(i) < 9).sort((a, b) => rank(a) - rank(b)).slice(0, EVERY_RUN);
  const prioIds = new Set(prio.map((i) => i.id));
  const rest = list.filter((i) => !prioIds.has(i.id));
  if (st.cursor >= rest.length) st.cursor = 0;
  const slice = rest.slice(st.cursor, st.cursor + BATCH);
  const batch = [...prio, ...slice], asked = page && list.find((i) => i.id === page);
  if (asked && !batch.includes(asked)) batch.push(asked);
  st.passN = st.passN || 0;
  const now = new Date().toISOString();
  const results = await Promise.all(batch.map((item) => checkOne(item, item.kind !== "target" && !!man.files[item.id])));
  let manChanged = false;
  for (let i = 0; i < batch.length; i++) {
    const item = batch[i];
    const r = results[i];
    const prev = st.urls[item.id] || { f: 0, since: null };
    const rec = { c: r.c, t: now, f: r.ok ? 0 : prev.f + 1, since: r.ok ? null : prev.since || now, why: r.why, kind: item.kind, note: r.note || "" };
    if (!r.ok && prev.heal) rec.heal = prev.heal;
    if (!r.ok && prev.told) rec.told = prev.told;
    const name = item.kind === "target" ? "Link target " + item.id : site.domain + item.id;
    if (!r.ok && rec.f === 2) addLog(st, "down", name + " " + r.why);
    if (r.ok && prev.f >= 2) addLog(st, "up", name + " is back (" + r.c + ")");
    if (r.ok && prev.told) alertOf(st, true, name + " works again.");
    if (r.hide) {
      rec.hide = r.hide;
      rec.hf = (prev.hf || 0) + 1;
      if (rec.hf === 2) {
        addLog(st, "hidden", name + ": " + r.hide);
        alertOf(st, true, name + ": " + r.hide + ".");
      }
    } else if (r.ok && (prev.hf || 0) >= 2) {
      addLog(st, "cleared", name + " can be indexed again");
      alertOf(st, true, name + " can be indexed again.");
    } else if (!r.ok && prev.hf) { rec.hide = prev.hide; rec.hf = prev.hf; }
    st.urls[item.id] = rec;
    if (r.ok && r.body && man.files[item.id] && (await compare(env, site, st, man, item, r.body, now))) manChanged = true;
  }
  st.cursor += slice.length;
  if (st.cursor >= rest.length) {
    st.cursor = 0;
    st.lastPass = now;
    st.passN++;
  }
  st.lastRun = now;
  if (canWrite(site)) {
    await healSite(env, site, st, man, list, now);
    try {
      await compareHt(env, site, st);
      if (st.blind >= 8) alertOf(st, true, site.domain + ": the helper on the server is checking in again.");
      st.blind = 0;
    } catch (e) {
      // two hours without the helper means self-fix and the rules check are off, so say so once
      st.blind = (st.blind || 0) + 1;
      st.blindWhy = String((e && e.message) || e).slice(0, 160);
      if (st.blind === 8) alertOf(st, true, site.domain + ": " + st.blindWhy + ", so self-fix is off until it does.");
    }
  }
  tellDown(site, st);
  if (manChanged) await env.BOARD.put("snapman:" + domain, JSON.stringify(man));
  await checkExpiry(site, st);
  try { await checkLinks(env, site, st); st.linksErr = ""; } catch (e) { st.linksErr = String((e && e.message) || e).slice(0, 200); }
  await env.BOARD.put("status:" + domain, JSON.stringify(st));
  return st;
}

// Email what is still broken after the self-fix had its turn. A dead home page is one alert, not two hundred.
function tellDown(site, st) {
  const beingFixed = (u) => u.heal && (u.heal.wait ? !u.heal.silent && Date.now() - Date.parse(u.since) < 40 * 60000 : u.heal.queued && Date.now() - Date.parse(u.heal.t) < 20 * 60000);
  const bad = Object.entries(st.urls).filter(([, u]) => u.f >= 2 && !u.told && !beingFixed(u));
  if (!bad.length) return;
  const home = st.urls["/"];
  if (home && home.f >= 2) {
    if (beingFixed(home)) return;
    if (!home.told) alertOf(st, true, site.domain + " is down: the home page " + home.why + ".");
    home.told = 1;
    return;
  }
  for (const [, u] of bad) u.told = 1;
  const say = ([id, u]) => (u.kind === "target" ? id : site.domain + id) + " " + u.why + (u.heal ? " (self-fix: " + u.heal.msg + ")" : "");
  alertOf(st, true, bad.slice(0, 5).map(say).join("; ") + (bad.length > 5 ? "; and " + (bad.length - 5) + " more pages" : "") + ".");
}

// ---- what the buttons on the board do ----
function remember(st, u) {
  st.undo = [{ id: (st.undoN = (st.undoN || 0) + 1), t: new Date().toISOString(), ...u }, ...(st.undo || [])].slice(0, 12);
}
const busy = (h) => h && h.busy && Date.now() - Date.parse(h.busy) < 30 * 60000;
async function approve(env, site, st, man, id) {
  const held = (st.held || {})[id];
  if (!held) throw new Error("that change is no longer waiting");
  if (busy(held)) throw new Error("the old copy is already on its way back");
  const d = site.domain;
  const body = await env.BOARD.get(heldKey(d, id), "arrayBuffer");
  if (!body) throw new Error("the changed copy is missing from storage");
  const old = await env.BOARD.get(snapKey(d, id), "arrayBuffer");
  if (old) await env.BOARD.put(prevKey(d, id), old);
  await env.BOARD.put(snapKey(d, id), body);
  const today = new Date().toISOString().slice(0, 10);
  if (id === ".htaccess") man.htaccess = { sha256: await sha256hex(body), taken: today };
  else {
    const m = man.files[id];
    man.files[id] = { ...m, size: body.byteLength, sha256: await sha256hex(body), taken: today };
    if (m.sig || !(site.files || []).includes(id)) man.files[id].sig = signature(new TextDecoder().decode(body), d);
  }
  delete st.held[id];
  addLog(st, "approved", labelOf(d, id) + ": you kept the change");
  st.undo = (st.undo || []).filter((u) => !(u.what === "approve" && u.path === id));
  if (old) remember(st, { what: "approve", path: id });
}
function placeOf(site, man, id) {
  if (id === ".htaccess") return ".htaccess";
  return (man.files[id] || {}).file || null;
}
async function putBack(env, site, st, man, id) {
  const held = (st.held || {})[id];
  if (!held) throw new Error("that change is no longer waiting");
  const good = await env.BOARD.get(snapKey(site.domain, id), "arrayBuffer");
  if (!good) throw new Error("the approved copy is missing from storage");
  const rel = placeOf(site, man, id);
  if (!canWrite(site) || !rel) throw new Error("the board can't write to this site");
  if ((man.files[id] || {}).odd) throw new Error(ODD);
  if (busy(held)) throw new Error("the old copy is already on its way back");
  await agentRep(env, site);
  await queue(env, site, { rel, page: id, key: snapKey(site.domain, id), sha: await sha256hex(good), kind: "putback" });
  held.busy = new Date().toISOString();
  return "The approved copy goes live within 5 minutes.";
}
async function changeRedirects(env, site, st, edit, plan) {
  if (!canWrite(site)) throw new Error("the board can't write to this site");
  if ((st.held || {})[".htaccess"]) throw new Error("the server rules changed and wait for your OK, so answer that first");
  const live = (await agentRep(env, site)).ht;
  const good = await env.BOARD.get(snapKey(site.domain, ".htaccess"));
  if (good === null || normHt(live) !== normHt(good)) throw new Error("the server rules don't match the approved copy, so nothing was changed");
  const next = setRedirects(live, site.domain, edit(listRedirects(live)));
  if (next === live) return;
  // the helper writes it, tests it from the server and puts the old rules back if the test fails
  const body = enc.encode(next), sha = await sha256hex(body), key = "jobbody:" + site.domain + ":" + sha.slice(0, 16);
  await env.BOARD.put(key, body, { expirationTtl: 86400 });
  await queue(env, site, { rel: ".htaccess", key, sha, base: await sha256hex(enc.encode(live)), test: { from: plan.from, to: plan.to, gone: plan.kind === "unredirect" }, ...plan });
}
const pause = (env) => new Promise((r) => setTimeout(r, env.WAIT_MS === undefined ? 1600 : env.WAIT_MS));
async function answers(url) {
  const r = await fetch(url, { cache: "no-store", redirect: "manual", headers: { "User-Agent": UA, "Cache-Control": "no-cache", "X-Self-Healing": "1" } });
  if (r.body) await r.body.cancel();
  return { c: r.status, to: r.headers.get("Location") || "" };
}
async function addRedirect(env, site, st, nf, from, to) {
  from = from.replace(/\/$/, "");
  const base = "https://" + site.domain;
  const why = redirectProblem(site, from, to, canWrite(site) ? listRedirects((await agentRep(env, site)).ht) : []);
  if (why) throw new Error("No redirect made: " + why);
  if ((await answers(base + from)).c !== 404) throw new Error("No redirect made: that address doesn't answer 404 any more");
  if ((await answers(base + to)).c !== 200) throw new Error("No redirect made: the target page doesn't open right now");
  await changeRedirects(env, site, st, (l) => [...l, { from, to }], { kind: "redirect", from, to });
  if (nf[from]) nf[from].state = "working";
  return "The redirect goes live within 5 minutes, after a test. You get an email only if the test fails.";
}
async function undo(env, site, st, man, uid) {
  const u = (st.undo || []).find((x) => String(x.id) === String(uid));
  if (!u) throw new Error("that step can't be undone any more");
  const d = site.domain;
  if (u.what === "redirect") {
    await changeRedirects(env, site, st, (l) => l.filter((r) => r.from !== u.path), { kind: "unredirect", from: u.path, to: u.to });
    st.undo = st.undo.filter((x) => x !== u);
    return "It goes away within 5 minutes.";
  } else if (u.what === "approve") {
    const prev = await env.BOARD.get(prevKey(d, u.path), "arrayBuffer");
    if (!prev) throw new Error("the older copy is missing from storage");
    await env.BOARD.put(snapKey(d, u.path), prev);
    const base = { size: prev.byteLength, sha256: await sha256hex(prev), taken: new Date().toISOString().slice(0, 10) };
    if (u.path === ".htaccess") man.htaccess = base;
    else {
      const m = man.files[u.path];
      man.files[u.path] = { ...m, ...base };
      if (m.sig) man.files[u.path].sig = signature(new TextDecoder().decode(prev), d);
    }
    addLog(st, "undone", labelOf(d, u.path) + ": the older copy is the approved one again");
  } else {
    const changed = await env.BOARD.get(heldKey(d, u.path), "arrayBuffer");
    if (!changed) throw new Error("the changed copy is missing from storage");
    if (!canWrite(site)) throw new Error("the board can't write to this site");
    await agentRep(env, site);
    await queue(env, site, { rel: placeOf(site, man, u.path), page: u.path, key: heldKey(d, u.path), sha: await sha256hex(changed), kind: "unputback" });
    st.undo = st.undo.filter((x) => x !== u);
    return "The changed copy goes live again within 5 minutes.";
  }
  st.undo = st.undo.filter((x) => x !== u);
}
async function act(env, form) {
  const domain = String(form.get("domain") || "");
  const site = await getJSON(env, "site:" + domain, null);
  if (!site) return { err: "Unknown site" };
  const st = await getJSON(env, "status:" + domain, blankStatus());
  const man = await getJSON(env, "snapman:" + domain, { files: {} });
  const nf = await getJSON(env, "nf:" + domain, {}), nf0 = JSON.stringify(nf);
  const what = String(form.get("do") || ""), path = String(form.get("path") || "");
  let msg = "", err = "";
  try {
    if (what === "approve") { await approve(env, site, st, man, path); msg = "Kept. That version is now the approved copy."; }
    else if (what === "approveall") {
      const ids = Object.keys(st.held || {}).filter((id) => !st.held[id].urgent && !busy(st.held[id]));
      for (const id of ids) await approve(env, site, st, man, id);
      msg = "Kept " + plural(ids.length, "change") + ".";
    } else if (what === "putback") msg = (await putBack(env, site, st, man, path)) || "The approved copy is live again.";
    else if (what === "redirect") msg = (await addRedirect(env, site, st, nf, path, String(form.get("to") || "").trim()));
    else if (what === "ignore") { if (nf[path]) nf[path].state = "ignored"; msg = "Hidden. It stays a 404."; }
    else if (what === "mapok") {
      const sig = String(form.get("sig") || "");
      if (!/^[0-9a-f]{12}$/.test(sig)) throw new Error("that list is no longer waiting");
      st.mapOk = sig; msg = "OK. They go into the sitemaps within the hour.";
    } else if (what === "linkok" || what === "linkoff" || what === "linkon") {
      const conf = await getJSON(env, "links:" + domain, { links: [] });
      const l = conf.links.find((x) => x.url === path), rec = (st.back || {})[path];
      if (!l) throw new Error("that link is no longer on the list");
      if (what === "linkok") {
        if (!rec || !rec.seen) throw new Error("there is no link on that page to accept");
        l.want = rec.seen; msg = "OK. The board now expects the link the way it looks today.";
      } else { l.off = what === "linkoff"; msg = l.off ? "The board stopped watching that link." : "The board watches that link again."; }
      await env.BOARD.put("links:" + domain, JSON.stringify(conf));
      if (st.back) delete st.back[path];
    } else if (what === "undo") msg = (await undo(env, site, st, man, form.get("id"))) || "Undone.";
    else err = "Unknown button";
  } catch (e) { err = String((e && e.message) || e).slice(0, 300); }
  if (JSON.stringify(nf) !== nf0) await env.BOARD.put("nf:" + domain, JSON.stringify(nf)); // an untouched copy may be older than the counts just handed in
  await env.BOARD.put("snapman:" + domain, JSON.stringify(man));
  await env.BOARD.put("status:" + domain, JSON.stringify(st));
  return { domain, msg, err };
}

// 404 counts handed in by the server. Everything in here was typed by strangers, so it is checked and cut.
async function take404(env, b) {
  let site = await getJSON(env, "site:" + b.domain, null);
  if (!site) { site = await getJSON(env, "site:www." + b.domain, null); b.domain = "www." + b.domain; }
  if (!site || !Array.isArray(b.rows)) return null;
  const nf = await getJSON(env, "nf:" + b.domain, {});
  const st = await getJSON(env, "status:" + b.domain, blankStatus());
  const day = (x) => (/^\d{4}-\d\d-\d\d$/.test(x) ? x : new Date().toISOString().slice(0, 10));
  let news = 0, kept = 0;
  for (const r of b.rows.slice(0, 300)) {
    const p = String(r.path || "").replace(/(.)\/$/, "$1");
    if (!OK_PATH.test(p) || isProbe(p) || site.pages.some((x) => bareP(x.path) === p)) continue;
    const n = Math.min(Math.max(1, Number(r.n) | 0), 100000);
    const e = nf[p] || (nf[p] = { n: 0, first: day(r.first), refs: {}, state: "new", best: suggest(p, site.pages) });
    e.n += n;
    e.last = day(r.last);
    for (const [k, v] of Object.entries(r.refs || {}).slice(0, 5)) if (/^[a-z0-9.-]{3,100}(\/[^\s<>"']{0,200})?$/i.test(k)) e.refs[k] = (e.refs[k] || 0) + (Number(v) | 0);
    e.refs = Object.fromEntries(Object.entries(e.refs).sort((a, c) => c[1] - a[1]).slice(0, 5));
    if (e.state === "new" && !e.told && worthAsking(e)) { e.told = 1; news++; }
    kept++;
  }
  const keep = Object.entries(nf).sort((a, c) => (c[1].state !== "new") - (a[1].state !== "new") || c[1].n - a[1].n).slice(0, 300);
  await env.BOARD.put("nf:" + b.domain, JSON.stringify(Object.fromEntries(keep)));
  if (news) {
    alertOf(st, false, b.domain + ": visitors hit " + plural(news, "new dead address", "new dead addresses") + ". The board has a suggested redirect for each one that has a match.");
    await env.BOARD.put("status:" + b.domain, JSON.stringify(st));
  }
  return { kept, news };
}
// ---- hourly report from the server: sitemaps, noindex, tag, visitors ----
const cleanPaths = (a, max = 2000) => (Array.isArray(a) ? a : []).map(String).filter((p) => p === "/" || OK_PATH.test(p)).slice(0, max);
const KINDS = { search: "Search engine", ai: "AI assistant", social: "Social site", site: "Website" };
// ---- how people use the pages ----
const V_MIN = 20; // Google visits a page needs before its numbers mean anything
const V_KINDS = { google: "Google", search: "Other search", ai: "AI assistants", social: "Social", site: "Other sites", direct: "Direct or unknown", own: "From another page of yours" };
function cleanVisits(v) {
  if (!v || typeof v !== "object") return null;
  const num = (x) => Math.max(0, Number(x) | 0), day = (x) => (/^\d{4}-\d\d-\d\d$/.test(x) ? x : ""), pair = (x) => (Array.isArray(x) ? [num(x[0]), num(x[1])] : [0, 0]);
  const pages = {};
  for (const [p, e] of Object.entries(v.pages || {}).slice(0, 400)) {
    if ((p !== "/" && !OK_PATH.test(p)) || !e) continue;
    pages[p] = { n: num(e.n), t: num(e.t), g: num(e.g), gt: num(e.gt), gs: Math.min(100, num(e.gs)), short: num(e.short), long: num(e.long), back: num(e.back), new: pair(e.new), old: pair(e.old),
      next: Object.fromEntries(Object.entries(e.next || {}).filter(([x]) => x === "/" || OK_PATH.test(x) || /^[A-Za-z0-9.-]{3,90}$/.test(x)).slice(0, 3).map(([x, n]) => [x, num(n)])) };
  }
  return { since: day(v.since), last: day(v.last), days: num(v.days), total: num(v.total), kinds: Object.fromEntries(Object.keys(V_KINDS).filter((k) => (v.kinds || {})[k]).map((k) => [k, { n: num(v.kinds[k].n), t: num(v.kinds[k].t) }])), pages };
}
// Pages that get Google visits but lose people: at least a third leave at once, or a fifth come back in from Google. Most people lost first.
function toFix(v) {
  if (!v) return [];
  return Object.entries(v.pages).filter(([, e]) => e.g >= V_MIN && (e.short / e.g >= 1 / 3 || e.back / e.g >= 0.2)).map(([path, e]) => ({ path, ...e })).sort((a, b) => b.short + b.back - (a.short + a.back) || b.g - a.g);
}
// typical time from Google down 40% or more against the two weeks before, with enough visits on both sides
function fallen(v) {
  if (!v) return [];
  return Object.entries(v.pages).filter(([, e]) => e.new[0] >= V_MIN && e.old[0] >= V_MIN && e.old[1] >= 10 && e.new[1] <= e.old[1] * 0.6).map(([path, e]) => ({ path, ...e }));
}
const secs = (n) => (n < 60 ? n + " sec" : Math.floor(n / 60) + " min" + (n % 60 ? " " + (n % 60) + " sec" : ""));
const share = (a, b) => (b ? Math.round((a / b) * 100) + "%" : "");

async function takeReport(env, b) {
  const site = await getJSON(env, "site:" + b.domain, null);
  if (!site) return null;
  const d = b.domain, num = (x) => Math.max(0, Number(x) | 0);
  const old = await getJSON(env, "rep:" + d, null);
  const days = {};
  for (const [day, r] of Object.entries(b.days || {}).slice(-40)) {
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) continue;
    days[day] = {};
    for (const [src, e] of Object.entries(r || {}).slice(0, 400)) {
      if (!/^[a-z0-9.-]{2,90}$/.test(src) || !e) continue;
      days[day][src] = { n: num(e.n), k: KINDS[e.k] ? e.k : "site", p: Object.fromEntries(Object.entries(e.p || {}).filter(([p]) => p === "/" || OK_PATH.test(p)).slice(0, 8).map(([p, n]) => [p, num(n)])) };
    }
  }
  const rep = {
    t: new Date().toISOString(), pages: num(b.pages), noindex: num(b.noindex), in_xml: num(b.in_xml), html_new: cleanPaths(b.html_new, 60),
    waiting: cleanPaths(b.waiting, 200), waiting_sig: /^[0-9a-f]{12}$/.test(b.waiting_sig) ? b.waiting_sig : "", hold: (b.hold || []).map((x) => String(x).slice(0, 200)).slice(0, 5),
    open_list: cleanPaths(b.open_list), noindex_list: cleanPaths(b.noindex_list), tag: String(b.tag || "").slice(0, 30), tagless: cleanPaths(b.tagless, 200),
    landed: Object.fromEntries(Object.entries(b.landed || {}).filter(([p]) => OK_PATH.test(p)).slice(0, 60).map(([p, n]) => [p, num(n)])),
    days, log_to: /^\d{4}-\d\d-\d\d$/.test(b.log_to) ? b.log_to : "",
    visits: cleanVisits(b.visits), vweek: (old && old.vweek) || "",
    dated: (old && old.dated) || [], map: (old && old.map) || [], moved: (old && old.moved) || [], week: (old && old.week) || "",
  };
  const st = await getJSON(env, "status:" + d, blankStatus());
  let told = 0;
  const say = (urgent, msg) => { alertOf(st, urgent, msg); told++; };
  const few = (a) => a.slice(0, 5).join(", ") + (a.length > 5 ? " and " + (a.length - 5) + " more" : "");
  const added = cleanPaths(b.added), removed = Object.entries(b.removed || {}).filter(([p]) => OK_PATH.test(p));
  rep.map = [...added.map((path) => ({ t: rep.t, path, did: "added" })), ...removed.map(([path, why]) => ({ t: rep.t, path, did: "taken out, it " + String(why).slice(0, 60) })), ...rep.map].slice(0, 30);
  const dated = Object.entries(b.dated || {}).filter(([p, x]) => (p === "/" || OK_PATH.test(p)) && /^\d{4}-\d\d-\d\d$/.test(x)).slice(0, 500);
  const nowDated = new Set(dated.map(([p]) => p));
  rep.dated = [...dated.map(([path, to]) => ({ t: rep.t, path, to })), ...rep.dated.filter((x) => !nowDated.has(x.path))].slice(0, 40);
  if (added.length) { addLog(st, "sitemap", d + ": added " + few(added)); say(false, d + ": " + plural(added.length, "new page") + " added to the sitemap: " + few(added) + "."); }
  if (removed.length) { addLog(st, "sitemap", d + ": took out " + few(removed.map((r) => r[0]))); say(false, d + ": " + plural(removed.length, "page") + " taken out of the sitemap: " + few(removed.map(([p, w]) => p + " (" + String(w).slice(0, 60) + ")")) + "."); }
  for (const x of rep.hold) if (!old || !(old.hold || []).includes(x)) say(true, d + ": " + x + ".");
  if (old && old.open_list) {
    const wasOpen = new Set(old.open_list), wasHid = new Set(old.noindex_list);
    const hid = rep.noindex_list.filter((p) => wasOpen.has(p)), open = rep.open_list.filter((p) => wasHid.has(p));
    rep.moved = [...hid.map((path) => ({ t: rep.t, path, to: "hidden" })), ...open.map((path) => ({ t: rep.t, path, to: "open" })), ...rep.moved.filter((x) => !hid.includes(x.path) && !open.includes(x.path))].slice(0, 40);
    if (hid.length) say(false, d + ": " + plural(hid.length, "page") + " now set to noindex: " + few(hid) + ". The board has the link to take them out of Google.");
    if (open.length) say(false, d + ": " + plural(open.length, "page") + " no longer noindexed: " + few(open) + ". The board has the link to ask Google to index them.");
    const bare = rep.tagless.filter((p) => !(old.tagless || []).includes(p));
    if (bare.length) say(bare.length >= 10, d + ": " + plural(bare.length, "page") + " without the Google tag " + rep.tag + ": " + few(bare) + ".");
  } else if (rep.tagless.length) say(false, d + ": " + plural(rep.tagless.length, "page") + " without the Google tag " + rep.tag + ": " + few(rep.tagless) + ".");
  const tr = sources(rep, 7), monday = new Date().getUTCDay() === 1 ? rep.t.slice(0, 10) : "";
  if (monday && rep.week !== monday && tr.rows.length) {
    rep.week = monday;
    const fresh = tr.rows.filter((r) => r.fresh && r.k === "site");
    say(false, d + " last week: " + plural(tr.total, "visit") + " from other sites. Top: " + tr.rows.slice(0, 5).map((r) => siteName(r.src) + " " + r.n).join(", ") + "." + (fresh.length ? " New: " + few(fresh.map((r) => siteName(r.src))) + "." : ""));
  }
  if (monday && rep.vweek !== monday && rep.visits) {
    rep.vweek = monday;
    const fix = toFix(rep.visits), drop = fallen(rep.visits);
    if (fix.length) say(false, d + ", pages to fix: " + fix.slice(0, 5).map((e) => e.path + " (" + e.short + " of " + e.g + " Google visitors left at once" + (e.back ? ", " + e.back + " came back in from Google" : "") + ")").join("; ") + (fix.length > 5 ? "; and " + (fix.length - 5) + " more" : "") + ".");
    if (drop.length) say(false, d + ", time on page fell: " + drop.slice(0, 5).map((e) => e.path + " (" + secs(e.old[1]) + " to " + secs(e.new[1]) + ")").join("; ") + ".");
  }
  await env.BOARD.put("rep:" + d, JSON.stringify(rep));
  if (told) await env.BOARD.put("status:" + d, JSON.stringify(st));
  return { told };
}
// Visits per source for the last n full days, beside the n days before. The newest day in the log is part of a day, so it is left out.
function sources(rep, n) {
  const all = Object.keys(rep.days || {}).filter((x) => x < rep.log_to).sort();
  if (!all.length) return { rows: [], total: 0, before: 0, from: "", to: "", full: false };
  const end = Date.parse(rep.log_to) - DAY, day = (i) => new Date(end - i * DAY).toISOString().slice(0, 10);
  const by = {};
  let total = 0, before = 0;
  const from = day(n - 1), prev = day(2 * n - 1), full = all[0] <= prev;
  for (const x of all) for (const [src, e] of Object.entries(rep.days[x])) {
    const r = by[src] || (by[src] = { src, k: e.k, n: 0, was: 0, first: x, p: {} });
    if (x >= from) { r.n += e.n; total += e.n; for (const [p, c] of Object.entries(e.p)) r.p[p] = (r.p[p] || 0) + c; }
    else if (x >= prev) { r.was += e.n; before += e.n; }
  }
  const rows = Object.values(by).filter((r) => r.n).map((r) => ({ ...r, fresh: r.first >= from && all[0] < from, p: Object.entries(r.p).sort((a, b) => b[1] - a[1]) })).sort((a, b) => b.n - a.n || (a.src < b.src ? -1 : 1));
  return { rows, total, before, from: from > all[0] ? from : all[0], to: day(0), full };
}

const siteName = (s) => (s === "t.co" ? "X (Twitter)" : s);
const worthAsking = (e) => e.n >= 3 || Object.keys(e.refs || {}).length > 0;

// Anyone may read this one: it says only whether the watcher is alive and the sites answer.
async function health(env) {
  const now = Date.now();
  const why = [];
  for (const d of await getJSON(env, "sites", [])) {
    const st = await getJSON(env, "status:" + d, blankStatus());
    if (!st.lastRun || now - Date.parse(st.lastRun) > 75 * 60000) why.push("checks have stopped");
    if (((st.urls || {})["/"] || {}).f >= 2) why.push("a site is down");
  }
  const beat = await env.BOARD.get("mailbeat");
  if (!beat) why.push("the alert mailer has not checked in yet");
  else if (now - Date.parse(beat) > 3 * 3600000) why.push("the alert mailer has stopped");
  return [...new Set(why)];
}

async function cron(env) {
  const domains = await getJSON(env, "sites", []);
  let pick = null;
  let oldest = Infinity, again = null;
  for (const d of domains) {
    const st = await getJSON(env, "status:" + d, null);
    const t = st && st.lastRun ? Date.parse(st.lastRun) : 0;
    // something just failed, or waits for the helper: look again on the next tick, not in a quarter of an hour
    if (st && Date.now() - t > 4 * 60000) { const [id] = Object.entries(st.urls || {}).find(([, u]) => u.kind !== "target" && (u.f === 1 || (u.f < 5 && u.heal && u.heal.wait))) || []; if (id && !again) again = [d, id]; }
    if (t < oldest) {
      oldest = t;
      pick = d;
    }
  }
  if (again) await runSite(env, again[0], again[1]);
  else if (pick && Date.now() - oldest > 13 * 60000) await runSite(env, pick);
  await pushOut(env, domains);
}

// Straight from Cloudflare to a phone or chat, so an alarm still gets out when the site's own server (and its mailer) is dead.
// ALERT_WEBHOOK is an https address: Slack, Discord, or anything that takes a plain text POST. Free ntfy.sh refuses most messages from Cloudflare.
async function pushOut(env, domains) {
  if (!env.ALERT_WEBHOOK) return;
  const sent = await getJSON(env, "pushed", {}), was = JSON.stringify(sent), msgs = [];
  for (const d of domains) {
    const all = (await getJSON(env, "status:" + d, blankStatus())).alerts || [], top = all.length ? all[all.length - 1].n : 0;
    const from = top < (sent[d] || 0) ? 0 : sent[d] || 0;
    const fresh = all.filter((a) => a.urgent && a.n > from);
    if (fresh.length) msgs.push([d, top, fresh.slice(0, 5).map((a) => a.msg).join("\n") + (fresh.length > 5 ? "\nand " + (fresh.length - 5) + " more on the board" : "")]);
    else sent[d] = top;
  }
  const beat = await env.BOARD.get("mailbeat"), quiet = !!beat && Date.now() - Date.parse(beat) > 3 * HOUR;
  if (quiet && !sent["/mail"]) msgs.push(["/mail", 1, "The email part on your server has gone quiet for over 3 hours, so alerts only come here for now."]);
  if (!quiet) delete sent["/mail"];
  for (const [k, n, text] of msgs) if ((await push(env.ALERT_WEBHOOK, text.slice(0, 1800))).ok) sent[k] = n;
  if (JSON.stringify(sent) !== was) await env.BOARD.put("pushed", JSON.stringify(sent));
}
async function push(to, text) {
  const h = new URL(to).hostname, json = /(^|\.)slack\.com$/.test(h) ? { text } : /(^|\.)discord(app)?\.com$/.test(h) ? { content: text, allowed_mentions: { parse: [] } } : null;
  try {
    const r = await fetch(to, { method: "POST", headers: json ? { "Content-Type": "application/json" } : { "Content-Type": "text/plain; charset=utf-8", Title: "Self-Healing Site" }, body: json ? JSON.stringify(json) : text });
    const said = r.ok ? "" : (await r.text().catch(() => "")).slice(0, 200);
    if (r.ok && r.body) await r.body.cancel();
    if (!r.ok) console.log("alert refused by " + h + ": " + r.status + " " + said);
    return { ok: r.ok, why: r.ok ? "" : r.status + " " + said };
  } catch (e) { console.log("alert not sent to " + h + ": " + e); return { ok: false, why: String(e).slice(0, 200) }; }
}

function linkFacts(links, st) {
  if (!links) return null;
  const rows = links.links.filter((l) => !l.off).map((l) => ({ ...l, r: (st.back || {})[l.url] || { k: "new" } }));
  const lost = rows.filter((l) => l.r.told), blocked = rows.filter((l) => l.r.k === "blocked"), fresh = rows.filter((l) => l.r.k === "new");
  const checking = rows.filter((l) => l.r.f && !l.r.told);
  return { rows, lost, blocked, fresh, checking, fine: rows.filter((l) => l.r.k === "ok"), off: links.links.filter((l) => l.off) };
}

function summarize(site, st) {
  const now = Date.now();
  const down = [];
  for (const [id, u] of Object.entries(st.urls)) if (u.f >= 2) down.push({ id, ...u });
  const checked = Object.keys(st.urls).length;
  const total = checkList(site).length;
  const hidden = Object.entries(st.urls).filter(([, u]) => u.hf >= 2).map(([id, u]) => ({ id, why: u.hide }));
  const held = Object.entries(st.held || {}).map(([id, h]) => ({ id, ...h })).sort((a, b) => b.urgent - a.urgent || (a.t < b.t ? 1 : -1));
  const days = st.expiry.date ? Math.floor((Date.parse(st.expiry.date) - now) / DAY) : null;
  return { down, checked, total, days, hidden, held };
}

async function loadAll(env) {
  const domains = await getJSON(env, "sites", []);
  const out = [];
  for (const d of domains) {
    const site = await getJSON(env, "site:" + d, null);
    if (!site) continue;
    const st = await getJSON(env, "status:" + d, blankStatus());
    const nf = await getJSON(env, "nf:" + d, {});
    const dead = Object.entries(nf).filter(([, e]) => e.state === "new" && worthAsking(e)).map(([path, e]) => ({ path, ...e })).sort((a, b) => b.n - a.n);
    const rep = await getJSON(env, "rep:" + d, null);
    out.push({ site, st, nf, dead, rep, links: await getJSON(env, "links:" + d, null), sum: summarize(site, st) });
  }
  return out;
}

const CSS = `
*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#15181c;background:#f3f4f6}
a{color:#0b57d0;text-decoration:none}a:hover{text-decoration:underline}
header{display:flex;gap:12px;align-items:center;justify-content:space-between;padding:14px 22px;background:#fff;border-bottom:1px solid #d9dce1}
header h1{font-size:20px;margin:0}header a.back{font-size:15px}
button{padding:8px 14px;border:1px solid #c5c9d0;border-radius:8px;background:#fff;font:inherit;font-size:14px;cursor:pointer}
button.main{background:#0b57d0;border-color:#0b57d0;color:#fff;font-weight:600}
main{max-width:980px;margin:0 auto;padding:22px 22px 70px}
.intro{margin:0 0 18px;color:#3c4043;max-width:720px}
.big{padding:18px 22px;border-radius:12px;border:2px solid;margin:0 0 22px}
.big h2{font-size:22px;margin:0 0 4px}.big p{margin:0}
.big.ok{border-color:#1e8e3e;background:#eaf6ee}.big.ok h2{color:#0b6b2b}
.big.red{border-color:#d93025;background:#fdecea}.big.red h2{color:#a50e0e}
.big.amber{border-color:#e37400;background:#fef3e0}.big.amber h2{color:#7a4b00}
.big ul{margin:6px 0 0;padding-left:20px}
.card{background:#fff;border:1px solid #d9dce1;border-radius:12px;padding:18px;margin:0 0 18px;display:grid;grid-template-columns:220px 1fr;gap:20px}
.card>div{min-width:0}.card.bare{grid-template-columns:1fr}
.shot{width:220px;aspect-ratio:1200/630;border-radius:8px;border:1px solid #d9dce1;background:#e5e7eb center/cover no-repeat}
.card h2{font-size:20px;margin:0 0 2px}.what{margin:0 0 12px;color:#5f6368;font-size:15px}
.lines{list-style:none;margin:0 0 14px;padding:0;display:grid;gap:7px}
.lines li{display:flex;gap:10px;align-items:baseline}
.dot{flex:none;display:inline-block;width:11px;height:11px;border-radius:50%;background:#1e8e3e;position:relative;top:1px}.dot.red{background:#d93025}.dot.amber{background:#e37400}.dot.grey{background:#c5c9d0}
.lines b{font-weight:600}
.muted{color:#6a7280;font-size:14px}.bad{color:#a50e0e}
section{background:#fff;border:1px solid #d9dce1;border-radius:12px;padding:18px 20px;margin:0 0 18px}
section{overflow-x:auto}section h2{font-size:18px;margin:0 0 4px}section>p.muted{margin:0 0 12px}
table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;font-weight:600;color:#5f6368;font-size:13px;padding:6px 10px 6px 0;border-bottom:1px solid #e3e5e8}
td{padding:7px 10px 7px 0;border-bottom:1px solid #eef0f2;vertical-align:top;overflow-wrap:anywhere}td.n{white-space:nowrap}
ul.pages{margin:0;padding:0;list-style:none;columns:2;column-gap:28px;font-size:14px}ul.pages li{padding:3px 0;break-inside:avoid;display:flex;gap:8px;align-items:baseline}
.feed{list-style:none;margin:0;padding:0}.feed li{padding:8px 0;border-bottom:1px solid #eef0f2;display:flex;gap:14px}.feed li:last-child{border:0}.feed .when{flex:none;width:150px;color:#6a7280;font-size:14px}
.tag{font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;background:#e8eaed;color:#3c4043;white-space:nowrap}
.tag.green{background:#d6f1de;color:#0b6b2b}.tag.red{background:#fbd5d1;color:#a50e0e}.tag.amber{background:#fde7c7;color:#7a4b00}
.row{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.ask{border:1px solid #d9dce1;border-left:5px solid #e37400;border-radius:10px;padding:14px 16px;margin:12px 0 0}.ask.red{border-left-color:#d93025}
.ask h3{font-size:16px;margin:0 0 4px;overflow-wrap:anywhere}.ask ul{margin:4px 0 8px;padding-left:20px;overflow-wrap:anywhere}
.diff{font:13px/1.5 ui-monospace,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:0 0 10px;padding:8px 10px;border-radius:8px;background:#f3f4f6}.diff b{font-family:system-ui,sans-serif}
.ask form,.act form{margin:0}.ask input[type=text]{padding:8px 10px;border:1px solid #c5c9d0;border-radius:8px;font:inherit;font-size:14px;width:340px;max-width:100%}@media(min-width:761px){.ask form.row{flex-wrap:nowrap}}
.say{padding:12px 16px;border-radius:10px;margin:0 0 18px;background:#eaf6ee;color:#0b6b2b;font-weight:600}.say.bad{background:#fdecea;color:#a50e0e}
@media(max-width:640px){.tr,.tr tbody{display:block}.tr tr{display:flex;flex-wrap:wrap;align-items:baseline;column-gap:12px;border-bottom:1px solid #e6e8eb;padding:8px 0}.tr td,.tr th{border:0;padding:2px 0}.tr td:first-child,.tr th:first-child{flex:1 1 110px;font-weight:600}.tr td:last-child{flex:0 0 100%;overflow-wrap:anywhere}.tr th:last-child{display:none}.tr :is(td,th):nth-child(3){width:44px;text-align:right}.tr :is(td,th):nth-child(4):not(:last-child){width:52px;text-align:right}.tr :is(td,th):nth-child(2){display:none}}
.login{max-width:340px;margin:14vh auto;background:#fff;border:1px solid #d9dce1;border-radius:12px;padding:26px}
.login h1{font-size:20px;margin:0 0 6px}.login p{margin:0 0 14px;color:#5f6368;font-size:14px}.login input{width:100%;padding:10px;border:1px solid #c5c9d0;border-radius:8px;font:inherit;margin:0 0 10px}.login button{width:100%;background:#0b57d0;color:#fff;border-color:#0b57d0;font-weight:600}
@media(max-width:760px){.card{grid-template-columns:1fr}.shot{width:100%}ul.pages{columns:1}.feed li{flex-direction:column;gap:2px}.feed .when{width:auto}}
`;

const page = (title, body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}<script>
document.querySelectorAll('time').forEach(t=>{const d=new Date(t.dateTime);if(isNaN(d))return;const m=Math.round((Date.now()-d)/60000);const full=d.toLocaleString([], {month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'});t.title=full;t.textContent=t.dataset.abs?full:m<1?'just now':m<60?m+' min ago':m<1440?Math.round(m/60)+' hr ago':full});
</script></body></html>`;

const html = (body, status = 200, extra = {}) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", ...extra } });

function loginPage(msg) {
  return page("Your sites", `<form class="login" method="post" action="/login"><h1>Your sites</h1><p>Private status board. Type the board password.</p>${msg ? `<p class="bad">${esc(msg)}</p>` : ""}<input type="password" name="password" placeholder="Password" autofocus autocomplete="current-password" aria-label="Password"><button>Sign in</button></form>`);
}

const tm = (iso, abs) => (iso ? `<time datetime="${esc(iso)}"${abs ? ' data-abs="1"' : ""}>${esc(iso.slice(0, 16).replace("T", " "))} UTC</time>` : "not yet");
const plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
const niceDate = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

// Plain-English facts about one site, used by the home card and the site page.
function facts(site, st, sum, dead = [], rep = null, links = null) {
  const pagesDown = sum.down.filter((d) => d.kind !== "target");
  const linksGone = pagesDown.filter((d) => (d.why || "").startsWith("link missing"));
  const brokenPages = pagesDown.filter((d) => !(d.why || "").startsWith("link missing"));
  const targetsDown = sum.down.filter((d) => d.kind === "target");
  const pageIds = new Set(site.pages.map((p) => p.path));

  const pagesChecked = Object.keys(st.urls).filter((k) => pageIds.has(k)).length;
  const nPages = site.pages.length;
  const prod = site.products.join(" and ") || "the sites you chose";
  const out = [];
  // Pages
  if (brokenPages.length) out.push({ c: "red", t: `<b>${plural(brokenPages.length, "page")} broken</b> out of ${nPages}.${site.heal === "auto" ? ` The board is putting ${brokenPages.length === 1 ? "it" : "them"} back by itself.` : ""}` });
  else if (pagesChecked < nPages) out.push({ c: "green", t: `<b>No broken pages.</b> ${pagesChecked} of ${nPages} checked so far, the rest over the next hours.` });
  else out.push({ c: "green", t: `<b>All ${nPages} pages work.</b>` });
  // Indexing and changes
  if (sum.hidden.length) out.push({ c: "red", t: `<b>${plural(sum.hidden.length, "page")} hidden from Google</b> by the server's settings.` });
  else out.push({ c: "green", t: `<b>No page is hidden from Google.</b>` });
  const hot = sum.held.filter((h) => h.urgent).length;
  if (sum.held.length) out.push({ c: hot ? "red" : "amber", t: `<b>${plural(sum.held.length, "change")} waiting for your OK</b>${hot ? `, ${hot} of them risky` : ""}.` });
  else out.push({ c: "green", t: `<b>Every page matches its approved copy.</b>` });
  if (dead.length) out.push({ c: "amber", t: `<b>${plural(dead.length, "dead address", "dead addresses")}</b> that visitors tried to open.` });
  if (rep) {
    if (rep.hold.length) out.push({ c: "red", t: `<b>Sitemap needs a look.</b> ${esc(rep.hold[0])}.` });
    else out.push({ c: "green", t: `<b>Sitemaps are current</b>, ${rep.in_xml} pages listed for Google.` });
    if (rep.tagless.length) out.push({ c: "red", t: `<b>${plural(rep.tagless.length, "page")} without the Google tag.</b>` });
    else if (rep.tag) out.push({ c: "green", t: `<b>The Google tag is on every page.</b>` });
    const tr = sources(rep, 7);
    const v = rep.visits, fix = toFix(v);
    if (fix.length) out.push({ c: "amber", t: `<b>${plural(fix.length, "page")} to fix:</b> Google visitors leave fast. <a href="/visits/${esc(site.domain)}">See which</a>` });
    else if (v && v.total) out.push({ c: "green", t: `<b>${plural(v.total, "page view")} timed</b> since ${esc(niceDate(v.since))}. <a href="/visits/${esc(site.domain)}">See time on page</a>` });
    if (tr.rows.length) out.push({ c: "green", t: `<b>${plural(tr.total, "visit")} from other sites</b> in the last 7 days. <a href="/traffic/${esc(site.domain)}">See who sent them</a>` });
  }
  // Outgoing links the owner asked to have watched
  const nLinks = site.sends.length;
  if (linksGone.length) out.push({ c: "red", t: `<b>Links to ${esc(prod)} missing</b> on ${plural(linksGone.length, "page")}.` });
  else if (targetsDown.length) out.push({ c: "red", t: `<b>${plural(targetsDown.length, "page")} on ${esc(prod)}</b> that this site links to ${targetsDown.length === 1 ? "doesn't" : "don't"} open.` });
  else if (nLinks) out.push({ c: "green", t: `<b>${nLinks === 1 ? `The link to ${esc(prod)} is` : `All ${nLinks} links to ${esc(prod)} are`} in place.</b>` });
  const lf = linkFacts(links, st);
  if (lf) out.push(lf.lost.length ? { c: "red", t: `<b>${plural(lf.lost.length, "link")} to you lost or changed</b> on other sites, out of ${lf.rows.length}.` } : { c: "green", t: `<b>${lf.fine.length} of ${lf.rows.length} links to you are in place</b> on other sites.${lf.blocked.length ? ` ${lf.blocked.length} can't be read.` : ""}` });
  // Domain
  if (sum.days === null) out.push({ c: "grey", t: `Domain renewal date not read yet.` });
  else out.push({ c: sum.days <= 14 ? "red" : sum.days <= 60 ? "amber" : "green", t: `<b>Domain paid until ${esc(niceDate(st.expiry.date))}</b> (${sum.days} days left${site.registrar ? ", at " + esc(site.registrar) : ""}).` });
  // Self-fix
  out.push(site.heal === "auto" ? { c: "green", t: `<b>Self-fix is on.</b> If a page breaks, the board puts the saved copy back.` } : { c: "grey", t: `Self-fix is off for this site. Problems show here but get fixed by hand.` });
  return out;
}

const lines = (list) => `<ul class="lines">${list.map((l) => `<li><span class="dot ${l.c}"></span><span>${l.t}</span></li>`).join("")}</ul>`;

const KIND = { down: "Broke", up: "Working again", fix: "Fixed by itself", "not fixed": "Fix didn't work", expiry: "Domain reminder", changed: "Changed", cleared: "Cleared", hidden: "Hidden from Google", approved: "Approved", "put back": "Put back", "link lost": "Link to you lost", "link back": "Link to you is back", redirect: "Redirect added", sitemap: "Sitemap", undone: "Undone" };
function plainLog(l, domain) {
  let m = String(l.msg || "");
  if (domain && m.startsWith(domain)) m = m.slice(domain.length);
  m = m.replace(/^\s*/, "")
    .replace(/answers (\d+), expected 200/, "page gave error $1")
    .replace(/link missing: .*/, "a link you watch is gone from the page")
    .replace(/from the saved copy/, "from the saved copy");
  return `<b>${esc(KIND[l.kind] || l.kind)}:</b> ${esc(m)}`;
}

function siteCard({ site, st, sum, dead, rep, links }) {
  return `<div class="card${site.preview ? "" : " bare"}">
${site.preview ? `<a href="/site/${esc(site.domain)}" class="shot" role="img" aria-label="Preview of ${esc(site.domain)}" style="background-image:url('${esc(site.preview)}')"></a>` : ""}
<div>
<h2><a href="/site/${esc(site.domain)}">${esc(site.domain)}</a></h2>
<p class="what">${esc(site.summary)}</p>
${lines(facts(site, st, sum, dead, rep, links))}
<div class="row"><a href="/site/${esc(site.domain)}"><button class="main">See details</button></a><span class="muted">Last checked ${tm(st.lastRun)}</span></div>
</div></div>`;
}

function bigBox(all) {
  const issues = [];
  let worst = "ok";
  for (const { site, st, sum, links } of all) {
    const lf = linkFacts(links, st);
    if (lf && lf.lost.length) { issues.push(`<a href="/site/${esc(site.domain)}#links-to-you">${esc(site.domain)}</a>: ${plural(lf.lost.length, "link")} to you lost or changed on other sites.`); if (worst === "ok") worst = "amber"; }
    const pagesDown = sum.down.filter((d) => d.kind !== "target");
    if (pagesDown.length) { issues.push(`${esc(site.domain)}: ${plural(pagesDown.length, "page")} with a problem${site.heal === "auto" ? " (self-fix is working on it)" : ""}.`); worst = "red"; }
    const tDown = sum.down.length - pagesDown.length;
    if (tDown) { issues.push(`${esc(site.domain)}: ${plural(tDown, "linked page")} that this site points to won't open.`); worst = "red"; }
    if (sum.hidden.length) { issues.push(`${esc(site.domain)}: ${plural(sum.hidden.length, "page")} hidden from Google.`); worst = "red"; }
    if (sum.held.length) { const hot = sum.held.some((h) => h.urgent); issues.push(`<a href="/site/${esc(site.domain)}">${esc(site.domain)}</a>: ${plural(sum.held.length, "change")} waiting for your OK.`); if (hot) worst = "red"; else if (worst === "ok") worst = "amber"; }
    if (sum.days !== null && sum.days <= 60) { issues.push(`${esc(site.domain)}: domain runs out in ${plural(sum.days, "day")}. Renew it at ${esc(site.registrar || "the registrar")}.`); if (sum.days <= 14) worst = "red"; else if (worst === "ok") worst = "amber"; }
  }
  if (!issues.length) return `<div class="big ok"><h2>Everything is working</h2><p>Nothing for you to do. If something breaks, this box turns red and says what.</p></div>`;
  return `<div class="big ${worst}"><h2>${worst === "red" ? "Something needs a look" : "Heads up"}</h2><ul>${issues.map((i) => `<li>${i}</li>`).join("")}</ul></div>`;
}

function board(all) {
  const feed = all.flatMap(({ site, st }) => st.log.map((l) => ({ ...l, domain: site.domain }))).sort((a, b) => (a.t < b.t ? 1 : -1)).slice(0, 8);
  return page(
    "Your sites",
    `<header><h1>Your sites</h1><form method="post" action="/logout"><button>Sign out</button></form></header>
<main>
<p class="intro">This board watches your sites day and night. It opens their pages, checks that the links you care about are still there, and puts back any page that breaks. If a page changes in a way it shouldn't, or gets hidden from Google, it emails you and waits for your OK. It also warns before a domain runs out, and when another site drops its link to you.</p>
${bigBox(all)}
${all.map(siteCard).join("")}
<section><h2>What happened lately</h2><p class="muted">Only changes show here. Quiet means nothing broke.</p>
${feed.length ? `<ul class="feed">${feed.map((l) => `<li><span class="when">${tm(l.t)}</span><span>${esc(l.domain)}: ${plainLog(l, l.domain)}</span></li>`).join("")}</ul>` : `<p>Nothing has broken since the board started.</p>`}
</section>
</main>`
  );
}

const btn = (domain, act, label, more = {}, main) => `<form method="post" action="/act"><input type="hidden" name="domain" value="${esc(domain)}"><input type="hidden" name="do" value="${act}">${Object.entries(more).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join("")}<button${main ? ' class="main"' : ""}>${label}</button></form>`;

function askSection(site, st, sum) {
  const canWrite = site.heal === "auto";
  const cards = sum.held.map((h) => {
    const name = h.id === ".htaccess" ? "Server rules (.htaccess)" : h.id;
    const open = h.id === ".htaccess" ? esc(name) : `<a href="https://${esc(site.domain + h.id)}" rel="noreferrer">${esc(name)}</a>`;
    const d = h.diff && (h.diff.was || h.diff.now) ? `<div class="diff"><b>Before:</b> ${esc(h.diff.was || "(nothing)")}\n<b>Now:</b> ${esc(h.diff.now || "(nothing)")}</div>` : "";
    return `<div class="ask${h.urgent ? " red" : ""}"><h3>${open}</h3><ul>${h.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>${d}
<div class="row">${busy(h) ? `<b>Going back to the old copy, done within 5 minutes.</b>` : btn(site.domain, "approve", "I made this change, keep it", { path: h.id }, !h.urgent)}${canWrite && !busy(h) ? btn(site.domain, "putback", "Put the old one back", { path: h.id }, h.urgent) : ""}<span class="muted">Seen ${tm(h.t)}</span></div></div>`;
  }).join("");
  const calm = sum.held.filter((h) => !h.urgent).length;
  return `<section><h2>Changes waiting for your OK</h2><p class="muted">The board only puts back copies you approved. Pages that update themselves are saved on their own, unless something risky changes on them.</p>
${cards || `<p>None. Every page matches its approved copy.</p>`}${calm > 1 ? `<div style="margin-top:14px">${btn(site.domain, "approveall", `Keep all ${calm} ordinary changes`)}</div>` : ""}</section>`;
}
function deadSection(site, dead) {
  const rows = dead.slice(0, 25).map((e) => {
    const refs = Object.keys(e.refs || {});
    return `<div class="ask"><h3>${esc(e.path)}</h3><p class="muted" style="margin:0 0 8px">${plural(e.n, "visit")}, last ${esc(e.last)}${refs.length ? `. Linked from ${esc(refs.slice(0, 3).join(", "))}` : ""}. ${e.best ? `Best match is ${e.best.score}% sure.` : "No page here is a close match, so leaving it as a 404 is right."}</p>
<div class="row">${site.heal === "auto" ? `<form method="post" action="/act" class="row"><input type="hidden" name="domain" value="${esc(site.domain)}"><input type="hidden" name="do" value="redirect"><input type="hidden" name="path" value="${esc(e.path)}"><input type="text" name="to" list="paths" value="${esc(e.best ? e.best.to : "")}" placeholder="/page-to-send-them-to" aria-label="Send ${esc(e.path)} to" required><button${e.best ? ' class="main"' : ""}>Redirect it</button></form>` : ""}${btn(site.domain, "ignore", "Leave it as a 404", { path: e.path })}</div></div>`;
  }).join("");
  return `<section><h2>Dead addresses visitors tried</h2><p class="muted">Real visitors only, bots and hacking probes are left out. An address shows here after 3 visits, or once another page links to it. Nothing is redirected until you press the button.</p>${rows || `<p>None yet.</p>`}<datalist id="paths">${dead.length ? site.pages.map((p) => `<option value="${esc(p.path)}">`).join("") : ""}</datalist></section>`;
}
const ago = (n, was, full) => (!full ? "" : n === was ? "same" : (n > was ? "+" : "-") + Math.abs(n - was));
function sourceRows(site, tr, max, pagesShown) {
  return `<table class="tr"><tr><th>Site</th><th>Kind</th><th>Visits</th>${tr.full ? "<th>Change</th>" : ""}<th>Lands on</th></tr>${tr.rows.slice(0, max).map((r) => `<tr><td>${esc(siteName(r.src))}${r.fresh ? ` <span class="tag green">new</span>` : ""}</td><td class="n">${KINDS[r.k]}</td><td class="n">${r.n}</td>${tr.full ? `<td class="n">${ago(r.n, r.was, true)}</td>` : ""}<td>${r.p.slice(0, pagesShown).map(([p, c]) => `<a href="https://${esc(site.domain + p)}" rel="noreferrer">${esc(p)}</a>${pagesShown > 1 ? " (" + c + ")" : ""}`).join("<br>")}</td></tr>`).join("")}</table>`;
}
const trafficNote = (tr) => `${esc(niceDate(tr.from))} to ${esc(niceDate(tr.to))}, from the server's own visit log. Bots and fake visits are left out, and one person counts once per site per day.`;
function trafficSection(site, rep) {
  if (!rep) return "";
  const tr = sources(rep, 7);
  return `<section><h2>Sites sending visitors</h2>${tr.rows.length ? `<p class="muted">${trafficNote(tr)}</p>${sourceRows(site, tr, 8, 1)}<p style="margin:14px 0 0"><a href="/traffic/${esc(site.domain)}">See all ${plural(tr.rows.length, "site")}</a></p>` : `<p>No visits from other sites in the log yet.</p>`}</section>`;
}
function trafficPage({ site, rep }, n) {
  const tr = rep ? sources(rep, n) : { rows: [] };
  const sum = (k) => tr.rows.filter((r) => r.k === k).reduce((a, r) => a + r.n, 0);
  return page("Visitors to " + site.domain, `<header><a class="back" href="/site/${esc(site.domain)}">&larr; ${esc(site.domain)}</a><form method="post" action="/logout"><button>Sign out</button></form></header>
<main><section><h2>Sites sending visitors to ${esc(site.domain)}</h2>${tr.rows.length ? `<p class="muted">${trafficNote(tr)}</p>
<p>${[7, 14, 28].map((x) => (x === n ? `<b>Last ${x} days</b>` : `<a href="/traffic/${esc(site.domain)}?days=${x}">Last ${x} days</a>`)).join(" &nbsp; ")}</p>
<p><b>${plural(tr.total, "visit")}</b>${tr.full ? `, against ${tr.before} in the ${n} days before` : ""}. ${Object.keys(KINDS).filter(sum).map((k) => `${KINDS[k]}s: ${sum(k)}`).join(", ")}.</p>
${sourceRows(site, tr, 300, 4)}` : `<p>No visits from other sites in the log yet.</p>`}</section></main>`);
}
const vPath = (site, p) => `<a href="https://${esc(site.domain + p)}" rel="noreferrer">${esc(p)}</a>`;
function fixTable(site, fix) {
  return `<table><tr><th>Page</th><th>From Google</th><th>Left at once</th><th>Came back in from Google</th><th>Typical time</th><th>Read down to</th></tr>${fix.map((e) => `<tr><td>${vPath(site, e.path)}</td><td class="n">${e.g}</td><td class="n">${e.short} (${share(e.short, e.g)})</td><td class="n">${e.back} (${share(e.back, e.g)})</td><td class="n">${secs(e.gt)}</td><td class="n">${e.gs}%</td></tr>`).join("")}</table>`;
}
function visitsSection(site, rep, full) {
  const v = rep && rep.visits;
  if (!v) return "";
  const head = `<h2>How people use the pages</h2><p class="muted">Time counts only while the page is on screen. "Left at once" = under 10 seconds with no scroll and no click. "Good visit" = a minute or more, or a second page. Google does not share who went back and picked another result, so this is your side of it.</p>`;
  if (!v.total) return `<section>${head}<p>No visits timed yet.</p></section>`;
  const fix = toFix(v), drop = fallen(v), rows = Object.entries(v.pages), enough = rows.filter(([, e]) => e.g >= V_MIN).length;
  const stale = v.last && Date.now() - Date.parse(v.last) > 4 * DAY ? `<p class="bad">No visit has been timed since ${esc(niceDate(v.last))}. The script on the site may have stopped.</p>` : "";
  const kinds = `<table><tr><th>Came from</th><th>Page views</th><th>Typical time</th></tr>${Object.entries(v.kinds).sort((a, b) => b[1].n - a[1].n).map(([k, e]) => `<tr><td>${V_KINDS[k]}</td><td class="n">${e.n}</td><td class="n">${secs(e.t)}</td></tr>`).join("")}</table>`;
  const todo = `<h3>Pages to fix</h3>${fix.length ? fixTable(site, full ? fix : fix.slice(0, 10)) : `<p>${enough ? `None. ${plural(enough, "page")} had enough Google visits to judge.` : `Not enough visits yet. A page needs ${V_MIN} visits from Google in ${v.days} days before it is judged.`}</p>`}`;
  const down = drop.length ? `<h3>Time on page fell</h3><table><tr><th>Page</th><th>Two weeks before</th><th>Last two weeks</th></tr>${drop.map((e) => `<tr><td>${vPath(site, e.path)}</td><td class="n">${secs(e.old[1])}</td><td class="n">${secs(e.new[1])}</td></tr>`).join("")}</table>` : "";
  const every = full ? `<h3>Every page</h3><table><tr><th>Page</th><th>Views</th><th>Typical time</th><th>From Google</th><th>Time, Google</th><th>Left at once</th><th>Good visits</th><th>Read down to</th><th>Clicked next</th></tr>${rows.map(([p, e]) => `<tr><td>${vPath(site, p)}</td><td class="n">${e.n}</td><td class="n">${secs(e.t)}</td><td class="n">${e.g}</td>${e.g >= V_MIN ? `<td class="n">${secs(e.gt)}</td><td class="n">${share(e.short, e.g)}</td><td class="n">${share(e.long, e.g)}</td><td class="n">${e.gs}%</td>` : `<td colspan="4" class="muted">${e.g ? "not enough visits yet" : ""}</td>`}<td>${Object.entries(e.next).map(([x, n]) => `${esc(x)} (${n})`).join("<br>")}</td></tr>`).join("")}</table>` : `<p style="margin:14px 0 0"><a href="/visits/${esc(site.domain)}">See every page</a></p>`;
  return `<section>${head}${stale}<p><b>${plural(v.total, "page view")}</b> timed since ${esc(niceDate(v.since > new Date(Date.now() - v.days * DAY).toISOString().slice(0, 10) ? v.since : new Date(Date.now() - v.days * DAY).toISOString().slice(0, 10)))}.</p>${todo}${down}<h3>Where they came from</h3>${kinds}${every}</section>`;
}
function visitsPage({ site, rep }) {
  return page("Time on page, " + site.domain, `<header><a class="back" href="/site/${esc(site.domain)}">&larr; ${esc(site.domain)}</a><form method="post" action="/logout"><button>Sign out</button></form></header>
<main>${visitsSection(site, rep, true) || `<section><h2>How people use the pages</h2><p>No visits timed yet.</p></section>`}</main>`);
}
function googleSection(site, rep) {
  if (!rep) return "";
  const gsc = site.gsc ? encodeURIComponent(site.gsc) : "", U = "https://" + site.domain;
  const inspect = (p) => `https://search.google.com/search-console/inspect?resource_id=${gsc}&id=${encodeURIComponent(U + p)}`;
  const still = Object.entries(rep.landed).sort((a, b) => b[1] - a[1]);
  const hid = rep.moved.filter((x) => x.to === "hidden"), open = rep.moved.filter((x) => x.to === "open");
  const pick = [...new Set([...hid.map((x) => x.path), ...still.map((x) => x[0])])];
  return `<section><h2>Sitemaps</h2><p class="muted">Checked every hour. New pages go in, dead and noindexed pages come out, and a page's date moves when its content does. More than 10 new pages at once wait for your OK, because that is what a hacked site looks like.</p>
${rep.hold.map((x) => `<div class="ask red"><h3>${esc(x)}</h3>${rep.waiting.length ? `<ul>${rep.waiting.slice(0, 15).map((p) => `<li><a href="${esc(U + p)}" rel="noreferrer">${esc(p)}</a></li>`).join("")}${rep.waiting.length > 15 ? `<li>and ${rep.waiting.length - 15} more</li>` : ""}</ul>${btn(site.domain, "mapok", "These are mine, add them", { sig: rep.waiting_sig })}` : ""}</div>`).join("")}
${rep.map.length ? `<ul class="feed">${rep.map.slice(0, 10).map((x) => `<li><span class="when">${tm(x.t)}</span><span><a href="${esc(U + x.path)}" rel="noreferrer">${esc(x.path)}</a> ${esc(x.did)}</span></li>`).join("")}</ul>` : `<p>No changes needed yet. ${rep.in_xml} pages are listed.</p>`}
${(rep.dated || []).length ? `<h3>Dates updated</h3><ul class="feed">${rep.dated.slice(0, 10).map((x) => `<li><span class="when">${tm(x.t)}</span><span><a href="${esc(U + x.path)}" rel="noreferrer">${esc(x.path)}</a> now says ${esc(x.to)}</span></li>`).join("")}</ul>` : ""}</section>

<section><h2>Noindexed pages and Google</h2><p class="muted">${plural(rep.noindex, "page")} on this site ${rep.noindex === 1 ? "is" : "are"} set to noindex. Google drops ${rep.noindex === 1 ? "it" : "each one"} the next time it reads the page. The Removals tool in Search Console hides a page within about a day, for six months.</p>
${pick.length ? `<table><tr><th>Page</th><th>Why it's here</th></tr>${pick.slice(0, 40).map((p) => `<tr><td><a href="${esc(U + p)}" rel="noreferrer">${esc(p)}</a></td><td>${rep.landed[p] ? `Google still sent ${plural(rep.landed[p], "visit")} in 5 weeks` : "Set to noindex " + tm((hid.find((x) => x.path === p) || {}).t)}</td></tr>`).join("")}</table>
<p><b>To take them out faster:</b> copy an address below, then press New request in the Removals tool. Skip any page whose Google visits you want to keep.</p><textarea readonly rows="${Math.min(8, pick.length)}" aria-label="Addresses to remove" style="width:100%;font:13px/1.5 Consolas,monospace;padding:10px;border:1px solid #c5c9d0;border-radius:8px">${esc(pick.slice(0, 40).map((p) => U + p).join("\n"))}</textarea>${gsc ? `<p><a href="https://search.google.com/search-console/removals?resource_id=${gsc}" rel="noreferrer" target="_blank">Open the Removals tool</a></p>` : ""}` : `<p>None of them got a visit from Google in the last 5 weeks, so there is nothing to remove.</p>`}
${open.length ? `<h3>No longer noindexed</h3><p class="muted">Already back in the sitemap. Open each one in Search Console and press Request indexing.</p><ul>${open.slice(0, 20).map((x) => `<li><a href="${esc(gsc ? inspect(x.path) : U + x.path)}" rel="noreferrer" target="_blank">${esc(x.path)}</a></li>`).join("")}</ul>` : ""}</section>

${rep.tag ? `<section><h2>Pages without the Google tag</h2>${rep.tagless.length ? `<p class="muted">These pages don't load ${esc(rep.tag)}, so their visits are missing from Analytics.</p><ul class="pages">${rep.tagless.map((p) => `<li><span class="dot red"></span><a href="${esc(U + p)}" rel="noreferrer">${esc(p)}</a></li>`).join("")}</ul>` : `<p>None. All ${rep.pages} pages load ${esc(rep.tag)}.</p>`}</section>` : ""}`;
}
const GROUPS = { paid: "Paid links", press: "Press, blogs and lists", own: "Your other sites", profile: "Profiles", redirect: "Old domains that redirect to you" };
function linksSection(site, st, links) {
  const lf = linkFacts(links, st);
  if (!lf) return "";
  const a = (u) => `<a href="${esc(u)}" rel="noreferrer">${esc(u.replace(/^https?:\/\/(www\.)?/, "").slice(0, 90))}</a>`;
  const to = (l) => esc(plain(l.want.to).replace(site.domain, "") || "/");
  const state = (l) => l.r.told ? `<span class="tag red">${esc(l.r.why)}</span>` : l.r.k === "ok" ? `<span class="tag green">in place</span>` : l.r.k === "blocked" ? `<span class="tag">can't be read</span>` : l.r.k === "new" ? `<span class="tag">not checked yet</span>` : `<span class="tag amber">checking again: ${esc(l.r.why)}</span>`;
  const ask = lf.lost.map((l) => `<div class="ask red"><h3>${a(l.url)}</h3><p>${esc(GROUPS[l.group] || "")}${l.note ? ", " + esc(l.note) : ""}. ${esc(l.r.why[0].toUpperCase() + l.r.why.slice(1))}. First seen ${tm(l.r.since)}${l.r.ok ? `, last fine ${tm(l.r.ok)}` : ""}.</p><p class="muted">It was "${esc(l.want.text)}" to ${esc(l.want.to)}${l.want.nf ? " (nofollow)" : ""}.</p><div class="row">${l.r.seen ? btn(site.domain, "linkok", "That's fine, keep it like this", { path: l.url }) : ""}${btn(site.domain, "linkoff", "Stop watching this link", { path: l.url })}</div></div>`).join("");
  const tables = Object.entries(GROUPS).map(([g, name]) => {
    const rows = lf.rows.filter((l) => l.group === g);
    return rows.length ? `<h3>${name} (${rows.length})</h3><table><tr><th>Page</th><th>Link text</th><th>Goes to</th><th>Type</th><th>Now</th></tr>${rows.map((l) => `<tr><td>${a(l.url)}</td><td>${esc(l.want.text)}</td><td>${to(l)}</td><td class="n">${l.want.nf ? "nofollow" : "dofollow"}${l.want.ni ? ", noindex page" : ""}</td><td>${state(l)}</td></tr>`).join("")}</table>` : "";
  }).join("");
  return `<section id="links-to-you"><h2>Links to you from other sites</h2><p class="muted">The board opens each page about once a day. If the link is removed, turned nofollow or pointed somewhere else, or the page goes down or gets hidden from Google, it shows here and goes in the morning email. It can't repair other people's pages.</p>
${ask || `<p><b>No lost links.</b> ${lf.fine.length} of ${lf.rows.length} are in place.</p>`}
${tables}
${lf.off.length ? `<h3>Not watched any more (${lf.off.length})</h3><ul>${lf.off.map((l) => `<li>${a(l.url)} ${btn(site.domain, "linkon", "Watch it again", { path: l.url })}</li>`).join("")}</ul>` : ""}</section>`;
}
function undoSection(site, st) {
  const name = { approve: "Kept the change on", putback: "Put the old copy back on", redirect: "Redirected" };
  if (!(st.undo || []).length) return "";
  return `<section class="act"><h2>Undo</h2><ul class="feed">${st.undo.map((u) => `<li><span class="when">${tm(u.t)}</span><span style="flex:1">${esc(name[u.what] || u.what)} ${esc(u.path === ".htaccess" ? "the server rules" : u.path)}${u.to ? " to " + esc(u.to) : ""}</span>${btn(site.domain, "undo", "Undo", { id: u.id })}</li>`).join("")}</ul></section>`;
}

function sitePage({ site, st, sum, dead, rep, links }, say = {}) {
  const prod = site.products.join(" and ") || "the sites you chose";
  const down = sum.down
    .map((u) => {
      const href = u.kind === "target" ? u.id : "https://" + site.domain + u.id;
      const why = (u.why || "").startsWith("link missing") ? "A link you watch is gone from this page" : (u.why || "").replace(/answers (\d+), expected (\d+)/, "Gives error $1");
      return `<tr><td><a href="${esc(href)}" rel="noreferrer">${esc(u.id)}</a></td><td class="bad">${esc(why)}${u.heal ? `<div class="muted">Self-fix try ${u.heal.n} of 3: ${esc(u.heal.msg)}</div>` : ""}</td><td class="n">${tm(u.since)}</td></tr>`;
    })
    .join("");
  const notes = Object.entries(st.urls).filter(([, u]) => u.note && u.note.startsWith("redirects"));
  const sends = site.sends
    .map((s) => {
      const u = st.urls[s.href];
      const bad = u && u.f >= 2;
      const on = s.on.length <= 3 ? s.on.map((p) => `<a href="https://${esc(site.domain + p)}" rel="noreferrer">${esc(p)}</a>`).join("<br>") : `${s.on.length} pages`;
      return `<tr><td>${on}</td><td>${esc(s.text)}</td><td><a href="${esc(s.href)}" rel="noreferrer">${esc(s.show)}</a>${bad ? ` <span class="tag red">won't open</span>` : ""}</td><td class="n">${s.nofollow ? "nofollow" : "dofollow"}</td></tr>`;
    })
    .join("");
  const pages = site.pages
    .map((p) => {
      const u = st.urls[p.path];
      const c = !u ? "grey" : u.f >= 2 ? "red" : u.f === 1 ? "amber" : "green";
      return `<li><span class="dot ${c}"></span><a href="https://${esc(site.domain + p.path)}" rel="noreferrer">${esc(p.title || p.path)}</a></li>`;
    })
    .join("");
  const others = site.others
    .map((o) => `<tr><td><a href="${esc(o.sample)}" rel="noreferrer">${esc(o.domain)}</a></td><td class="n">${o.links}</td><td class="n">${o.pages}</td><td class="n">${o.nofollow === 0 ? "dofollow" : o.nofollow === o.links ? "nofollow" : o.nofollow + " of " + o.links + " nofollow"}</td></tr>`)
    .join("");
  const log = st.log.slice(0, 40).map((l) => `<li><span class="when">${tm(l.t)}</span><span>${plainLog(l, site.domain)}</span></li>`).join("");
  return page(
    site.domain,
    `<header><a class="back" href="/">&larr; All sites</a><form method="post" action="/logout"><button>Sign out</button></form></header>
<main>
${say.err ? `<p class="say bad" role="alert">${esc(say.err)}</p>` : say.msg ? `<p class="say" role="status">${esc(say.msg)}</p>` : ""}
<div class="card${site.preview ? "" : " bare"}">${site.preview ? `<a href="https://${esc(site.domain)}/" rel="noreferrer" class="shot" role="img" aria-label="Preview of ${esc(site.domain)}" style="background-image:url('${esc(site.preview)}')"></a>` : ""}
<div><h2><a href="https://${esc(site.domain)}/" rel="noreferrer">${esc(site.domain)}</a></h2><p class="what">${esc(site.summary)}</p>
${lines(facts(site, st, sum, dead, rep, links))}
<div class="row"><form method="post" action="/run"><input type="hidden" name="domain" value="${esc(site.domain)}"><button class="main">Check it now</button></form><span class="muted">Last checked ${tm(st.lastRun)}.</span></div>
</div></div>

${askSection(site, st, sum)}

<section><h2>Problems right now</h2>${sum.hidden.length ? `<table><tr><th>Page</th><th>Hidden from Google because</th></tr>${sum.hidden.map((x) => `<tr><td><a href="https://${esc(site.domain + x.id)}" rel="noreferrer">${esc(x.id)}</a></td><td class="bad">${esc(x.why)}</td></tr>`).join("")}</table>` : ""}${down ? `<table><tr><th>Page</th><th>What's wrong</th><th>Since</th></tr>${down}</table>` : sum.hidden.length ? "" : `<p>None. Every page checked so far works.</p>`}
${notes.length ? `<p class="muted" style="margin-top:12px">Worth knowing: ${notes.map(([id, u]) => `<a href="${esc(id)}" rel="noreferrer">${esc(id.replace(/^https?:\/\//, ""))}</a> ${esc(u.note)}`).join("; ")}. The link still works, it just takes an extra hop.</p>` : ""}</section>

${visitsSection(site, rep)}

${trafficSection(site, rep)}

${googleSection(site, rep)}

${deadSection(site, dead)}

${undoSection(site, st)}

${linksSection(site, st, links)}

${site.sends.length ? `<section><h2>Links to ${esc(prod)}</h2><p class="muted">The links on ${esc(site.domain)} that you asked the board to watch. It checks each one is still on its page.</p>
${sends ? `<table><tr><th>On this page</th><th>Link text</th><th>Goes to</th><th>Type</th></tr>${sends}</table>` : `<p>None.</p>`}</section>` : ""}

<section><h2>All ${site.pages.length} pages</h2><p class="muted"><span class="dot green"></span> works &nbsp; <span class="dot amber"></span> failed once, checking again &nbsp; <span class="dot red"></span> broken &nbsp; <span class="dot grey"></span> not checked yet</p><ul class="pages">${pages}</ul></section>

${site.others.length ? `<section><h2>Links to other sites</h2><p class="muted">${site.others.reduce((n, o) => n + o.links, 0)} links to ${site.others.length} outside sites, read ${esc(site.crawled)}. For reference only, the board doesn't check these.</p><table><tr><th>Site</th><th>Links</th><th>Pages</th><th>Type</th></tr>${others}</table></section>` : ""}

<section><h2>History</h2><p class="muted">Every break, fix and reminder for this site.</p>${log ? `<ul class="feed">${log}</ul>` : `<p>Nothing has broken since the board started.</p>`}</section>
</main>`
  );
}

const json = (obj, status = 200) => new Response(JSON.stringify(obj, null, 1), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(cron(env));
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain" } });

    if (path === "/health") {
      const why = await health(env);
      return json({ ok: !why.length, why }, why.length ? 503 : 200);
    }

    if (path === "/api/alerts" && req.method === "GET") {
      if (!(await mailerOk(req, env))) return json({ error: "unauthorized" }, 401);
      // the hourly report asks here too, so only the mailer itself counts as a sign of life
      const beat = await env.BOARD.get("mailbeat");
      if (!url.searchParams.has("quiet") && (!beat || Date.now() - Date.parse(beat) > 45 * 60000)) await env.BOARD.put("mailbeat", new Date().toISOString());
      const sites = [];
      for (const d of await getJSON(env, "sites", [])) {
        const st = await getJSON(env, "status:" + d, blankStatus());
        const rt = ((await getJSON(env, "rep:" + d, null)) || {}).t;
        if (rt && Date.now() - Date.parse(rt) > 5 * 3600000 && st.repTold !== rt) {
          st.repTold = rt;
          alertOf(st, true, d + ": the hourly sitemap, tag and visitor report has stopped. The last one came " + rt.slice(0, 16).replace("T", " ") + " UTC.");
          await env.BOARD.put("status:" + d, JSON.stringify(st));
        }
        sites.push({ domain: d, last_run: st.lastRun, held: Object.keys(st.held || {}).length, held_ids: [...Object.keys(st.held || {}), ...Object.entries(st.urls || {}).filter(([, u]) => u.hf).map(([p]) => p)], map_ok: st.mapOk || "", alerts: st.alerts || [] });
      }
      return json({ now: new Date().toISOString(), sites });
    }
    if (path === "/api/agent" && req.method === "POST") {
      const text = await req.text();
      if (text.length > 2000000) return json({ error: "too big" }, 413);
      let b = null;
      try { b = JSON.parse(text); } catch {}
      if (!(await agentOk(req, env, b && b.domain))) return json({ error: "unauthorized" }, 401);
      const r = b && (await takeAgent(env, b));
      return r ? json({ ok: true, ...r }) : json({ error: "unknown domain" }, 400);
    }
    if (path === "/api/report" && req.method === "POST") {
      if (!(await mailerOk(req, env))) return json({ error: "unauthorized" }, 401);
      const text = await req.text();
      if (text.length > 3000000) return json({ error: "too big" }, 413);
      let b = null;
      try { b = JSON.parse(text); } catch {}
      const r = b && (await takeReport(env, b));
      return r ? json({ ok: true, ...r }) : json({ error: "unknown domain" }, 400);
    }
    if (path === "/api/404" && req.method === "POST") {
      if (!(await mailerOk(req, env))) return json({ error: "unauthorized" }, 401);
      const text = await req.text();
      if (text.length > 400000) return json({ error: "too big" }, 413);
      let b = null;
      try { b = JSON.parse(text); } catch {}
      const r = b && (await take404(env, b));
      return r ? json({ ok: true, ...r }) : json({ error: "need domain and rows" }, 400);
    }

    if (path.startsWith("/api/")) {
      if (!(await apiOk(req, env))) return json({ error: "unauthorized" }, 401);
      if (path === "/api/state" && req.method === "GET") {
        const all = await loadAll(env);
        return json({
          now: new Date().toISOString(),
          health: await health(env),
          sites: all.map(({ site, st, sum, dead, rep, links }) => ({
            domain: site.domain,
            heal: site.heal,
            registrar: site.registrar,
            host: site.host,
            expires: st.expiry.date || null,
            days_left: sum.days,
            expiry_alerts_fired: st.fired,
            expiry_error: st.expiry.err || null,
            checked: sum.checked,
            total: sum.total,
            last_run: st.lastRun,
            last_full_pass: st.lastPass,
            notes: Object.entries(st.urls).filter(([, u]) => u.note).map(([id, u]) => ({ id, note: u.note })),
            down: sum.down.map((d) => ({ id: d.id, kind: d.kind, code: d.c, why: d.why, since: d.since, fix_tries: d.heal ? d.heal.n : 0, fix_note: d.heal ? d.heal.msg : null })),
            held: sum.held.map((h) => ({ id: h.id, since: h.t, urgent: h.urgent, reasons: h.reasons })),
            hidden_from_google: sum.hidden,
            dead_addresses: dead.slice(0, 50).map((e) => ({ path: e.path, visits: e.n, last: e.last, from: Object.keys(e.refs || {}), suggested: e.best })),
            redirects_added: Object.entries(all.find((a) => a.site === site).nf).filter(([, e]) => e.state === "redirected").map(([p]) => p),
            hosting_report: rep && { at: rep.t, sitemap_pages: rep.in_xml, sitemap_problems: rep.hold, sitemap_changes: rep.map.slice(0, 10), sitemap_dates: (rep.dated || []).slice(0, 10), noindex_pages: rep.noindex, noindexed_but_in_google: rep.landed, noindex_changes: rep.moved.slice(0, 10), pages_without_tag: rep.tagless, sites_sending_visitors: sources(rep, 7).rows.slice(0, 15).map((r) => ({ site: siteName(r.src), visits: r.n, week_before: r.was, new: r.fresh })) },
            visits: rep && rep.visits && { timed: rep.visits.total, since: rep.visits.since, last: rep.visits.last, by_source: rep.visits.kinds, pages_to_fix: toFix(rep.visits).slice(0, 15), time_fell: fallen(rep.visits).slice(0, 15) },
            links_to_us: ((f) => f && { watched: f.rows.length, in_place: f.fine.length, lost: f.lost.map((l) => ({ url: l.url, group: l.group, note: l.note, problem: l.r.why, since: l.r.since, was: l.want })), checking_again: f.checking.map((l) => ({ url: l.url, problem: l.r.why })), cant_read: f.blocked.map((l) => l.url), not_checked_yet: f.fresh.length, error: st.linksErr || null })(linkFacts(links, st)),
            recent_log: st.log.slice(0, 20),
          })),
        });
      }
      if (path === "/api/log" && req.method === "POST") {
        const b = await req.json().catch(() => ({}));
        const st = await getJSON(env, "status:" + b.domain, null);
        if (!st || !b.msg) return json({ error: "need domain and msg" }, 400);
        addLog(st, String(b.kind || "fix").slice(0, 20), String(b.msg).slice(0, 500));
        await env.BOARD.put("status:" + b.domain, JSON.stringify(st));
        return json({ ok: true });
      }
      if (path === "/api/test-alert" && req.method === "POST") return json(env.ALERT_WEBHOOK ? await push(env.ALERT_WEBHOOK, "Test from your Self-Healing Site board. Urgent alerts will arrive here.") : { ok: false, why: "there is no webhook, run init again with --webhook" });
      if (path === "/api/run" && req.method === "POST") {
        const st = await runSite(env, url.searchParams.get("domain"), url.searchParams.get("page"));
        return st ? json({ ok: true, cursor: st.cursor, last_full_pass: st.lastPass, failing: Object.entries(st.urls).filter(([, u]) => u.f > 0).map(([id, u]) => ({ id, why: u.why, times: u.f })) }) : json({ error: "unknown domain" }, 404);
      }
      return json({ error: "not found" }, 404);
    }

    if (path === "/login" && req.method === "POST") {
      const form = await req.formData();
      const pw = String(form.get("password") || "");
      if (pw && (await same(pw, env.BOARD_PASSWORD, env.SESSION_SECRET))) {
        const exp = String(Date.now() + 30 * DAY);
        return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": `sb=${exp}.${await hmac(env.SESSION_SECRET, exp)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 86400}` } });
      }
      return html(loginPage("Wrong password."), 401);
    }
    if (path === "/logout" && req.method === "POST") return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": "sb=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0" } });

    if (!(await signedIn(req, env))) return html(loginPage(""), path === "/" ? 200 : 401);

    if (path === "/run" && req.method === "POST") {
      const form = await req.formData();
      const d = String(form.get("domain") || "");
      await runSite(env, d);
      return new Response(null, { status: 303, headers: { Location: "/site/" + encodeURIComponent(d) } });
    }
    if (path === "/act" && req.method === "POST") {
      const r = await act(env, await req.formData());
      const site = r.domain && (await loadAll(env)).find((a) => a.site.domain === r.domain);
      return site ? html(sitePage(site, r)) : html(page("Not found", `<main><p>${esc(r.err || "Not found")}. <a href="/">Back to the board</a></p></main>`), 404);
    }
    if (path === "/act") return new Response(null, { status: 303, headers: { Location: "/" } });
    if (path === "/") return html(board(await loadAll(env)));
    if (path.startsWith("/traffic/")) {
      const one = (await loadAll(env)).find((a) => a.site.domain === decodeURIComponent(path.slice(9)));
      const n = Number(url.searchParams.get("days"));
      if (one) return html(trafficPage(one, [7, 14, 28].includes(n) ? n : 7));
    }
    if (path.startsWith("/visits/")) {
      const one = (await loadAll(env)).find((a) => a.site.domain === decodeURIComponent(path.slice("/visits/".length)));
      if (one) return html(visitsPage(one));
    }
    if (path.startsWith("/site/")) {
      const d = decodeURIComponent(path.slice(6));
      const one = (await loadAll(env)).find((a) => a.site.domain === d);
      if (one) return html(sitePage(one));
    }
    return html(page("Not found", `<main><p>Not found. <a href="/">Back to the board</a></p></main>`), 404);
  },
};
