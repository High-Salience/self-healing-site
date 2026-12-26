// Pure rules: what a page looks like, what counts as a risky change,
// redirect suggestions and .htaccess edits. No network, no storage, so tests can load it.

const uniq = (a) => [...new Set(a)].sort();
const unent = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");
export function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}
const attr = (tag, name) => {
  const m = tag.match(new RegExp("[\\s\"']" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"));
  return m ? unent(m[1] ?? m[2] ?? m[3] ?? "").trim() : null;
};
const hostOfUrl = (u) => {
  const m = String(u).match(/^(?:https?:)?\/\/([^/?#]+)/i);
  return m ? m[1].toLowerCase().replace(/^www\./, "") : "";
};
const SPAM = /\b(viagra|cialis|casino|slot gacor|slots? online|togel|judi|sportsbook|payday loans?|porn|xxx|escorts?|replica watches|essay writing service)\b/gi;

export function textOf(html) {
  return unent(html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

// The parts of a page that decide whether a change is risky.
export function signature(html, domain) {
  const me = domain.replace(/^www\./, "");
  const own = (u) => { const h = hostOfUrl(u); return !h || h === me; };
  const bare = (u) => (own(u) ? u.replace(/^(?:https?:)?\/\/[^/]+/i, "").replace(/\?v=[\w.-]+$/, "") : u);
  const scripts = [], frames = [], forms = [], sites = [];
  let robots = [], canonical = "", refresh = "", base = "", events = [];
  const title = ((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim();
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const src = attr(" " + m[1], "src");
    const type = (attr(" " + m[1], "type") || "").toLowerCase();
    if (src) scripts.push("src " + bare(src));
    else if (!/json/.test(type) && m[2].trim()) scripts.push("inline " + fnv(m[2].trim()));
  }
  const noScript = html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, " ");
  for (const m of noScript.matchAll(/<(a|iframe|embed|object|form|meta|link|base|script)\b([^>]*)>/gi)) {
    const t = m[1].toLowerCase(), a = " " + m[2];
    if (t === "script") scripts.push("unclosed script");
    else if (t === "a" || t === "link") {
      const h = attr(a, "href") || "";
      if (t === "link" && /\bcanonical\b/i.test(attr(a, "rel") || "")) canonical = h;
      if (!own(h)) sites.push(hostOfUrl(h));
      if (/^\s*(javascript|data):/i.test(h)) events.push("link runs code " + fnv(h));
    } else if (t === "form") forms.push(bare(attr(a, "action") || ""));
    else if (t === "base") base = attr(a, "href") || "";
    else if (t === "meta") {
      if (/^(robots|googlebot)$/i.test(attr(a, "name") || "")) robots.push((attr(a, "content") || "").toLowerCase());
      if (/^refresh$/i.test(attr(a, "http-equiv") || "")) refresh = attr(a, "content") || "";
    } else frames.push(bare(attr(a, t === "object" ? "data" : "src") || ""));
  }
  for (const m of noScript.matchAll(/<[a-z][^>]*?\s(on[a-z]+)\s*=\s*("[^"]*"|'[^']*')/gi)) events.push(m[1].toLowerCase() + " " + fnv(m[2]));
  const text = textOf(noScript);
  return {
    title: unent(title), canonical, robots: robots.join("; "), refresh, base,
    scripts: uniq(scripts), frames: uniq(frames), forms: uniq(forms), sites: uniq(sites), events: uniq(events),
    spam: uniq((text.match(SPAM) || []).map((x) => x.toLowerCase())), len: text.length,
  };
}

const added = (a, b) => (b || []).filter((x) => !(a || []).includes(x));
export const blocksIndex = (s) => /\b(noindex|none)\b/i.test(s || "");

// Reasons a changed page has to wait for a yes. Empty = plain feed update, safe to save.
export function judge(old, now, feed) {
  const r = [];
  const add = (urgent, msg) => r.push({ urgent, msg });
  for (const x of added(old.scripts, now.scripts)) add(true, x.startsWith("src ") ? "New script loads from " + x.slice(4) : "New or changed code inside the page");
  for (const x of added(old.frames, now.frames)) add(true, "New embedded frame: " + (x || "(no address)"));
  for (const x of added(old.forms, now.forms)) add(true, "A form now sends to " + (x || "(this page)"));
  if (added(old.events, now.events).length) add(true, "New code attached to a link or button");
  if (now.refresh !== old.refresh && now.refresh) add(true, "The page now sends visitors on by itself: " + now.refresh);
  if (now.base !== old.base) add(true, "The base address of its links changed to " + (now.base || "nothing"));
  if (blocksIndex(now.robots) && !blocksIndex(old.robots)) add(true, "Now tells Google not to index it (noindex)");
  else if (now.robots !== old.robots) add(false, "Its robots tag changed to " + (now.robots || "nothing"));
  if (now.canonical !== old.canonical) add(true, "Its canonical address changed from " + (old.canonical || "nothing") + " to " + (now.canonical || "nothing"));
  const s = added(old.spam, now.spam);
  if (s.length) add(true, "Spam words appeared: " + s.join(", "));
  const d = added(old.sites, now.sites);
  if (d.length) add(d.length > 3, "New links to " + d.slice(0, 5).join(", ") + (d.length > 5 ? " and " + (d.length - 5) + " more" : ""));
  if (now.title !== old.title) add(false, 'Title changed to "' + now.title + '"');
  if (old.len > 400 && now.len < old.len * 0.6) add(true, "Lost " + Math.round(100 - (now.len / old.len) * 100) + "% of its text");
  if (!r.length && !feed) add(false, "The page changed, and it isn't one that updates itself");
  return r;
}

// First stretch of text that differs, for the approval card.
export function diffText(a, b, max = 220) {
  if (a === b) return null;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let x = a.length, y = b.length;
  while (x > i && y > i && a[x - 1] === b[y - 1]) x--, y--;
  while (i > 0 && a[i - 1] !== " ") i--;
  const cut = (s, e) => { const t = s.slice(i, Math.max(e, i)); return t.length > max ? t.slice(0, max) + "..." : t; };
  return { was: cut(a, x), now: cut(b, y) };
}
export function diffLines(a, b) {
  const A = a.split(/\r?\n/).map((s) => s.trim()).filter(Boolean), B = b.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  return { gone: A.filter((l) => !B.includes(l)), added: B.filter((l) => !A.includes(l)) };
}

// Does robots.txt shut every crawler, or Google, out of the whole site?
export function robotsBlocksAll(txt) {
  let agents = [], inRules = false, hit = false;
  for (const raw of txt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, "").match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2];
    if (k === "user-agent") { if (inRules) { agents = []; inRules = false; } agents.push(v.toLowerCase()); }
    else if (k === "allow" || k === "disallow") {
      inRules = true;
      if (k === "disallow" && /^\/\*?$/.test(v) && agents.some((a) => a === "*" || a === "googlebot")) hit = true;
    }
  }
  return hit;
}
// The main sitemap that only lists other sitemaps: its dates move by themselves, everything else in it counts
export const sameIndex = (id, a, b) => {
  const bare = (t) => t.replace(/<lastmod>\s*\d{4}-\d\d-\d\d[^<]{0,30}<\/lastmod>/g, "");
  return /^\/sitemap[^/]*\.xml$/.test(id) && a.includes("<sitemapindex") && b.includes("<sitemapindex") && bare(a) === bare(b);
};
export function judgeFile(id, old, now) {
  if (id === "/robots.txt") {
    const d = diffLines(old, now);
    if (robotsBlocksAll(now) && !robotsBlocksAll(old)) return [{ urgent: true, msg: "robots.txt now blocks Google from the whole site" }];
    return [{ urgent: d.added.some((l) => /^disallow/i.test(l)), msg: "robots.txt changed" }];
  }
  if (/^\/sitemap[^/]*\.xml$/.test(id)) {
    const n = (t) => (t.match(/<loc>/g) || []).length;
    const lost = n(old) - n(now);
    return [{ urgent: lost > 0, msg: lost > 0 ? "The Google sitemap lost " + lost + " of " + n(old) + " entries" : "The Google sitemap changed" }];
  }
  if (id === ".htaccess") return [{ urgent: true, msg: "The server rules file (.htaccess) changed" }];
  return [{ urgent: true, msg: id + " changed. Every page loads this file" }];
}

// ---- .htaccess ----
// cPanel rewrites its own block whenever it likes, so that part never counts as a change.
export const normHt = (t) => t.replace(/# BEGIN cPanel-generated[\s\S]*?# END cPanel-generated[^\n]*/g, "").replace(/\r/g, "").replace(/[ \t]+$/gm, "").trim();
const B0 = "# BEGIN self-healing redirects (approved on the board, do not edit by hand)";
const B1 = "# END self-healing redirects";
const RULE = /^RewriteRule \^(\S+)\/\?\$ https:\/\/[^/\s]+(\/\S*) \[R=301,L\]$/;
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// /page and /page/ are one address: some sites use folders, some do not
export const bareP = (p) => String(p).replace(/(.)\/+$/, "$1");
export const OK_PATH = /^\/[A-Za-z0-9._~\/-]{1,300}$/;
export function listRedirects(ht) {
  const i = ht.indexOf(B0), j = ht.indexOf(B1);
  if (i < 0 || j < i) return [];
  return ht.slice(i, j).split(/\r?\n/).map((l) => l.trim().match(RULE)).filter(Boolean).map((m) => ({ from: "/" + m[1].replace(/\\(.)/g, "$1"), to: m[2] }));
}
export function setRedirects(ht, domain, list) {
  const nl = ht.includes("\r\n") ? "\r\n" : "\n";
  const i = ht.indexOf(B0), j = ht.indexOf(B1);
  let out = ht;
  if (i >= 0 && j > i) out = ht.slice(0, i) + ht.slice(j + B1.length).replace(/^\r?\n/, "");
  if (!list.length) return out;
  const m = out.match(/^[ \t]*RewriteEngine[ \t]+On[ \t]*\r?\n/im);
  if (!m) throw new Error("no RewriteEngine On line in .htaccess, so no redirect was added");
  const at = m.index + m[0].length;
  const block = [B0, ...list.map((r) => `RewriteRule ^${reEsc(r.from.replace(/^\/|\/$/g, ""))}/?$ https://${domain}${r.to} [R=301,L]`), B1].join(nl) + nl;
  return out.slice(0, at) + block + out.slice(at);
}
// Why a redirect must not be made, or "" when it is fine.
export function redirectProblem(site, from, to, current) {
  const paths = new Set(site.pages.filter((p) => (p.code || 200) === 200).map((p) => p.path));
  if (!OK_PATH.test(from) || from.includes("..") || from.includes("//")) return "that address has characters a redirect can't use";
  if (from.replace(/\/$/, "") === "" ) return "the home page can't be redirected";
  if (site.pages.some((p) => bareP(p.path) === bareP(from))) return "that address is a working page";
  if (!paths.has(to)) return "the target isn't one of the site's pages";
  if (current.some((r) => bareP(r.from) === bareP(to))) return "the target itself redirects, which would make a chain";
  if (current.some((r) => r.from === from.replace(/\/$/, ""))) return "that address already has a redirect";
  return "";
}

// ---- 404s ----
const STOP = new Set("the a an of for to and in on is are html htm php index page seo com www".split(" "));
const words = (s) => uniq(s.toLowerCase().replace(/\.(html?|php|aspx?)$/, "").split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w)).map((w) => w.replace(/(?<=\w{3})s$/, "")));
const dice = (a, b) => (a.length && b.length ? (2 * a.filter((x) => b.includes(x)).length) / (a.length + b.length) : 0);
function near(a, b) { // 1 = same string, edit distance based
  if (a === b) return 1;
  if (!a || !b || a.length > 90 || b.length > 90) return 0;
  let p = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const q = [i];
    for (let j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    p = q;
  }
  return 1 - p[b.length] / Math.max(a.length, b.length);
}
export function suggest(path, pages) {
  const clean = path.toLowerCase().replace(/\.(html?|php)$/, "").replace(/\/+$/, "");
  const last = clean.split("/").pop(), w = words(clean);
  let best = null;
  for (const p of pages) {
    if (p.path === "/" || (p.code || 200) !== 200) continue; // never send a 404 to the home page
    const pl = bareP(p.path.toLowerCase()), end = pl.split("/").pop();
    const slug = Math.max(near(clean, pl), last && last === end ? 0.95 : near(last, end) * 0.95);
    const s = Math.max(slug >= 0.8 ? slug : slug * 0.7, dice(w, words(p.path)) * 0.92, dice(w, words(p.title || "")) * 0.8);
    if (!best || s > best.s) best = { to: p.path, s };
  }
  return best && best.s >= 0.5 ? { to: best.to, score: Math.round(best.s * 100) } : null;
}
const PROBE = /(^\/(wp-|wordpress|xmlrpc|phpmyadmin|pma|cgi-bin|vendor|admin|administrator|\.|_ignition|actuator|telescope|autodiscover|owa|boaform|solr|console|server-status|lander|vod))|\.(php\d?|aspx?|jsp|env|git|sql|bak|zip|rar|tar|gz|ini|ya?ml|log|cgi|sh|exe|map)$|\/wp-(content|includes|admin|json|login)|(^|\/)\.(env|git|aws|ssh)|[<>"'`{}\\]|\/\/|\.\./i;
export const isProbe = (path) => PROBE.test(path);
