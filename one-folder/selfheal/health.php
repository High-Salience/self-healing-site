<?php
// For a free outside uptime checker: says "ok" while the 5-minute checks run, and answers with an error when they stop.
const SH = 1; require __DIR__ . '/src/core.php';
header('Content-Type: text/plain'); header('Cache-Control: no-store');
try { $ok = data_dir() && state()['beat'] > time() - 1800; } catch (Trouble $e) { $ok = false; } http_response_code($ok ? 200 : 503); echo $ok ? 'ok' : 'checks have stopped';
