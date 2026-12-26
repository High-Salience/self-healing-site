<?php
// Stand-in for other people's sites: page "x" is the file x.html, and x.json can set its status code, headers and redirect.
$f = $_SERVER['DOCUMENT_ROOT'] . '/' . basename(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH)); $o = is_file("$f.json") ? json_decode(file_get_contents("$f.json"), true) : [];
file_put_contents($_SERVER['DOCUMENT_ROOT'] . '/seen.log', json_encode(getallheaders()) . "\n", FILE_APPEND);
http_response_code($o['code'] ?? (is_file("$f.html") ? 200 : 404)); foreach ($o['headers'] ?? [] as $h) header($h, true, $o['code'] ?? 200);
if (is_file("$f.html")) readfile("$f.html"); return true;
