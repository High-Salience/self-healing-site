// Stands in for host/agent.php in the tests that keep the site in memory. The real one is tested in agent.mjs.
import { createHash, createHmac } from "node:crypto"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import http from "node:http"; import { spawn } from "node:child_process"; import { fileURLToPath } from "node:url";
export const sha = (s) => createHash("sha256").update(s).digest("hex");
export const agentToken = (secret, domain) => createHmac("sha256", secret).update(domain).digest("hex");
// files: name -> text. serve(path) -> [code, Location]. Returns what it did.
export async function helper({ call, domain, secret, files, backups, serve, refuse }) {
  let done = [], watch = []; const did = [];
  for (let round = 0; round < 4; round++) {
    const body = { domain, ht: Buffer.from(files[".htaccess"] || "").toString("base64"), files: Object.fromEntries(watch.map((f) => [f, files[f] === undefined ? null : sha(files[f])])), done };
    const r = await call("/api/agent", { method: "POST", headers: { Authorization: "Bearer " + agentToken(secret, domain) }, body: JSON.stringify(body) }), a = await r.json();
    if (r.status !== 200) throw new Error("helper refused: " + r.status);
    const news = JSON.stringify(a.watch) !== JSON.stringify(watch); watch = a.watch; done = [];
    for (const j of a.jobs) {
      const next = Buffer.from(j.body, "base64").toString(), old = files[j.rel]; let ok = true, msg = "put back";
      if (sha(next) !== j.sha) [ok, msg] = [false, "the copy did not arrive whole"];
      else if (refuse) [ok, msg] = [false, "could not write the file"];
      else if (old === next) { done.push({ id: j.id, ok: true, msg: "already in place", was: "same" }); did.push(j.rel + ": already in place"); continue; }
      else if (j.base && sha(old || "") !== j.base) [ok, msg] = [false, "the server rules changed in the meantime"];
      else {
        if (old !== undefined) backups[Date.now() + "-" + Object.keys(backups).length + "__" + j.rel.replaceAll("/", "__")] = old;
        files[j.rel] = next;
        if (j.rel === ".htaccess") {
          const [home] = serve("/"), [c, to] = j.test ? serve(j.test.from) : [0, ""], right = j.test && c === 301 && to === `https://${domain}${j.test.to}`;
          if (home !== 200 || (j.test && (j.test.gone ? right : !right))) { files[j.rel] = old; [ok, msg] = [false, "it didn't pass its test, so the old rules went straight back"]; }
        }
      }
      done.push({ id: j.id, ok, msg, was: old === undefined ? "missing" : "changed" }); did.push(j.rel + ": " + msg);
    }
    if (!done.length && !news) break;
  }
  return did;
}

// node tests/run.mjs helper: the real host/agent.php when a test of new server rules goes wrong halfway.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let pass = 0, fail = 0; const ok = (n, v, x) => { v ? pass++ : fail++; if (!v) console.log("FAIL", n, JSON.stringify(x ?? "").slice(0, 900)); };
  const agentPhp = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), "host", "agent.php"), T = fs.mkdtempSync(path.join(os.tmpdir(), "sh-")), fwd = (p) => p.replace(/\\/g, "/");
  const web = path.join(T, "web"), priv = path.join(T, "priv"), H = path.join(web, ".htaccess"), tmp = H + ".sbtmp", mark = path.join(priv, "rules-test.json"); fs.mkdirSync(web); fs.mkdirSync(priv); fs.writeFileSync(path.join(web, "index.html"), "home");
  let jobs = [], told = [], onBad = null, n = 0; const ht = () => (fs.existsSync(H) ? fs.readFileSync(H, "utf8") : null);
  const srv = http.createServer(async (q, r) => {
    let b = ""; for await (const c of q) b += c;
    if (q.url === "/api/agent") { told.push(...JSON.parse(b).done); return r.end(JSON.stringify({ ok: true, watch: ["index.html"], jobs: jobs.filter((j) => !told.some((d) => d.id === j.id)) })); }
    const bad = (ht() || "").includes("BROKEN"); if (bad && onBad) { const f = onBad; onBad = null; await f(); } r.writeHead(bad ? 500 : 200); r.end("x");
  }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r)); const B = `http://127.0.0.1:${srv.address().port}`;
  fs.writeFileSync(path.join(priv, "agent-config.php"), `<?php return ['board'=>'${B}','token'=>'k','domain'=>'t.example','docroot'=>'${fwd(web)}','base'=>'${B}','backups'=>'${fwd(T)}/bak','pause'=>0];`);
  let child; const agent = () => new Promise((res) => { child = spawn("php", [agentPhp], { env: { ...process.env, SH_DIR: priv } }); let o = ""; child.stdout.on("data", (d) => (o += d)); child.stderr.on("data", (d) => (o += d)); child.on("close", () => res(o)); });
  const order = (body) => { told = []; jobs = [{ id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`, rel: ".htaccess", sha: sha(body), body: Buffer.from(body).toString("base64") }]; };
  const kill = () => new Promise((r) => { child.once("close", r); child.kill("SIGKILL"); }), only = (rx) => told.length === 1 && told[0].ok === false && rx.test(told[0].msg);

  fs.writeFileSync(H, "GOOD"); order("BROKEN"); onBad = kill; await agent(); ok("cut short: new rules are live", ht() === "BROKEN"); let o = await agent();
  ok("next run puts the old rules back and says it failed", ht() === "GOOD" && only(/put the old rules back/) && !fs.existsSync(mark), [ht(), told, o]);
  order("BROKEN"); onBad = kill; await agent(); fs.writeFileSync(H, "MINE"); o = await agent(); ok("rules someone changed since are left alone, and it says so", ht() === "MINE" && only(/changed since, so it was left alone/) && !fs.existsSync(mark), [ht(), told, o]);
  fs.rmSync(H); order("BROKEN"); onBad = kill; await agent(); o = await agent(); ok("no rules before the test: none after it", ht() === null && only(/put the old rules back/), [ht(), told, o]);
  fs.writeFileSync(H, "GOOD"); order("BROKEN"); onBad = () => fs.mkdirSync(tmp); o = await agent(); ok("no room for a second copy: old rules written straight over the new", ht() === "GOOD" && only(/went straight back/) && !fs.existsSync(mark), [ht(), told, o]); fs.rmdirSync(tmp);
  order("BROKEN"); onBad = () => { fs.mkdirSync(tmp); fs.chmodSync(H, 0o444); }; o = await agent();
  if (ht() === "BROKEN") ok("old rules can't go back: it says so, in time for the board's 200 characters", only(/could NOT be put back/) && told[0].msg.slice(0, 200).includes("by hand") && fs.existsSync(mark), [told, o]);
  fs.rmdirSync(tmp); fs.chmodSync(H, 0o644); told = []; o = await agent(); ok("and the next run gets them back, telling the board once", ht() === "GOOD" && !told.length && !fs.existsSync(mark), [ht(), told, o]);
  order("BETTER"); await agent(); ok("rules that pass stay, nothing left behind", ht() === "BETTER" && told[0].ok && !fs.existsSync(mark), told); told = []; o = await agent(); ok("and stay on the next run", ht() === "BETTER" && o === "", o);
  srv.close(); srv.closeAllConnections(); fs.rmSync(T, { recursive: true, force: true }); console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
}
