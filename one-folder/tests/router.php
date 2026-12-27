<?php
// Stand-in for a real web server: serves the pretend site and obeys the few .htaccess rules the tool relies on.
$root = $_SERVER['DOCUMENT_ROOT']; $p = rawurldecode(parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/'); $ht = (string) @file_get_contents("$root/.htaccess");
$tool = strpos($p, '/selfheal/') === 0; $f = dirname($root) . '/outage'; // the number in this file is how many more answers are errors
if (!$tool && is_file($f) && ($n = (int) file_get_contents($f)) > 0) { file_put_contents($f, $n - 1); http_response_code(500); echo 'down'; return true; }
$f = dirname($root) . '/vhost'; if (!$tool && is_file($f)) { if (strpos($p, '/cgi-sys/') === 0) { echo 'default web page'; return true; } header('Location: ' . trim((string) file_get_contents($f)), true, 302); return true; } // the hosting shows something else in place of the site
$f = dirname($root) . '/status'; if (!$tool && is_file($f)) { http_response_code((int) file_get_contents($f)); echo 'no'; return true; } // the server turns everybody away
if (!$tool && strpos($ht, 'PASSWORD') !== false) { http_response_code(401); echo 'password'; return true; }
if (!$tool && strpos($ht, 'BREADHID') !== false && $p === '/bread') header('X-Robots-Tag: noindex');
if (!$tool && $p !== '/' && preg_match('~DEEP (\S+)~', $ht, $m)) { header("Location: $m[1]", true, 302); return true; }
if (!$tool && strpos($ht, "GONE $p\n") !== false) { http_response_code(410); echo 'gone'; return true; }
if (!$tool && strpos($ht, 'CLEANURL') !== false && substr($p, -5) === '.html') { header('Location: ' . substr($p, 0, -5), true, 301); return true; }
if (!$tool && strpos($ht, 'ROOTINDEX') !== false && $p === '/') { header('Location: /index.html', true, 302); return true; }
if (!$tool && strpos($ht, 'NOCLEAN') !== false && $p !== '/' && !is_file($root . $p) && !is_dir($root . $p)) { http_response_code(404); echo 'nf'; return true; }
if (!$tool && preg_match('~OTHERPORT (\d+)~', $ht, $m) && $_SERVER['SERVER_PORT'] !== $m[1]) { header("Location: http://127.0.0.1:$m[1]$p", true, 301); return true; }
if (!$tool && preg_match('~SENDTO (\S+)~', $ht, $m)) { header("Location: $m[1]", true, 302); return true; }
if (strpos($ht, 'TWOHEAD') !== false) { header('X-Robots-Tag: noindex'); header('X-Robots-Tag: noarchive', false); }
if (strpos($ht, 'BROKEN') !== false) { http_response_code(500); echo 'error'; return true; }
if (strpos($ht, 'HIDEALL') !== false) header('X-Robots-Tag: noindex');
preg_match_all('~^RewriteRule "(.+)" "(\S+)" \[R=301,L\]~m', $ht, $m, PREG_SET_ORDER); foreach ($m as $r) if (preg_match('~' . $r[1] . '~', ltrim($p, '/'))) { header("Location: $r[2]", true, 301); return true; }
if (preg_match('~/(src/|place\.php|selfheal-data)~', $p)) { http_response_code(403); return true; }
$f = $root . $p; if (is_dir($f)) $f = rtrim($f, '/') . (is_file("$f/index.php") ? '/index.php' : '/index.html'); elseif (!is_file($f) && is_file("$f.html")) $f .= '.html';
if (is_file($f)) { if (substr($f, -4) === '.php') { $_SERVER['SCRIPT_NAME'] = substr($f, strlen($root)); chdir(dirname($f)); require $f; return true; } $t = ['html' => 'text/html', 'css' => 'text/css', 'xml' => 'text/xml', 'svg' => 'image/svg+xml'][pathinfo($f, PATHINFO_EXTENSION)] ?? 'text/plain'; header("Content-Type: $t"); readfile($f); return true; }
if (preg_match_all('~^ErrorDocument 404 (\S+)~m', $ht, $m)) { $e = $root . end($m[1]); if (substr($e, -4) === '.php') { require $e; return true; } }
http_response_code(404); echo 'plain not found'; return true;
