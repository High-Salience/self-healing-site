<?php
// Stand-in for a real web server: serves the pretend site and obeys the few .htaccess rules the tool relies on.
$root = $_SERVER['DOCUMENT_ROOT']; $p = rawurldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/'); $ht = (string) @file_get_contents("$root/.htaccess");
if (strpos($ht, 'BROKEN') !== false) { http_response_code(500); echo 'error'; return true; }
if (strpos($ht, 'HIDEALL') !== false) header('X-Robots-Tag: noindex');
preg_match_all('~^RewriteRule "(.+)" "(\S+)" \[R=301,L\]~m', $ht, $m, PREG_SET_ORDER); foreach ($m as $r) if (preg_match('~' . $r[1] . '~', ltrim($p, '/'))) { header("Location: $r[2]", true, 301); return true; }
if (preg_match('~/(src/|place\.php|selfheal-data)~', $p)) { http_response_code(403); return true; }
$f = $root . $p; if (is_dir($f)) $f = rtrim($f, '/') . (is_file("$f/index.php") ? '/index.php' : '/index.html'); elseif (!is_file($f) && is_file("$f.html")) $f .= '.html';
if (is_file($f)) { if (substr($f, -4) === '.php') { $_SERVER['SCRIPT_NAME'] = substr($f, strlen($root)); chdir(dirname($f)); require $f; return true; } $t = ['html' => 'text/html', 'css' => 'text/css', 'xml' => 'text/xml', 'svg' => 'image/svg+xml'][pathinfo($f, PATHINFO_EXTENSION)] ?? 'text/plain'; header("Content-Type: $t"); readfile($f); return true; }
if (preg_match_all('~^ErrorDocument 404 (\S+)~m', $ht, $m)) { $e = $root . end($m[1]); if (substr($e, -4) === '.php') { require $e; return true; } }
http_response_code(404); echo 'plain not found'; return true;
