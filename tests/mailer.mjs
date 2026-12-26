// Tests host/mailer.php and host/log404.php against a fake board on this PC. Sends no email.
import http from "node:http"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), dir = fs.mkdtempSync(path.join(os.tmpdir(), "sh-"));
let pass = 0, fail = 0; const ok = (n, v, x) => { v ? pass++ : fail++; if (!v) console.log("FAIL", n, x ?? ""); };
let state = null, got = [], up = true;
const srv = http.createServer(async (q, r) => { let b = ""; for await (const c of q) b += c; if (!up || q.headers.authorization !== "Bearer k") { r.writeHead(500); return r.end(); } if (q.url === "/api/404") { got.push(JSON.parse(b)); return r.end('{"ok":true}'); } r.end(JSON.stringify(state)); }).listen(0);
await new Promise((r) => srv.once("listening", r)); const port = srv.address().port;
for (const f of ["mailer.php", "log404.php"]) fs.copyFileSync(path.join(root, "host", f), path.join(dir, f)); fs.mkdirSync(path.join(dir, "404"));
fs.writeFileSync(path.join(dir, "config.php"), `<?php return ['board'=>'http://127.0.0.1:${port}','token'=>'k','to'=>'x@example.com','from'=>'y@example.com','dry'=>true,'timezone'=>'America/Denver'];`);
const php = (args, env = {}) => new Promise((res) => { const p = spawn("php", args, { env: { ...process.env, ...env } }); let o = ""; p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d)); p.on("close", () => res(o)); });
const T0 = Date.parse("2026-12-24T12:00:00Z") / 1000; // 5 AM Mountain
const at = (m, last = 5) => { state && state.sites.forEach((s) => (s.last_run = new Date((T0 + m * 60 - last * 60) * 1000).toISOString())); return php([path.join(dir, "mailer.php")], { SH_NOW: String(T0 + m * 60) }); };
const A = (n, urgent, msg) => ({ n, urgent, msg });
state = { sites: [{ domain: "a.example", alerts: [] }] };
ok("quiet when nothing is new", (await at(0)).trim() === "", "");
state.sites[0].alerts = [A(1, true, "a.example/x: New script"), A(2, false, "ordinary change")];
let o = await at(10); ok("urgent goes out at once, ordinary one waits", o.includes("DRY a.example/x: New script") && !o.includes("ordinary"), o);
ok("never twice", (await at(20)).trim() === ""); o = await at(190); ok("morning summary at 8 AM Mountain", o.includes("1 thing to know this morning") && o.includes("ordinary change"), o); ok("one summary a day", (await at(200)).trim() === "");
state.sites[0].alerts = [A(3, true, "Evil\r\nBcc: z@example.com")]; o = await at(210); ok("no header injection", /DRY Evil +Bcc: z@example.com \|/.test(o), o);
o = await at(300, 90); await at(310, 100); o = await at(320, 110); ok("old check time means stopped, third time", /STOPPED/.test(o) && /110 minutes ago/.test(o), o); ok("stopped said once", (await at(330, 120)).trim() === ""); ok("says when it runs again", /running again/.test(await at(340)));
up = false; await at(350); await at(360); ok("no answer means stopped", /STOPPED/.test(await at(370))); up = true; await at(380);
const hit = (uri, o2 = {}) => php(["-r", `$_SERVER=array_merge($_SERVER,json_decode(getenv('S'),true)); include '${dir.replace(/\\/g, "/")}/log404.php';`], { S: JSON.stringify({ REQUEST_METHOD: "GET", HTTP_HOST: "www.a.example", REQUEST_URI: uri, HTTP_USER_AGENT: "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari", ...o2 }) });
const outs = await Promise.all([hit("/old-page?email=me@x.com"), hit("/old-page", { HTTP_REFERER: "https://www.blog.example/post?x=1" }), hit("/wp-login.php"), hit("/x", { HTTP_USER_AGENT: "Googlebot/2.1 (+http://www.google.com/bot.html)" }), hit("/<b>"), hit("/y", { HTTP_X_SELF_HEALING: "1" }), hit("/z", { HTTP_HOST: "../../etc" })]);
ok("logger prints nothing", outs.every((x) => x === ""), outs); const log = fs.readFileSync(path.join(dir, "404", "a.example.log"), "utf8"); ok("logger keeps real visits only, no query", log.trim().split("\n").length === 2 && !log.includes("email") && log.includes("blog.example/post"), log);
up = false; await at(390); up = true; await at(400); ok("404 counts survive a failed hand-in", got.length === 1 && got[0].rows[0].n === 2 && got[0].rows[0].refs["blog.example/post"] === 1 && got[0].domain === "a.example", JSON.stringify(got)); ok("log cleared after", !fs.readdirSync(path.join(dir, "404")).some((f) => /log$|sending$/.test(f)));
srv.close(); fs.rmSync(dir, { recursive: true, force: true }); console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
