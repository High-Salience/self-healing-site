// Every test, side by side. Run: node tests/all.mjs   With curl or other PHP settings: PHPX="-d extension=curl" node tests/all.mjs
import { spawn } from 'node:child_process'; import path from 'node:path'; import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url)), at = Date.now(), base = 11000 + (process.pid % 90) * 400; let bad = 0
const F = ['1', '1b', '2', '2b', '3', '4', '4b', '5', '6', '6b', '7', '8', '8b', '19'], R = ['seen', 'calm', 'twin', 'stop', 'big', 'young', 'panel', 'ignored', 'spare', 'reader']
const O = ['edit', 'back', 'moved', 'kept', 'samepage', 'away', 'lost']
const H = ['vhost', 'strange', 'bulk', 'deep', 'accept', 'outside'], H2 = ['undo', 'closed', 'password', 'firstrules', 'https', 'clean', 'restructure', 'phppage']
const parts = [['run.mjs'], ['fixes.mjs', ...F], ['fixes.mjs', '-', ...F], ['review.mjs', ...R], ['review.mjs', '-', ...R], ['outage.mjs', ...O], ['outage.mjs', '-', ...O], ['hijack.mjs', ...H], ['hijack.mjs', ...H2], ['hijack.mjs', '-', ...H, ...H2]]
await Promise.all(parts.map((p, i) => new Promise(r => { let o = ''; const t = Date.now(), k = spawn(process.execPath, [path.join(here, p[0]), ...p.slice(1)], { env: { ...process.env, PORT: String(base + i * 80) } }); k.stdout.on('data', d => o += d); k.stderr.on('data', d => o += d); k.on('close', c => { if (c) bad++; console.log(`${p[0]}${p[1] ? (p[1] === '-' ? ' (second half)' : ' (first half)') : ''}: ${o.trim()} (${Math.round((Date.now() - t) / 1000)} s)`); r() }) })))
console.log(`${bad ? 'FAILED' : 'All passed'} in ${Math.round((Date.now() - at) / 1000)} seconds`); process.exit(bad ? 1 : 0)
