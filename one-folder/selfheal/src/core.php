<?php
// Files, storage and the web. Everything the tool keeps lives in one data folder, outside the public folder when the host allows it.
if (!defined('SH')) { http_response_code(404); exit; }
@ini_set('memory_limit', '512M');

const SH_CODE = ['phtml', 'phar', 'pht', 'userini', 'cgi', 'fcgi', 'pl', 'plx', 'ppl', 'perl', 'py', 'sh', 'shtml']; // files the server may run, or that switch code on, besides .php and .php5 and so on
const SH_TEXT = ['html', 'htm', 'xhtml', 'css', 'js', 'mjs', 'txt', 'xml', 'json', 'php', 'webmanifest', 'htaccess'];
const SH_MEDIA = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'avif', 'woff', 'woff2'];
const SH_MAXFILE = 5242880;   // bigger files are only watched when they were approved or can run
const SH_MAXCOPY = 52428800;  // and the buttons leave the really big ones alone
const SH_MAXFILES = 20000;
const SH_KEPT = ['settings', 'approved', 'state', 'links']; // records with a spare copy
// The program files this tool is made of. Any other one in its folder is a stranger. tests/fixes.mjs checks this list.
const SH_OWN = ['.htaccess', 'cron.php', 'health.php', 'index.php', 'missing.php', 'place.php', 'src/.htaccess', 'src/actions.php', 'src/brand.php', 'src/check.php', 'src/core.php', 'src/links.php', 'src/map.php', 'src/rules.php', 'src/seen404.php', 'src/view.php'];
// Folders where only program files and server rules are watched
const SH_QUIET = '~(^|/)(\.[^/]+|node_modules|selfheal-data-[0-9a-f]{18})/|^cgi-bin/~';

