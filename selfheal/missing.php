<?php
// The server shows this for an address that doesn't exist: it notes the address, then shows the site's own 404 page.
http_response_code(404);
header('X-Self-Heal: noted'); header('Content-Type: text/html; charset=UTF-8');
include __DIR__ . '/src/seen404.php';
$f = getenv('SELFHEAL_PLACE') ?: __DIR__ . '/place.php'; $d = is_file($f) ? require $f : ''; $s = is_string($d) && is_file("$d/settings.json") ? json_decode((string) file_get_contents("$d/settings.json"), true) : [];
$p = !empty($s['page404']) && preg_match('~^[^.][^\0]*\.html?$~i', $s['page404']) && strpos($s['page404'], '..') === false ? $s['root'] . '/' . $s['page404'] : '';
if ($p !== '' && is_file($p)) { readfile($p); exit; }
echo '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page not found</title><body style="font:18px/1.6 system-ui,sans-serif;max-width:34em;margin:15vh auto;padding:0 20px"><h1>Page not found</h1><p>This page doesn\'t exist or has moved. <a href="/">Go to the home page</a>.</p></body></html>';
