<?php
// Files, storage and the web. Everything the tool keeps lives in one data folder, outside the public folder when the host allows it.
if (!defined('SH')) { http_response_code(404); exit; }
@ini_set('memory_limit', '512M');

const SH_TEXT = ['html', 'htm', 'css', 'js', 'txt', 'xml', 'json', 'php', 'webmanifest', 'htaccess'];
const SH_MEDIA = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'avif', 'woff', 'woff2'];
const SH_MAXFILE = 5242880;   // bigger files are not copied
const SH_MAXFILES = 20000;

class Trouble extends Exception {} // a message the owner can read

function brand($k) { static $b; if (!$b) $b = require __DIR__ . '/brand.php'; return $b[$k]; }
function tool_dir() { return str_replace('\\', '/', dirname(__DIR__)); }
function place_file() { return getenv('SELFHEAL_PLACE') ?: tool_dir() . '/place.php'; }
function data_dir() {
    static $d; if ($d) return $d;
    $f = place_file(); if (!is_file($f)) return null;
    $p = require $f; return is_string($p) && is_dir($p) ? $d = rtrim($p, '/') : null;
}
function put_file($f, $s, $mode = null) { // whole file or nothing
    $t = $f . '.shtmp' . getmypid();
    if (@file_put_contents($t, $s) !== strlen($s)) { @unlink($t); return false; }
    if ($mode !== null) @chmod($t, $mode);
    if (@rename($t, $f)) { clearstatcache(); return true; }
    @unlink($t); return false;
}
function load($name, $def = []) { $f = data_dir() . "/$name.json"; $j = is_file($f) ? json_decode((string) file_get_contents($f), true) : null; return is_array($j) ? $j : $def; }
function save($name, $v) { if (!put_file(data_dir() . "/$name.json", json_encode($v, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE), 0600)) throw new Trouble('The data folder can\'t be written to. Is the disk full?'); }
function settings() { return load('settings') + ['root' => '', 'base' => '', 'email' => '', 'heal' => true, 'media' => true, 'skip' => [], 'feed' => [], 'map' => true, 'webcheck' => true]; }
function state() { return load('state') + ['held' => [], 'miss' => [], 'log' => [], 'alerts' => [], 'undo' => [], 'dead' => [], 'hide' => [], 'bad' => [], 'heals' => [], 'beat' => 0, 'pause' => 0, 'turn' => 0, 'map' => [], 'digest' => '', 'web' => '']; }
// One job at a time: the 5-minute check and a pressed button never write together.
function locked($wait, $fn) {
    $h = fopen(data_dir() . '/lock', 'c');
    for ($i = 0; !flock($h, LOCK_EX | LOCK_NB); $i++) { if ($i >= $wait * 5) { fclose($h); throw new Trouble('A check is running right now. Try again in a minute.'); } usleep(200000); }
    try { return $fn(); } finally { flock($h, LOCK_UN); fclose($h); }
}

// ---- saved copies: each version of a file is stored once, under its checksum ----
function blob_file($sha) { return data_dir() . '/copies/' . substr($sha, 0, 2) . '/' . $sha . '.gz'; }
function blob_put($s) {
    $sha = hash('sha256', $s); $f = blob_file($sha);
    if (!is_file($f)) { if (!is_dir(dirname($f))) @mkdir(dirname($f), 0700, true); if (!put_file($f, gzencode($s, 6), 0600)) throw new Trouble('A safety copy could not be saved, so nothing was changed. Is the disk full?'); }
    return $sha;
}
function blob_get($sha) {
    $z = is_string($sha) && preg_match('~^[0-9a-f]{64}$~', $sha) && is_file(blob_file($sha)) ? file_get_contents(blob_file($sha)) : false;
    $s = is_string($z) ? @gzdecode($z) : false;
    return is_string($s) && hash('sha256', $s) === $sha ? $s : null;
}
function blobs_tidy($man, $st) { // copies nothing points to any more, older than 30 days
    $keep = [];
    foreach ($man as $m) $keep[$m['sha']] = 1;
    foreach ($st['held'] as $h) $keep[$h['sha'] ?? ''] = 1;
    foreach ($st['undo'] as $u) { $keep[$u['before'] ?? ''] = 1; $keep[$u['after'] ?? ''] = 1; $keep[$u['man']['sha'] ?? ''] = 1; }
    foreach (glob(data_dir() . '/copies/*/*.gz') ?: [] as $f) if (!isset($keep[basename($f, '.gz')]) && filemtime($f) < time() - 30 * 86400) @unlink($f);
}

