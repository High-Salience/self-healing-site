<?php
// The 5-minute check. Your hosting's cron job runs this file.
if (PHP_SAPI !== 'cli' && PHP_SAPI !== 'cgi-fcgi' || isset($_SERVER['REMOTE_ADDR'])) { http_response_code(404); exit; }
@set_time_limit(240);
const SH = 1; foreach (['core', 'rules', 'check', 'links'] as $f) require __DIR__ . "/src/$f.php";
if (!data_dir() || !load('approved')) { echo "Not set up yet. Open the tool in your browser first.\n"; exit(1); }
try { echo date('Y-m-d H:i:s') . ' ' . locked(0, 'run_check') . "\n"; }
catch (Trouble $e) { echo date('Y-m-d H:i:s') . ' ' . $e->getMessage() . "\n"; exit(1); }
try { links_run(); } catch (Trouble $e) { echo 'Backlinks: ' . $e->getMessage() . "\n"; } // tried again in five minutes
