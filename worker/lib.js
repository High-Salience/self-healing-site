// Pure rules: what a page looks like, what counts as a risky change,
// redirect suggestions and .htaccess edits. No network, no storage, so tests can load it.

const uniq = (a) => [...new Set(a)].sort();
export const unent = (s) => s.replace(/&amp;|&#0?38;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x2f;|&#0?47;/gi, "/").replace(/&nbsp;/g, " ");
export function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}
export const attr = (tag, name) => {
  const m = tag.match(new RegExp("[\\s\"']" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"));
  return m ? unent(m[1] ?? m[2] ?? m[3] ?? "").trim() : null;
};
const hostOfUrl = (u) => {
  const m = String(u).match(/^(?:https?:)?\/\/([^/?#]+)/i);
  return m ? m[1].toLowerCase().replace(/^www\./, "") : "";
};
const SPAM = /\b(viagra|cialis|casino|slot gacor|slots? online|togel|judi|sportsbook|payday loans?|porn|xxx|escorts?|replica watches|essay writing service)\b/gi;

// Reads a page's code the way a browser does, in one pass, so nothing can hide behind odd quotes, comments or spacing.
// Gives every opening tag with its attributes (the first of a name counts), and the text between the tags.
// at and end = where the tag starts and stops. For links and words only: what is risky is looked for with allTags.
const NAMES = /[^\t\n\f\r \/>]+/y, GAP = /[\t\n\f\r \/]*/y;
const PART = /(=?[^\t\n\f\r \/>=]*)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"([^"]*)"|'([^']*)'|(["'])|([^\t\n\f\r >]*)))?/y; // name = value, the third kind being a quote that never closes
const RAW = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript"]), QUIET = new Set(["script", "style", "iframe", "noembed", "noframes"]);
// Only A to Z, like a browser: toLowerCase also turns a few foreign letters into plain ones, and "onclic" + such a K is another name
const low = (s) => (/[^\0-\x7f]/.test(s) ? s.replace(/[A-Z]+/g, (x) => x.toLowerCase()) : s.toLowerCase());
// The attributes of a tag, from i to its end
function readParts(html, i, has) {
  for (;;) {
    GAP.lastIndex = i; GAP.exec(html); i = GAP.lastIndex;
    if (i >= html.length) return html.length;
    if (html[i] === ">") return i + 1;
    PART.lastIndex = i;
    const m = PART.exec(html), key = low(m[1]);
    i = PART.lastIndex;
    if (!has.has(key)) has.set(key, m[2] ?? m[3] ?? m[5] ?? (m[4] ? html.slice(i) : ""));
    if (m[4]) return html.length;
  }
}
// Every spot where a tag could start, inside comments, scripts, drawings and quotes too. Which of them a browser really follows depends on
// everything before it, and that can be bent. This list can't: a tag that runs in some browser always starts at one of these spots.
// body = what a <script> holds. tangled = a page built to take forever to read.
export function allTags(html) {
  const tags = [], start = /<([a-z][^\t\n\f\r \/>]*)/gi, shut = /<\/script(?=[\t\n\f\r \/>])/gi;
  let room = html.length * 8 + 100000, from = 0, stop = -1; // stop = the last </script> found, looking from "from"
  for (let m; (m = start.exec(html)); start.lastIndex = m.index + 1) {
    const has = new Map(), end = readParts(html, start.lastIndex, has), tag = { name: low(m[1]), has };
    room -= end - m.index;
    if (tag.name === "script") {
      if (from > end || stop < end) { shut.lastIndex = from = end; const e = shut.exec(html); stop = e ? e.index : Infinity; }
      tag.open = stop === Infinity; tag.body = html.slice(end, stop); room -= tag.body.length;
    } else if (tag.name === "style") { const e = html.indexOf("</", end); tag.css = html.slice(end, e < 0 ? html.length : e); room -= tag.css.length; }
    tags.push(tag);
    if (room < 0) return { tags, tangled: true };
  }
  return { tags, tangled: false };
}
export function readTags(html, deep = 0, from = 0) {
  const tags = [], text = [], take = (re, i) => { re.lastIndex = i; const m = re.exec(html); return m ? m[0] : ""; };
  let i = 0, drawing = 0, over = 0; // over = where the next ]]> is
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    if (lt > i) text.push(html.slice(i, lt));
    const close = html[lt + 1] === "/", first = html[lt + (close ? 2 : 1)] || "";
    if (!/[a-z]/i.test(first)) {
      if (html.startsWith("<!--", lt)) {
        if (html.startsWith("<!-->", lt)) i = lt + 5;
        else if (html.startsWith("<!--->", lt)) i = lt + 6;
        else { const e = /--!?>/g; e.lastIndex = lt + 4; i = e.exec(html) ? e.lastIndex : html.length; }
      } else if (close || first === "!" || first === "?") {
        const data = html.startsWith("<![CDATA[", lt); if (data && over >= 0 && over < lt) over = html.indexOf("]]>", lt);
        const held = data ? html.slice(lt + 9, over < 0 ? html.length : over) : "";
        const e = held && !held.includes("<") ? over + 2 : html.indexOf(">", lt); // plain CDATA, as drawing programs write around styles, is skipped whole
        if (held && !held.includes("<") && !drawing) text.push(held); // outside a drawing a browser shows part of it
        i = e < 0 || (held && over < 0) ? html.length : e + 1;
      } else { text.push("<"); i = lt + 1; }
      continue;
    }
    i = lt + (close ? 2 : 1);
    const typed = take(NAMES, i), name = low(typed), has = new Map();
    i += typed.length; // not name.length: some letters get longer in lower case
    i = readParts(html, i, has);
    if (name === "svg" || name === "math") drawing = close ? Math.max(0, drawing - 1) : drawing + (html[i - 2] === "/" ? 0 : 1);
    if (close) { text.push(" "); continue; }
    const tag = { name, has, at: from + lt, end: from + i, drawing };
    tags.push(tag);
    text.push(" ");
    if (!RAW.has(name) || (deep > 2 && name !== "script")) continue;
    // up to the closing tag, a browser reads what is inside these as plain text
    const e = new RegExp("</" + name + "(?=[\\t\\n\\f\\r />])", "gi");
    e.lastIndex = i;
    const m = e.exec(html), inside = html.slice(i, m ? m.index : html.length);
    if (name !== "script") { // but not always (a drawing, or a visitor without scripts), so it is read as code too
      const more = readTags(inside, deep + 1, from + i);
      for (const t of more.tags) tags.push(t);
      if (!QUIET.has(name)) text.push(more.text);
    }
    i = m ? m.index : html.length;
  }
  if (i < html.length) text.push(html.slice(i));
  return { tags, text: text.join("") };
}
// A fingerprint of 128 bits, so nobody can pad a script until it looks like one that is already on the page
function print(s) {
  let a = 1779033703, b = 3144134277, c = 1013904242, d = 2773480762;
  for (let i = 0; i < s.length; i++) {
    const k = s.charCodeAt(i);
    a = b ^ Math.imul(a ^ k, 597399067);
    b = c ^ Math.imul(b ^ k, 2869860233);
    c = d ^ Math.imul(c ^ k, 951274213);
    d = a ^ Math.imul(d ^ k, 2716044179);
  }
  a = Math.imul(c ^ (a >>> 18), 597399067);
  b = Math.imul(d ^ (b >>> 22), 2869860233);
  c = Math.imul(a ^ (c >>> 17), 951274213);
  d = Math.imul(b ^ (d >>> 19), 2716044179);
  return [a, b, c, d].map((x) => (x >>> 0).toString(36)).join("");
}
const GOES = new Set(["href", "xlink:href", "src", "action", "formaction", "data", "to", "from", "by", "values"]); // attributes that hold an address
const NAMED = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " ", colon: ":", tab: "\t", newline: "\n", sol: "/", period: "." };
export const decode = (s) => String(s).replace(/&(?:#x0*([0-9a-f]{1,6})|#0*(\d{1,7})|([a-z]{2,7}));?/gi, (all, x, d, n) => {
  if (n) return Object.hasOwn(NAMED, n.toLowerCase()) ? NAMED[n.toLowerCase()] : all;
  const c = parseInt(x || d, x ? 16 : 10);
  return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : all;
});
const tidy = (s) => decode(s).replace(/\s+/g, " ").trim();
export const textOf = (html) => tidy(readTags(html).text);

// The links in `want` that a page does not have. A plain look for the address comes first: it is quick, and it can't misread a page.
// Only then are the page's links read one by one, as full addresses, because one address can be typed in several ways.
// strict = skip the plain look, for a page that changed: the address can still be there while the link is not.
export function missingLinks(html, url, want, strict) {
  const left = strict ? want : want.filter((w) => !html.includes(w) && !html.includes(w.replace(/&/g, "&amp;")));
  if (!left.length) return left;
  const have = new Set();
  for (const t of readTags(html).tags) if (t.name === "a" && t.has.get("href")) try { have.add(new URL(decode(t.has.get("href")).trim(), url).href); } catch {}
  return left.filter((w) => { try { return !have.has(new URL(w).href); } catch { return true; } });
}

export const SIG = 2; // goes up when signature() reads pages differently, so older records are read again
// The parts of a page that decide whether a change is risky.
export function signature(html, domain) {
  const me = domain.replace(/^www\./, "");
  const own = (u) => { const h = hostOfUrl(u); return !h || h === me; };
  const bare = (u) => (own(u) ? u.replace(/^(?:https?:)?\/\/[^/]+/i, "").replace(/\?v=[\w.-]+$/, "") : u);
  // the other site a link goes to, or "". Read as a browser does: /\\evil.example is another site too
  const other = (typed) => { const u = typed.replace(/[\t\n\r]/g, ""); if (!u || /^(\/(?![\/\\])|[#?]|[\w.-]+([\/?#]|$))/.test(u)) return ""; try { const h = new URL(u, "https://" + me + "/").host.replace(/^www\./, ""); return h === me ? "" : h; } catch { return ""; } };
  // robots, canonical, refresh and base are lists: browsers and Google differ in which one they follow, so all of them count
  const scripts = [], frames = [], forms = [], sites = [], robots = [], charset = [], events = [], canonical = [], refresh = [], base = [];
  const page = readTags(html), text = tidy(page.text), { tags, tangled } = allTags(html);
  const name = page.tags.find((t) => t.name === "title" && !t.drawing), shut = name ? html.indexOf("</", name.end) : -1, title = shut < 0 ? "" : tidy(html.slice(name.end, shut));
  if (tangled) events.push("tangled");
  for (const t of tags) {
    const get = (k) => decode(t.has.get(k) || "").trim(), n = t.name, add = (list, v) => { if (v) list.push(v); };
    for (const [k, v] of t.has) {
      if (!v) continue;
      if (/^on[a-z]+$/.test(k)) events.push(k + " " + print(v));
      else if (GOES.has(k) && (v.includes("&") || /script/i.test(v) || /[\t\n\r]/.test(v))) { const u = decode(v).replace(/[\u0000-\u0020]/g, ""); if (/(^|;)(java|vb)script:/i.test(u)) events.push("link runs code " + print(u)); }
    }
    if (n === "script") {
      const code = t.body === undefined ? "" : t.body.trim();
      if (t.open) scripts.push("unclosed script");
      for (const k of ["src", "href", "xlink:href"]) if (get(k)) scripts.push("src " + bare(get(k)));
      if (code && !/json/i.test(get("type"))) scripts.push("inline " + print(code) + (/^(|module|(text|application)\/(x-)?(java|ecma)script)$/i.test(get("type")) ? "" : " as " + get("type"))); // a data script that is switched on counts as new code
    } else if (n === "a" || n === "area" || n === "link") {
      const h = get("href");
      if (n === "link" && /\bcanonical\b/i.test(get("rel"))) add(canonical, h);
      add(sites, other(h)); add(sites, other(get("xlink:href")));
      if (/^data:/i.test(h) && !(n === "link" && /\bicon\b/i.test(get("rel")))) events.push("link runs code " + print(h));
    } else if (n === "style") { for (const m of (t.css || "").matchAll(/@import\s*(?:url\(\s*)?["']?([^"')\s;]+)/gi)) add(sites, other(m[1])); }
    else if (n === "form") forms.push(bare(get("action")));
    else if (n === "base") add(base, get("href"));
    else if (n === "meta") {
      if (/^(robots|googlebot)$/i.test(get("name"))) robots.push(get("content").toLowerCase());
      if (t.has.has("charset")) charset.push(get("charset").toLowerCase());
      if (/^content-type$/i.test(get("http-equiv"))) add(charset, (/charset\s*=\s*["']?([^"'\s;]+)/i.exec(get("content")) || ["", ""])[1].toLowerCase());
      if (/^refresh$/i.test(get("http-equiv"))) add(refresh, get("content"));
    } else if (n === "iframe" || n === "frame" || n === "embed" || n === "object") {
      frames.push(bare(get(n === "object" ? "data" : "src")));
      if (t.has.get("srcdoc")) events.push("page inside a frame " + print(t.has.get("srcdoc")));
    }
    if (t.has.has("formaction")) forms.push(bare(get("formaction")));
  }
  return {
    v: SIG, title, canonical: canonical.join(" "), robots: robots.join("; "), live: page.tags.filter((t) => t.name === "meta" && /^(robots|googlebot)$/i.test(decode(t.has.get("name") || "").trim())).map((t) => decode(t.has.get("content") || "").toLowerCase()).join("; "), refresh: refresh.join(" "), base: base.join(" "), charset: uniq(charset).filter((x) => !/^utf-?8$/.test(x)).join(" "),
    scripts: uniq(scripts), frames: uniq(frames), forms: uniq(forms), sites: uniq(sites), events: uniq(events),
    spam: uniq((text.match(SPAM) || []).map((x) => x.toLowerCase())), len: text.length, end: /<\/html[\s>]/i.test(html) ? 1 : 0, wide: /[\0\x1b]/.test(html) ? 1 : 0,
  };
}

const added = (a, b) => (b || []).filter((x) => !(a || []).includes(x));
export const plainRobots = (s) => String(s || "").replace(/max-image-preview\s*:\s*none/gi, ""); // that "none" is about pictures
export const blocksIndex = (s) => /\b(noindex|none)\b/i.test(plainRobots(s));

// An X-Robots-Tag header, without what it says to other search engines
export const forGoogle = (h) => String(h || "").split(",").filter((x) => { const m = /^\s*([\w-]+)\s*:/.exec(x); return !m || /^(googlebot$|unavailable_after$|max-)/i.test(m[1]); }).join(",");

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
  if ((blocksIndex(now.robots) && !blocksIndex(old.robots)) || (blocksIndex(now.live) && old.live !== undefined && !blocksIndex(old.live))) add(true, "Now tells Google not to index it (noindex)");
  else if (now.robots !== old.robots) add(false, "Its robots tag changed to " + (now.robots || "nothing"));
  if (now.canonical !== old.canonical) add(true, "Its canonical address changed from " + (old.canonical || "nothing") + " to " + (now.canonical || "nothing"));
  const s = added(old.spam, now.spam);
  if (s.length) add(true, "Spam words appeared: " + s.join(", "));
  const d = added(old.sites, now.sites);
  if (d.length) add(d.length > 3, "New links to " + d.slice(0, 5).join(", ") + (d.length > 5 ? " and " + (d.length - 5) + " more" : ""));
  if (now.title !== old.title) add(false, 'Title changed to "' + now.title + '"');
  if (old.len > 400 && now.len < old.len * 0.6) add(true, "Lost " + Math.round(100 - (now.len / old.len) * 100) + "% of its text");
  if (now.wide && !old.wide) add(true, "The page is saved in a letter format the board can't read, so look at it yourself");
  if (now.charset && now.charset !== old.charset) add(true, "The page now says its letters are in " + now.charset.slice(0, 60) + ", which can hide code from the board, so look at it yourself");
  if (old.end && now.end === 0) add(false, "The page is cut off: its closing </html> is gone");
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
  const inA = new Set(A), inB = new Set(B);
  return { gone: A.filter((l) => !inB.has(l)), added: B.filter((l) => !inA.has(l)) };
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
// cPanel rewrites its own block whenever it likes, so that part never counts as a change. Any line cPanel would not write there does count.
const PANEL = /^(#.*|<\/?IfModule\b[^>]*>|(AddHandler|AddType)\s+application\/x-httpd-[\w.-]+(\s+\.(php\d*|phtml))+|php_(value|flag)\s+(?!auto_(prepend|append)_file)[\w.]+\s.*|suPHP_ConfigPath\s+\S+)?$/i;
// Each of its blocks also closes what it opens, or two fake ones could switch off the rules between them.
const closed = (lines) => { let n = 0; for (const l of lines) { if (/^<IfModule/i.test(l)) n++; else if (/^<\/IfModule/i.test(l) && --n < 0) return false; } return !n; };
// A line that ends in \ takes the next one along, so a block with one in it counts too.
const panel = (b) => { const l = b.split("\n").map((x) => x.trim()); return l.every((x) => PANEL.test(x) && !x.endsWith("\\")) && closed(l); };
const bareEnd = (l) => { let n = l.length; while (n && (l[n - 1] === " " || l[n - 1] === "\t")) n--; return l.slice(0, n); }; // no regex: a rule pushed far to the right would keep it busy for seconds
export function normHt(t) {
  const begin = /# (?:php -- )?BEGIN cPanel-generated/g; // its PHP version block has the longer header
  let out = "", at = 0;
  for (;;) {
    begin.lastIndex = at;
    const m = begin.exec(t), i = m ? m.index : -1, j = m ? t.indexOf(m[0].replace("BEGIN", "END"), i) : -1;
    if (j < 0) break;
    const nl = t.indexOf("\n", j), end = nl < 0 ? t.length : nl, b = t.slice(i, end);
    out += t.slice(at, i) + (panel(b) ? "" : b); at = end;
  }
  return (out + t.slice(at)).replace(/[\r\uFEFF]/g, "").split("\n").map(bareEnd).join("\n").trim();
}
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
  const m = out.match(/^[ \t\uFEFF]*RewriteEngine[ \t]+On[ \t]*\r?\n/im);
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
