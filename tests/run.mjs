// Every check, side by side. node tests/run.mjs [name]   Needs Node 20+ and PHP on your computer.
import { spawn } from "node:child_process"; import path from "node:path"; import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), all = ["sim", "agent", "helper", "folder", "setup", "mailer", "report", "dates", "links", "visits"], want = process.argv.slice(2);
const r = await Promise.all((want.length ? want : all).map((n) => new Promise((ok) => { const p = spawn(process.execPath, ["--no-warnings", path.join(here, n + ".mjs")]); let o = ""; p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d)); p.on("close", (c) => { console.log(`${n}: ${o.trim()}`); ok([c, Number((o.match(/(\d+) passed/) || [])[1] || 0)]); }); })));
const bad = r.filter(([c]) => c !== 0).length; console.log(`\n${r.reduce((a, [, n]) => a + n, 0)} checks passed${bad ? ", " + bad + " files with failures" : ", none failed"}`); process.exit(bad ? 1 : 0);
