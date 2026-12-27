// Reads a site from outside, the way a visitor does: its pages, titles, links and shared files.
import { gunzipSync } from "node:zlib"; import { UA } from "../worker/links.js"; import { decode, readTags } from "../worker/lib.js";

const ent = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const attr = (tag, name) => { const m = tag.match(new RegExp("\\s" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i")); return m ? ent(m[1] ?? m[2] ?? m[3] ?? "").trim() : ""; };
const words = (s) => ent(s.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const bare = (h) => h.toLowerCase().replace(/^www\./, "");

// base = where to really ask (only the tests change it)
export async function get(domain, path, base) {
  try {
    const r = await fetch((base || "https://" + domain) + path, { redirect: "manual", signal: AbortSignal.timeout(30000), headers: { "User-Agent": UA, "Cache-Control": "no-cache", "X-Self-Healing": "1" } });
    return { code: r.status, to: r.headers.get("location") || "", robots: r.headers.get("x-robots-tag") || "", type: r.headers.get("content-type") || "", body: Buffer.from(await r.arrayBuffer()) };
  } catch (e) { return { code: 0, to: "", robots: "", type: "", body: Buffer.alloc(0), err: String((e.cause && e.cause.code) || e.message) }; }
}
export async function pool(items, fn, n = 6) { const q = [...items]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }

export function readPage(html, url) {
  const links = [], shut = /<\/a[\s>]/gi; let more = true;
  for (const t of readTags(html).tags) {
    const get = (k) => decode(t.has.get(k) || "").trim(), href = t.name === "a" ? get("href") : ""; if (!href) continue;
    shut.lastIndex = t.end; const e = more ? shut.exec(html) : null; more = !!e; const inside = e ? html.slice(t.end, e.index) : "";
    let u; try { u = new URL(href, url); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    links.push({ url: u, text: (words(inside) || attr((inside.match(/<img\b[^>]*>/i) || [""])[0], "alt")).slice(0, 140), nofollow: /\b(nofollow|ugc|sponsored)\b/i.test(get("rel")) });
  }
  const meta = (k, v) => { for (const m of html.matchAll(/<meta\b[^>]*>/gi)) if (attr(m[0], k).toLowerCase() === v) return attr(m[0], "content"); return ""; };
  return { title: words((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || ""), og: meta("property", "og:image"), generator: meta("name", "generator"), links };
}
// CSS and JS on the site's own address: every page loads them, so they are watched too
export function sharedFiles(html, domain, max = 6) {
  const out = [];
  for (const m of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    if (m[1].toLowerCase() === "link" && !/\bstylesheet\b/i.test(attr(m[0], "rel"))) continue;
    const src = attr(m[0], m[1].toLowerCase() === "link" ? "href" : "src"); if (!src) continue;
    let u; try { u = new URL(src, "https://" + domain + "/"); } catch { continue; }
    if (bare(u.hostname) === bare(domain) && /^\/[A-Za-z0-9._\/-]+\.(css|js)$/.test(u.pathname) && !out.includes(u.pathname)) out.push(u.pathname);
  }
  return out.slice(0, max);
}

// a path on this site, or null. at = the page the address was found on
const own = (domain, u, at = "/") => { try { const x = new URL(u, "https://" + domain + at); return bare(x.hostname) === bare(domain) ? x.pathname : null; } catch { return null; } };
export const gone = (code) => code === 404 || code === 410 || (code >= 300 && code < 400); // really not there, as opposed to a server having a bad moment
export async function readMap(domain, path, base) {
  let r, at = path; for (let i = 0; i < 5; i++) { r = await get(domain, at, base); const to = r.code >= 300 && r.code < 400 && r.to ? own(domain, r.to, at) : null; if (!to) break; at = to; }
  let b = r.body; if (b[0] === 0x1f && b[1] === 0x8b) try { b = gunzipSync(b, { maxOutputLength: 1e8 }); } catch {}
  const text = b.toString(), ok = r.code === 200 && /<(urlset|sitemapindex|loc)\b/.test(text);
  const left = !ok && r.code === 200 && at !== path; // it redirects to an ordinary page, so the sitemap is gone
  return { ok, code: left ? 301 : r.code, text, why: ok ? "" : left ? "redirects to " + at : r.code === 200 ? "is not a sitemap" : `answers ${r.code || r.err}` };
}

export async function crawl(domain, { sitemaps = [], max = 800, base } = {}) {
  const mine = (u) => own(domain, u), notes = [], bad = new Map(), paths = ["/"], read = new Map(), maps = [...sitemaps];
  if (!maps.length) {
    const rob = await get(domain, "/robots.txt", base);
    if (rob.code === 200) for (const m of rob.body.toString().matchAll(/^\s*sitemap:\s*(\S+)/gim)) maps.push(m[1]);
    maps.push("https://" + domain + "/sitemap.xml"); // robots.txt does not always name every sitemap
  }
  const tops = [...new Set(maps.map(mine))].filter(Boolean);
  while (maps.length) {
    const p = mine(maps.shift()); if (!p || read.has(p)) continue; const r = await readMap(domain, p, base); read.set(p, r); if (!r.ok) continue;
    const x = r.text, locs = [...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => ent(m[1]));
    if (x.includes("<sitemapindex")) maps.push(...locs); else for (const l of locs) { const q = mine(l); if (q && !paths.includes(q)) paths.push(q); }
  }
  const mapped = paths.length > 1; if (!mapped) notes.push("no sitemap found, so pages were found by following links from the home page");
  const pages = [], done = new Set(); let todo = paths;
  while (todo.length && done.size < max) {
    const now = todo.slice(0, max - done.size); todo = []; for (const p of now) done.add(p);
    await pool(now, async (p) => {
      const r = await get(domain, p, base);
      if (r.code !== 200) return void bad.set(p, r);
      if (!/html/i.test(r.type) && !/<html/i.test(r.body.toString().slice(0, 2000))) return;
      const d = readPage(r.body.toString(), "https://" + domain + p); pages.push({ path: p, code: 200, robots: r.robots, body: r.body, ...d });
      if (!mapped) for (const l of d.links) { const q = bare(l.url.hostname) === bare(domain) ? l.url.pathname : null; if (q && !done.has(q) && !todo.includes(q) && !/\.(?!html?$)[a-z0-9]{2,5}$/i.test(q)) todo.push(q); }
    });
  }
  if (todo.length || (mapped && paths.length > max)) notes.push(`stopped at ${max} pages; the free Cloudflare plan saves up to 1,000 copies a day`);
  pages.sort((a, b) => (a.path < b.path ? -1 : 1));
  const unread = sitemaps.map((m) => [m, mine(m)]).filter(([, p]) => !(read.get(p) || {}).ok).map(([m, p]) => m + " " + (p ? read.get(p).why : "is on another site"));
  return { pages, notes, bad, read, tops: tops.filter((p) => read.get(p).ok), unread };
}
