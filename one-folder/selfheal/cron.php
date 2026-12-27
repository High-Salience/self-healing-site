<?php
// The 5-minute check. Your hosting's cron job runs this file.
if (PHP_SAPI !== 'cli' && PHP_SAPI !== 'cgi-fcgi' || isset($_SERVER['REMOTE_ADDR'])) { http_response_code(404); exit; }
@set_time_limit(240);
const SH = 1; foreach (['core', 'rules', 'check', 'actions', 'links'] as $f) require __DIR__ . "/src/$f.php";
if (!function_exists('gzencode')) { echo "This PHP has no zlib, and the saved copies need it. Switch zlib on for the PHP your cron job uses.\n"; if (data_dir()) cry('The PHP your cron job uses has no zlib, and the saved copies need it. Switch zlib on in your hosting panel.'); exit(1); }
register_shutdown_function(static function () { // out of memory or time: PHP ends the check without a word
    $e = error_get_last(); if ($e && in_array($e['type'], [E_ERROR, E_CORE_ERROR, E_COMPILE_ERROR], true) && data_dir()) cry('PHP ended the check: ' . strtok($e['message'], "\n") . '.');
});
$say = static function ($m) { echo date('Y-m-d H:i:s') . " $m\n"; };
try {
    if (!data_dir() || !load('approved')) { echo "Not set up yet. Open the tool in your browser first.\n"; exit(1); }
    $say(locked(0, 'run_check'));
} catch (Busy $e) { $say($e->getMessage()); exit(1);
} catch (Trouble $e) { cry($e->getMessage()); $say($e->getMessage()); exit(1);
} catch (\Throwable $e) { $m = 'The check ran into an error: ' . $e->getMessage() . ' (' . basename($e->getFile()) . ' line ' . $e->getLine() . ').'; cry($m); $say($m); exit(1); }
try { links_run(); calm_again(); } catch (Busy $e) { echo 'Backlinks: ' . $e->getMessage() . "\n"; } catch (Trouble $e) { cry($e->getMessage(), 'The backlink check has stopped.'); echo 'Backlinks: ' . $e->getMessage() . "\n"; } // tried again in five minutes