// ---- the site's own folder ----
function ext($rel) { return $rel === '.htaccess' || substr($rel, -10) === '/.htaccess' ? 'htaccess' : strtolower(pathinfo($rel, PATHINFO_EXTENSION)); }
function is_page($rel) { return in_array(ext($rel), ['html', 'htm'], true); }
function is_code($rel) { return ext($rel) === 'php'; }
function wild($pats, $rel) { foreach ($pats as $p) { $p = ltrim(trim($p), '/'); if ($p === '') continue; if ($p === $rel || strpos($rel, rtrim($p, '/*') . '/') === 0 || (substr($p, -1) === '*' && strpos($rel, substr($p, 0, -1)) === 0)) return true; } return false; }
function scan($s, $cache = [], $full = false) { // rel => [size, time, sha]
    $root = $s['root']; $ext = array_flip($s['media'] ? array_merge(SH_TEXT, SH_MEDIA) : SH_TEXT);
    $own = strpos(tool_dir() . '/', $root . '/') === 0 ? substr(tool_dir(), strlen($root) + 1) : ''; $data = str_replace('\\', '/', (string) realpath((string) data_dir()));
    $seen = (int) @filemtime(data_dir() . '/scan.json') - 2; // a file saved in the same second as the last look may have changed again
    $out = []; $stack = [''];
    while ($stack) {
        $d = array_pop($stack);
        $l = @scandir($root . '/' . $d); if ($l === false) { if ($d === '') throw new Trouble('The site folder can\'t be read.'); continue; }
        foreach ($l as $f) {
            if ($f === '.' || $f === '..' || strpos($f, '.shtmp') !== false) continue;
            $rel = $d . $f; $full_path = "$root/$rel";
            if (is_link($full_path)) continue;
            if (is_dir($full_path)) {
                if ($f[0] === '.' || in_array($rel, ['cgi-bin', $own], true) || $f === 'node_modules' || str_replace('\\', '/', (string) realpath($full_path)) === $data || wild($s['skip'], $rel)) continue;
                $stack[] = "$rel/"; continue;
            }
            if (!isset($ext[ext($rel)]) || ($f[0] === '.' && $f !== '.htaccess') || wild($s['skip'], $rel)) continue;
            $x = @stat($full_path); if (!$x || $x['size'] > SH_MAXFILE) continue;
            $c = $cache[$rel] ?? null; $key = $x['size'] . '-' . $x['mtime'] . '-' . $x['ctime'];
            if (!$full && $c && $c[0] === $key && $x['mtime'] < $seen && $x['ctime'] < $seen) { $out[$rel] = $c; continue; }
            $h = @hash_file('sha256', $full_path); if ($h === false) continue;
            $out[$rel] = [$key, $x['mtime'], $h, $x['size']];
            if (count($out) > SH_MAXFILES) throw new Trouble('This site has more than ' . number_format(SH_MAXFILES) . ' files. Add big folders to the skip list in Settings.');
        }
    }
    ksort($out); return $out;
}
// A path that stays inside the site folder and never goes through a link
function inside($root, $rel) {
    if (!is_string($rel) || $rel === '' || $rel[0] === '/' || strlen($rel) > 400 || preg_match('~(^|/)\.\.?(/|$)|[\x00-\x1f\\\\]~', $rel)) throw new Trouble('That file name isn\'t one the tool may write.');
    $f = "$root/$rel"; $real = realpath($root);
    for ($up = dirname($f); !file_exists($up); $up = dirname($up));
    $at = realpath($up);
    if (!$real || !$at || ($at !== $real && strpos($at . DIRECTORY_SEPARATOR, $real . DIRECTORY_SEPARATOR) !== 0) || is_link($f)) throw new Trouble('That file sits outside the site folder.');
    return $f;
}
function site_write($s, $rel, $body, $mode = null) {
    $f = inside($s['root'], $rel);
    if (is_file($f)) { if ($mode === null) $mode = fileperms($f) & 0777; $old = @file_get_contents($f); if (is_string($old)) blob_put($old); }
    if (!is_dir(dirname($f)) && !@mkdir(dirname($f), 0755, true)) throw new Trouble("The folder for $rel could not be made.");
    if (!put_file($f, $body, $mode ?: 0644)) throw new Trouble("$rel could not be written. Check the folder's permissions.");
}
function site_read($s, $rel) { $f = inside($s['root'], $rel); return is_file($f) ? (string) file_get_contents($f) : null; }
function entry($s, $rel, $body) { $f = $s['root'] . '/' . $rel; return ['sha' => blob_put($body), 'size' => strlen($body), 'mode' => is_file($f) ? fileperms($f) & 0777 : 0644, 't' => time()] + (is_page($rel) ? ['at' => address($s, $rel, $body), 'sig' => signature($body, site_host($s))] : []); }