class Trouble extends Exception {} // a message the owner can read
class Busy extends Trouble {} // another check or button is at work
class Damaged extends Trouble {} // one of the tool's own records is unreadable, and so is its spare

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
function json_at($f) { $j = is_file($f) ? json_decode((string) @file_get_contents($f), true) : null; return is_array($j) ? $j : null; }
function spare($name) { $j = json_at(data_dir() . "/$name.json.bak"); return $name === 'approved' && !$j ? null : $j; } // an empty list of approved files is no use as a spare
function load($name, $def = []) { // a damaged record is never taken for an empty one
    $f = data_dir() . "/$name.json"; $j = json_at($f); if ($j !== null) return $j;
    $j = in_array($name, SH_KEPT, true) ? spare($name) : null; if ($j !== null) return $j; $lost = !is_file($f) && !is_file("$f.bak");
    if (!in_array($name, SH_KEPT, true) || ($lost && ($name !== 'approved' || empty((json_at(data_dir() . '/state.json') ?: spare('state'))['since'])))) return $def; // no approved copies is only normal before the first ones
    throw new Damaged("The tool's file $name.json is " . ($lost ? 'gone' : 'damaged') . ", and so is its spare copy, $name.json.bak. " . ($name === 'links' ? 'Your backlinks aren\'t checked' : 'Nothing is checked or put back') . " until this is fixed. Restore one of them from your hosting's backup. Both are in the data folder, and its address is in place.php.");
}
function json_of($v) { // odd bytes in texts are swapped for a sign. In a file name that would point at another file, so that is refused
    $j = json_encode($v, JSON_UNESCAPED_SLASHES); if (is_string($j)) return $j;
    $names = static function ($a) use (&$names) { foreach ($a as $k => $x) { if (is_string($k) && !utf8($k)) throw new Trouble('A file name on your site can\'t be stored: ' . safe_name($k) . '. Rename that file.'); if (is_array($x)) $names($x); } };
    if (is_array($v)) $names($v); return json_encode($v, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
}
function save($name, $v) {
    $f = data_dir() . "/$name.json"; $new = json_of($v);
    if (!is_string($new) || !put_file($f, $new, 0600)) throw new Trouble('The data folder can\'t be written to. Is the disk full?');
    if (in_array($name, SH_KEPT, true) && ($v || $name !== 'approved' || spare($name) === null)) put_file("$f.bak", $new, 0600); // the spare is the same version, so nothing old can come back
}
function mend() { // puts the spare in place of a damaged record, and makes spares that don't exist yet. Returns what was damaged.
    $o = [];
    foreach (SH_KEPT as $n) {
        $f = data_dir() . "/$n.json";
        if (json_at($f) !== null) { if (spare($n) === null) put_file("$f.bak", (string) file_get_contents($f), 0600); }
        elseif (spare($n) !== null && put_file($f, (string) file_get_contents("$f.bak"), 0600)) $o[] = "$n.json";
    }
    return $o;
}
function cry($m, $what = 'The checks have stopped.') { // the checks can't go on: the board shows why, and one email goes out, not one every five minutes
    $d = data_dir(); @file_put_contents("$d/stopped.txt", $m); $f = "$d/told"; clearstatcache();
    $can = is_file($f) || @touch($f, 1); if ($can && (int) @filemtime($f) > 1) return; // the file's date is the note, because that still works on a full disk
    if (!$can && date('G') !== '8' || !$can && (int) date('i') >= 5) return; // no way to remember, so once a day
    try { $s = settings(); } catch (Trouble $e) { return; }
    if ($s['email'] !== '' && mail_out($s, site_host($s) . ' needs a look', "- $what $m\n\nOpen your board: " . board_url($s) . "\n") && $can) @touch($f);
}
function calm_again() { $d = data_dir(); if (is_file("$d/stopped.txt")) @unlink("$d/stopped.txt"); if (!is_file("$d/told") || filemtime("$d/told") > 1) @touch("$d/told", 1); }
function stopped() { // why the checks can't go on, or ''
    $d = data_dir(); if (!is_file("$d/stopped.txt") && (!is_file("$d/told") || filemtime("$d/told") <= 1)) return '';
    return trim((string) @file_get_contents("$d/stopped.txt")) ?: 'The data folder can\'t be written to. Is the disk full?';
}
function settings() { return load('settings') + ['root' => '', 'base' => '', 'email' => '', 'heal' => true, 'media' => true, 'skip' => [], 'feed' => [], 'map' => true, 'webcheck' => true]; }
function state() { return load('state') + ['held' => [], 'miss' => [], 'log' => [], 'alerts' => [], 'undo' => [], 'dead' => [], 'hide' => [], 'bad' => [], 'heals' => [], 'beat' => 0, 'pause' => 0, 'turn' => 0, 'map' => [], 'digest' => '', 'web' => '']; }
// One job at a time: the 5-minute check and a pressed button never write together.
function locked($wait, $fn) {
    $h = fopen(data_dir() . '/lock', 'c');
    for ($i = 0; !flock($h, LOCK_EX | LOCK_NB); $i++) { if ($i >= $wait * 5) { fclose($h); throw new Busy('A check is running right now. Try again in a minute.'); } usleep(200000); }
    try { return $fn(); } finally { flock($h, LOCK_UN); fclose($h); }
}

// ---- saved copies: each version of a file is stored once, under its checksum ----
function blob_file($sha) { return data_dir() . '/copies/' . substr($sha, 0, 2) . '/' . $sha . '.gz'; }
function blob_put($s) {
    $sha = hash('sha256', $s); $f = blob_file($sha);
    if (blob_get($sha) === null) { if (!is_dir(dirname($f))) @mkdir(dirname($f), 0700, true); if (!put_file($f, gzencode($s, 6), 0600)) throw new Trouble('A safety copy could not be saved, so nothing was changed. Is the disk full?'); }
    return $sha;
}
function blob_get($sha) {
    $z = is_string($sha) && preg_match('~^[0-9a-f]{64}$~', $sha) && is_file(blob_file($sha)) ? file_get_contents(blob_file($sha)) : false;
    $s = is_string($z) ? @gzdecode($z) : false;
    return is_string($s) && hash('sha256', $s) === $sha ? $s : null;
}
function blobs_used($man, $st) { // every copy something still points to
    $keep = [];
    foreach ([$man, spare('approved') ?: []] as $a) foreach ($a as $m) $keep[$m['sha']] = 1;
    foreach ($st['held'] as $h) $keep[$h['sha'] ?? ''] = 1;
    foreach ($st['undo'] as $x) foreach ($x['all'] ?? [$x] as $u) { $keep[$u['before'] ?? ''] = 1; $keep[$u['after'] ?? ''] = 1; $keep[$u['man']['sha'] ?? ''] = 1; }
    return $keep;
}
function blobs_tidy($man, $st) { // copies nothing points to any more, older than 30 days
    $keep = blobs_used($man, $st);
    foreach (glob(data_dir() . '/copies/*/*.gz') ?: [] as $f) if (!isset($keep[basename($f, '.gz')]) && filemtime($f) < time() - 30 * 86400) @unlink($f);
}

// ---- the site's own folder ----
function ext($rel) { if (basename($rel) === '.user.ini') return 'userini'; return $rel === '.htaccess' || substr($rel, -10) === '/.htaccess' ? 'htaccess' : strtolower(pathinfo($rel, PATHINFO_EXTENSION)); }
function is_page($rel) { return in_array(ext($rel), ['html', 'htm', 'xhtml'], true) && strpos($rel, 'cgi-bin/') !== 0; }
function is_code($rel) { // some servers also run x.php.txt, and everything in cgi-bin
    if (ext($rel) === 'htaccess') return false; if (strpos($rel, 'cgi-bin/') === 0 || in_array(ext($rel), SH_CODE, true)) return true;
    $p = explode('.', strtolower(basename($rel))); array_shift($p); foreach ($p as $x) if (preg_match('~^(php\d*|phtml|phar|pht)$~', $x)) return true; return false;
}
function own_dir($root) { return strpos(tool_dir() . '/', $root . '/') === 0 ? (string) substr(tool_dir(), strlen($root) + 1) : ''; }
function own_file($name, $path) { return in_array($name, SH_OWN, true) || ($name === 'setup-code.php' && strpos((string) @file_get_contents($path), '<?php http_response_code(404); exit; ?>') === 0); }
function wild($pats, $rel) { foreach ($pats as $p) { $p = ltrim(trim($p), '/'); if ($p === '') continue; if ($p === $rel || strpos($rel, rtrim($p, '/*') . '/') === 0 || (substr($p, -1) === '*' && strpos($rel, substr($p, 0, -1)) === 0)) return true; } return false; }
function unwatched($s, $rel) { return wild($s['skip'], $rel) || (!$s['media'] && in_array(ext($rel), SH_MEDIA, true) && !is_code($rel)); }
function utf8($rel) { return preg_match('~~u', $rel) === 1; }
function safe_name($rel) { return '[' . substr(sha1($rel), 0, 8) . '] ' . preg_replace_callback('~[\x80-\xff]~', static function ($m) { return '%' . strtoupper(bin2hex($m[0])); }, $rel); } // a name the records can't hold, written so it can't be mistaken for another file
// rel => [key, time, sha, size, 1 when the name is only a stand-in]. $known = the files the tool already keeps track of. Past the limit only
// those and program files are looked at, and $over says so. Without $known, too many files is an error.
function scan($s, $cache = [], $full = false, $known = null, &$over = false) {
    $root = $s['root']; $ext = array_flip($s['media'] ? array_merge(SH_TEXT, SH_MEDIA) : SH_TEXT); $many = 'This site has more than ' . number_format(SH_MAXFILES) . ' files. Add big folders to the list of folders and files to ignore.';
    $own = own_dir($root); $data = str_replace('\\', '/', (string) realpath((string) data_dir())); $deny = str_replace("\r", '', (string) @file_get_contents(__DIR__ . '/.htaccess'));
    $seen = (int) @filemtime(data_dir() . '/scan.json') - 2; // a file saved in the same second as the last look may have changed again
    $all = $plain = []; $n = $new = 0; $stack = [''];
    while ($stack) {
        $d = array_pop($stack);
        $l = @scandir($root . '/' . $d); if ($l === false) { if ($d === '') throw new Trouble('The site folder can\'t be read.'); continue; }
        foreach ($l as $f) {
            if ($f === '.' || $f === '..') continue;
            $rel = $d . $f; $full_path = "$root/$rel";
            if (is_link($full_path)) continue;
            if (is_dir($full_path)) {
                if (str_replace('\\', '/', (string) realpath($full_path)) === $data || wild($s['skip'], $rel)) continue;
                $stack[] = "$rel/"; continue;
            }
            $code = is_code($rel); $ours = $own !== '' && strpos($rel, "$own/") === 0;
            if ($ours || $f[0] === '.' || preg_match(SH_QUIET, $d) ? !$code && $f !== '.htaccess' : !$code && !isset($ext[ext($rel)])) continue;
            if (($ours && own_file(substr($rel, strlen($own) + 1), $full_path)) || wild($s['skip'], $rel)) continue;
            if ($f === '.htaccess' && preg_match('~(^|/)selfheal-data-[0-9a-f]{18}/$~', $d) && str_replace("\r", '', (string) @file_get_contents($full_path, false, null, 0, 5000)) === $deny) continue; // the lock on another install's data folder
            $x = @stat($full_path); if (!$x) continue;
            if (preg_match('~\.shtmp\d+$~', $f) && time() - $x['ctime'] < 600) continue; // our own half-written file
            if ($f === 'error_log' && strpos($d, 'cgi-bin/') === 0 && @file_get_contents($full_path, false, null, 0, 2) !== '#!') continue; // the server's own notes
            $odd = !utf8($rel); $name = $odd ? safe_name($rel) : $rel; if ($odd && (wild($s['skip'], $name) || (!$code && in_array(ext($rel), SH_MEDIA, true)))) continue;
            $risky = $code || $f === '.htaccess'; $had = isset($known[$name]); if ($x['size'] > SH_MAXFILE && !$had && !$risky) continue;
            if (++$n > SH_MAXFILES && $known === null) throw new Trouble($many);
            if (!$had && ($risky ? ++$new > SH_MAXFILES : $n > SH_MAXFILES)) continue;
            $all[$name] = [$full_path, $x['size'], $x['mtime'], $x['ctime'], $odd]; if (!$had && !$risky) $plain[$name] = 1;
        }
    }
    $over = $n > SH_MAXFILES; if ($over) $all = array_diff_key($all, $plain); $out = [];
    foreach ($all as $rel => [$path, $size, $m, $ct, $odd]) {
        $c = $cache[$rel] ?? null; $key = "$size-$m-$ct";
        if (!$full && $c && $c[0] === $key && $m < $seen && $ct < $seen) { $out[$rel] = $c; continue; }
        $h = @hash_file('sha256', $path); if ($h !== false) $out[$rel] = [$key, $m, $h, $size] + ($odd ? [4 => 1] : []);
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
function entry($s, $rel, $body, $old = null) { // $old = the record before. A page keeps the clean address web_check found, unless it names one itself
    $f = $s['root'] . '/' . $rel; $m = ['sha' => blob_put($body), 'size' => strlen($body), 'mode' => is_file($f) ? fileperms($f) & 0777 : 0644, 't' => time()] + (is_page($rel) ? ['at' => address($s, $rel, $body), 'sig' => signature($body, site_host($s))] : []);
    if (isset($m['at'], $old['at']) && $m['sig']['canonical'] === '' && bare_at($m['at']) === bare_at($old['at'])) $m['at'] = $old['at']; return $m;
}

// ---- the web ----
function site_host($s) { return preg_replace('~^www\.~', '', strtolower((string) parse_url($s['base'], PHP_URL_HOST))); }
function at_url($at) { return implode('/', array_map('rawurlencode', explode('/', $at))); } // spaces and accents the way a web address writes them
function fetch($url, $far = false, $ip = '') { // $ip = the checked address to connect to, so the name isn't looked up a second time.
    // ['c' => status, 'h' => headers, 'b' => body]; status 0 = no answer. $far = somebody else's site: more patience, first 3 MB only
    $ua = 'Mozilla/5.0 (compatible; SelfHealingSite/' . brand('version') . ')'; $max = $far ? 3000000 : 50000000; $wait = $far ? 20 : 12;
    $hs = $far ? ['Accept: text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language: en-US,en;q=0.9'] : ['X-Self-Heal: 1', 'Cache-Control: no-cache'];
    $name = (string) parse_url($url, PHP_URL_HOST); $port = parse_url($url, PHP_URL_PORT) ?: (stripos($url, 'https:') === 0 ? 443 : 80);
    if (function_exists('curl_init')) {
        $c = curl_init($url); $head = $b = '';
        curl_setopt_array($c, [CURLOPT_FOLLOWLOCATION => false, CURLOPT_TIMEOUT => $wait, CURLOPT_CONNECTTIMEOUT => $far ? 10 : 6, CURLOPT_USERAGENT => $ua, CURLOPT_HTTPHEADER => $hs, CURLOPT_HEADERFUNCTION => static function ($x, $l) use (&$head) { $head .= $l; return strlen($l); }, CURLOPT_WRITEFUNCTION => static function ($x, $l) use (&$b, $max) { $b .= $l; return strlen($b) > $max ? -1 : strlen($l); }]);
        if ($far) curl_setopt_array($c, [CURLOPT_ENCODING => '', CURLOPT_IPRESOLVE => CURL_IPRESOLVE_V4]);
        if ($ip !== '') curl_setopt($c, CURLOPT_RESOLVE, ["$name:$port:$ip"]);
        $good = curl_exec($c) || strlen($b) > $max; $code = (int) curl_getinfo($c, CURLINFO_HTTP_CODE);
        return ['c' => $good ? $code : 0, 'h' => $head, 'b' => substr($b, 0, $max)];
    }
    if ($ip !== '') { $url = preg_replace('~^(https?://)[^/?#]+~i', '${1}' . "$ip:$port", $url); array_unshift($hs, "Host: $name" . (in_array($port, [80, 443], true) ? '' : ":$port")); }
    $x = stream_context_create(['ssl' => ['peer_name' => $name, 'SNI_enabled' => true], 'http' => ['method' => 'GET', 'header' => "User-Agent: $ua\r\n" . implode("\r\n", $hs) . "\r\nConnection: close", 'timeout' => $wait, 'follow_location' => 0, 'ignore_errors' => true]]);
    $http_response_header = []; $b = @file_get_contents($url, false, $x, 0, $max); $h = implode("\r\n", $http_response_header);
    if (is_string($b) && strncmp($b, "\x1f\x8b", 2) === 0) { $z = @gzdecode($b); if (is_string($z)) $b = $z; }
    return ['c' => is_string($b) && preg_match('~^HTTP/\S+ (\d+)~', $h, $m) ? (int) $m[1] : 0, 'h' => $h, 'b' => (string) $b];
}
function headers_of($r, $name) { $o = []; foreach (explode("\n", $r['h']) as $l) if (stripos($l, "$name:") === 0) $o[] = trim(substr($l, strlen($name) + 1)); return $o; }
function header_of($r, $name) { $a = headers_of($r, $name); return $a ? end($a) : ''; }
function robots_of($r) { // the header can come more than once, and all of them count. What comes after another search engine's name is not for Google
    $o = [];
    foreach (headers_of($r, 'X-Robots-Tag') as $l) { $ours = true; foreach (explode(',', $l) as $x) { if (preg_match('~^\s*+([\w-]++)\s*+:~', $x, $m) && !preg_match('~^(unavailable_after|max-)~i', $m[1])) $ours = strtolower($m[1]) === 'googlebot'; if ($ours) $o[] = trim($x); } }
    return implode(', ', $o);
}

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
