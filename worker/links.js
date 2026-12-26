// Links to you: checks pages on other people's sites that link to one of your sites.
// Used by the Worker and by tools/board.mjs, so both read a page the same way.
import { blocksIndex } from "./lib.js";

const HOUR = 3600000;
export const UA = "Mozilla/5.0 (compatible; SelfHealingSite/2.0; +https://github.com/High-Salience/self-healing-site)";
const unent = (s) => s.replace(/&amp;|&#0?38;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#x2f;|&#0?47;/gi, "/").replace(/&nbsp;/g, " ");
const attr = (tag, name) => {
  const m = tag.match(new RegExp("[\\s\"']" + name + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))", "i"));
  return m ? unent(m[1] ?? m[2] ?? m[3] ?? "").trim() : null;
};
export const hostOf = (u) => ((String(u).match(/^(?:https?:)?\/\/([^/?#:]+)/i) || [])[1] || "").toLowerCase().replace(/^www\./, "");
// one spelling for the same address: no scheme, www, query, fragment or last slash
export const plain = (u) => { const m = String(u).match(/^(?:https?:)?\/\/([^/?#]+)([^?#]*)/i); return m ? (m[1].toLowerCase().replace(/^www\./, "") + m[2]).replace(/\/+$/, "") : ""; };

// every link in the page to one of your domains
export function linksTo(html, hosts) {
  html = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|template)\b[\s\S]*?<\/\1\s*>/gi, "");
  const low = html.toLowerCase(), seen = new Set(), out = [];
  for (const h of hosts) for (let i = low.indexOf(h); i >= 0; i = low.indexOf(h, i + h.length)) {
    const a = low.lastIndexOf("<a", i);
    if (a < 0 || seen.has(a) || !/\s/.test(low[a + 2] || "")) continue;
    const end = low.indexOf(">", i);
    if (end < 0 || end - a > 4000) continue;
    const tag = html.slice(a, end + 1), href = attr(tag, "href") || "";
    if (!hosts.includes(hostOf(href))) continue;
    seen.add(a);
    const close = low.indexOf("</a", end);
    const inner = close < 0 ? "" : html.slice(end + 1, Math.min(close, end + 3000));
    const text = unent(inner.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim() || (/<img\b/i.test(inner) ? "(image)" : "");
    out.push({ to: href, nf: /\b(nofollow|ugc|sponsored)\b/i.test(attr(tag, "rel") || ""), text: text.slice(0, 120) });
  }
  return out;
}

const WALL = /just a moment\.\.\.|cf-chl-|challenge-platform\/h\/|sgcaptcha|px-captcha|_incapsula_|datadome|verify (?:that )?you are (?:a )?human|enable javascript and cookies|access denied|pardon our interruption/i;
const robotsOf = (html) => [...html.slice(0, 400000).matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]).filter((t) => /^(robots|googlebot)$/i.test(attr(t, "name") || "")).map((t) => attr(t, "content") || "").join(" ");

// what the page looks like right now: { s: ok | gone | down | blocked, code, links, ni, note }
export async function readBacklink(link, domain, hosts, get = fetch) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await get(link.url, { redirect: "follow", signal: ctl.signal, headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9" } });
    const end = r.url || link.url, code = r.status;
    if (link.group === "redirect") {
      if (r.body) await r.body.cancel();
      if (hostOf(end) === domain) return { s: "ok", code, links: [{ to: end, nf: false, text: "" }], ni: false };
      if ([401, 403, 429, 503].includes(code)) return { s: "blocked", code };
      return code >= 400 ? { s: "down", code } : { s: "gone", code, links: [], end };
    }
    if ([401, 403, 406, 429, 451, 503, 520, 525, 999].includes(code)) { if (r.body) await r.body.cancel(); return { s: "blocked", code }; }
    if (code >= 400) { if (r.body) await r.body.cancel(); return { s: "down", code }; }
    const buf = await r.arrayBuffer();
    const html = new TextDecoder().decode(buf.byteLength > 3000000 ? buf.slice(0, 3000000) : buf);
    if (/\/cgi-sys\/suspendedpage/i.test(end) || /<title>\s*(account|site|website) (has been )?suspended/i.test(html)) return { s: "down", code, err: "the site's hosting is suspended" };
    const links = linksTo(html, hosts), robots = robotsOf(html) + " " + (r.headers.get("X-Robots-Tag") || "");
    if (!links.length && (code === 202 || html.length < 1500 || (WALL.test(html) && html.length < 60000) || buf.byteLength > 3000000)) return { s: "blocked", code };
    if (/\bnofollow\b|\bnone\b/i.test(robots)) for (const l of links) l.nf = true;
    return { s: links.length ? "ok" : "gone", code, links: links.slice(0, 40), ni: blocksIndex(robots), end: plain(end) === plain(link.url) ? "" : end };
  } catch (e) {
    return { s: "down", code: 0, err: e && e.name === "AbortError" ? "timed out" : "no answer" };
  } finally { clearTimeout(timer); }
}

// the link on the page closest to the one we recorded
export function pick(links, want) {
  const score = (l) => (plain(l.to) === plain(want.to) ? 4 : 0) + (l.text === want.text ? 2 : 0) + (l.nf ? 0 : 1);
  return [...links].sort((a, b) => score(b) - score(a))[0] || null;
}

// what is wrong, compared with how the link looked when we recorded it
export function verdict(link, res) {
  if (res.s === "blocked") return { k: "blocked", why: "the site won't let the board in (" + res.code + ")" };
  if (res.s === "down") return { k: "down", why: /suspended/.test(res.err || "") ? res.err : res.code ? "the page gives error " + res.code : "the page doesn't open (" + (res.err || "no answer") + ")" };
  if (res.s === "gone") return { k: "gone", why: link.group === "redirect" ? "it no longer sends visitors to you" + (res.end ? ", it goes to " + res.end : "") : "the link is gone from the page" };
  const l = pick(res.links, link.want), seen = { to: l.to, nf: l.nf, ni: res.ni, text: l.text };
  if (res.ni && !link.want.ni && !link.want.any) return { k: "noindex", why: "the page now tells Google not to index it", seen };
  if (link.group !== "redirect" && !link.want.any && plain(l.to) !== plain(link.want.to)) return { k: "moved", why: "the link now goes to " + l.to, seen };
  if (l.nf && !link.want.nf && !link.want.any) return { k: "nofollow", why: "the link was switched to nofollow", seen };
  return { k: "ok", why: "", seen };
}

// Fold one reading into the record. Returns "lost", "back" or "" so the caller can log and email it.
// A problem counts after 3 readings in a row an hour apart; a page that is down gets half a day first.
export function fold(prev, v, now) {
  const t = new Date(now).toISOString(), p = prev || {};
  if (v.k === "blocked") return { rec: { ...p, k: p.told ? p.k : "blocked", why: p.told ? p.why : v.why, f: p.told ? p.f : 0, t, b: (p.b || 0) + 1, next: now + 24 * HOUR }, event: "" };
  if (v.k === "ok") return { rec: { k: "ok", t, ok: t, f: 0, next: now + 23 * HOUR, seen: v.seen }, event: p.told ? "back" : "" };
  const same = p.bad === v.k;
  const rec = { ok: p.ok, k: v.k, bad: v.k, why: v.why, t, f: same ? (p.f || 0) + 1 : 1, since: same ? p.since : t, seen: v.seen, told: same ? p.told : 0, next: now + 55 * 60000 };
  let event = "";
  if (!rec.told && rec.f >= 3 && (v.k !== "down" || now - Date.parse(rec.since) >= 12 * HOUR)) { rec.told = 1; event = "lost"; }
  if (rec.told) rec.next = now + 23 * HOUR;
  return { rec, event };
}
