# For AI coding tools

To install this for someone, follow [SETUP-WITH-AI.md](SETUP-WITH-AI.md) from top to bottom.

- Never print, paste or commit anything from `my/`. It holds keys and the board password.
- `worker/` runs on Cloudflare, `host/` runs on the site's server, `tools/board.mjs` sets both up.
- After changing code, run `node tests/run.mjs`. Every check must pass.