// ---- the web ----
function site_host($s) { return preg_replace('~^www\.~', '', strtolower((string) parse_url($s['base'], PHP_URL_HOST))); }
function fetch($url, $far = false) { // ['c' => status, 'h' => headers, 'b' => body]; status 0 = no answer. $far = somebody else's site: more patience, first 3 MB only
    $ua = 'Mozilla/5.0 (compatible; SelfHealingSite/' . brand('version') . ')'; $max = $far ? 3000000 : 50000000; $wait = $far ? 20 : 12;
    $hs = $far ? ['Accept: text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language: en-US,en;q=0.9'] : ['X-Self-Heal: 1', 'Cache-Control: no-cache'];
    if (function_exists('curl_init')) {
        $c = curl_init($url); $head = $b = '';
        curl_setopt_array($c, [CURLOPT_FOLLOWLOCATION => false, CURLOPT_TIMEOUT => $wait, CURLOPT_CONNECTTIMEOUT => $far ? 10 : 6, CURLOPT_USERAGENT => $ua, CURLOPT_HTTPHEADER => $hs, CURLOPT_HEADERFUNCTION => static function ($x, $l) use (&$head) { $head .= $l; return strlen($l); }, CURLOPT_WRITEFUNCTION => static function ($x, $l) use (&$b, $max) { $b .= $l; return strlen($b) > $max ? -1 : strlen($l); }]);
        if ($far) curl_setopt_array($c, [CURLOPT_ENCODING => '', CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4]);
        $good = curl_exec($c) || strlen($b) > $max; $code = (int) curl_getinfo($c, CURLINFO_HTTP_CODE);
        return ['c' => $good ? $code : 0, 'h' => $head, 'b' => substr($b, 0, $max)];
    }
    $x = stream_context_create(['http' => ['method' => 'GET', 'header' => "User-Agent: $ua\r\n" . implode("\r\n", $hs) . "\r\nConnection: close", 'timeout' => $wait, 'follow_location' => 0, 'ignore_errors' => true]]);
    $http_response_header = []; $b = @file_get_contents($url, false, $x, 0, $max); $h = implode("\r\n", $http_response_header);
    if (is_string($b) && strncmp($b, "\x1f\x8b", 2) === 0) { $z = @gzdecode($b); if (is_string($z)) $b = $z; }
    return ['c' => is_string($b) && preg_match('~^HTTP/\S+ (\d+)~', $h, $m) ? (int) $m[1] : 0, 'h' => $h, 'b' => (string) $b];
}
function header_of($r, $name) { return preg_match_all('~^' . preg_quote($name, '~') . ':\s*(.*?)\s*$~im', $r['h'], $m) ? end($m[1]) : ''; }

// ---- what the owner hears ----
function note(&$st, $kind, $msg) { array_unshift($st['log'], ['t' => time(), 'k' => $kind, 'm' => $msg]); $st['log'] = array_slice($st['log'], 0, 300); }
function alert(&$st, $urgent, $msg) { $st['alerts'][] = ['t' => time(), 'u' => $urgent, 'm' => $msg]; $st['alerts'] = array_slice($st['alerts'], -200); }
function mail_out($s, $subject, $body) {
    if (getenv('SELFHEAL_MAIL')) return (bool) file_put_contents(getenv('SELFHEAL_MAIL'), "TO $s[email]\nSUBJECT $subject\n$body\n----\n", FILE_APPEND);
    if (!filter_var($s['email'], FILTER_VALIDATE_EMAIL) || !function_exists('mail')) return false;
    $from = 'noreply@' . site_host($s);
    return @mail($s['email'], $subject, $body, "From: $from\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8");
}
function board_url($s) { $own = strpos(tool_dir() . '/', $s['root'] . '/') === 0 ? substr(tool_dir(), strlen($s['root'])) : ''; return $s['base'] . $own . '/'; }
function count_of($n, $one, $many = null) { return $n . ' ' . ($n === 1 ? $one : ($many ?: $one . 's')); }
