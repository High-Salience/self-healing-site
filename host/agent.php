<?php
// Self-Healing Site helper. Cron, every 5 minutes: tells the board what the site's files
// look like, and puts back the approved copies the board asks for. It works inside one site folder only, never writes
// PHP, saves the old file first, and tests server rules before leaving them in place.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
@set_time_limit(240);
$dir = getenv('SH_DIR') ?: __DIR__;
$cfg = require "$dir/agent-config.php"; // board, token, domain, docroot, base (tests only)
foreach (['agent-config.php', 'config.php'] as $x) if (is_file("$dir/$x") && (fileperms("$dir/$x") & 0077)) @chmod("$dir/$x", 0600); // they hold keys
$lock = fopen("$dir/agent.lock", 'c');
if (!flock($lock, LOCK_EX | LOCK_NB)) exit;
$root = rtrim($cfg['docroot'], '/'); $base = $cfg['base'] ?? 'https://' . $cfg['domain'];
$pause = $cfg['pause'] ?? 2;
const NAME = '~^(\.htaccess|(?:[A-Za-z0-9_-][A-Za-z0-9._-]*/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(html|css|js|txt|xml))$~';
function say($m) { echo gmdate('Y-m-d H:i:s') . " $m\n"; }
function good($rel) { return is_string($rel) && strlen($rel) < 300 && preg_match(NAME, $rel) && !preg_match('~\.\.|\.(php|phtml|phar|cgi|pl|py|sh)\b~i', $rel); }
function ask($cfg, $body) {
    $c = stream_context_create(['http' => ['method' => 'POST', 'header' => "Authorization: Bearer $cfg[token]\r\nUser-Agent: self-healing-helper\r\nContent-Type: application/json\r\nConnection: close", 'content' => json_encode($body), 'timeout' => 60, 'follow_location' => 0]]);
    $r = @file_get_contents($cfg['board'] . '/api/agent', false, $c);
    return is_string($r) ? json_decode($r, true) : null;
}
function look($url) {
    $c = stream_context_create(['http' => ['method' => 'GET', 'header' => "User-Agent: Mozilla/5.0 (compatible; SelfHealingSite/2.0; +https://github.com/High-Salience/self-healing-site)\r\nX-Self-Healing: 1\r\nConnection: close", 'timeout' => 15, 'follow_location' => 0, 'ignore_errors' => true]]);
    $http_response_header = [];
    @file_get_contents($url, false, $c);
    $h = implode("\n", $http_response_header);
    return [preg_match('~^HTTP/\S+ (\d+)~', $h, $m) ? (int) $m[1] : 0, preg_match('~^Location:\s*(\S+)~im', $h, $l) ? $l[1] : ''];
}
function files($root, $watch) {
    $o = [];
    foreach ($watch as $rel) if (good($rel) && $rel !== '.htaccess') $o[$rel] = is_file("$root/$rel") ? hash_file('sha256', "$root/$rel") : null;
    return $o;
}
function write($f, $s) {
    $mode = is_file($f) ? fileperms($f) & 0777 : 0644; $t = "$f.sbtmp";
    if (@file_put_contents($t, $s) !== strlen($s)) { @unlink($t); return false; }
    chmod($t, $mode);
    return rename($t, $f);
}
function work($j, $root, $base, $cfg, $dir, $pause) {
    $rel = $j['rel'] ?? '';
    if (!good($rel)) return [false, 'that file is not one the helper may write', ''];
    $new = base64_decode((string) ($j['body'] ?? ''), true);
    if (!is_string($new) || $new === '' || hash('sha256', $new) !== ($j['sha'] ?? '')) return [false, 'the copy did not arrive whole', ''];
    $f = "$root/$rel"; $real = realpath($root);
    for ($up = dirname($f); !file_exists($up) && !is_link($up); $up = dirname($up));
    $at = realpath($up);
    if (!$real || !$at || ($at !== $real && strpos($at . DIRECTORY_SEPARATOR, $real . DIRECTORY_SEPARATOR) !== 0) || is_link($f)) return [false, 'the file sits outside the site folder', ''];
    $old = is_file($f) ? file_get_contents($f) : null;
    $was = $old === null ? 'missing' : 'changed';
    if ($old === $new) return [true, 'already in place', 'same'];
    if (!empty($j['base']) && hash('sha256', (string) $old) !== $j['base']) return [false, 'the server rules changed in the meantime, so nothing was touched', ''];
    if ($old !== null) {
        $b = ($cfg['backups'] ?? dirname($root) . '/selfheal-backups') . '/' . $cfg['domain'];
        if (!is_dir($b)) @mkdir($b, 0700, true);
        $bf = "$b/" . gmdate('Ymd\THis') . '__' . str_replace('/', '__', ltrim($rel, '.'));
        if (@file_put_contents($bf, $old) !== strlen($old)) return [false, 'could not save the old copy, so nothing was changed', ''];
    }
    $rules = $rel === '.htaccess';
    $before = $rules ? look("$base/")[0] : 0;
    if (!is_dir(dirname($f)) && !@mkdir(dirname($f), 0755, true)) return [false, 'could not make its folder', ''];
    if (!write($f, $new)) return [false, 'could not write the file', ''];
    if (!$rules) return [true, 'put back', $was];
    $t = $j['test'] ?? null; $bad = '';
    for ($i = 0; $i < 8; $i++) { // the server can take a few seconds to read new rules
        sleep($pause); $bad = '';
        $home = look("$base/")[0];
        if ($home !== 200 && $before === 200) $bad = "the home page answers $home";
        elseif ($t) {
            [$c, $to] = look($base . $t['from']);
            $right = $c === 301 && $to === "$base$t[to]";
            if (empty($t['gone']) ? !$right : $right) $bad = "the old address answers $c $to";
        }
        if ($bad === '') return [true, 'put in place and tested', $was];
    }
    if ($old !== null) write($f, $old); else @rename($f, "$dir/refused-htaccess");
    return [false, "it didn't pass its test ($bad), so the old rules went straight back", ''];
}

$sf = "$dir/agent-state.json";
$st = json_decode((string) @file_get_contents($sf), true) ?: [];
$st += ['watch' => [], 'did' => [], 'tell' => []];
$keep = static function () use (&$st, $sf) { $st['did'] = array_slice($st['did'], -200, null, true); file_put_contents("$sf.tmp", json_encode($st)) && rename("$sf.tmp", $sf); };
for ($round = 0; $round < 4; $round++) {
    clearstatcache();
    $ht = is_file("$root/.htaccess") ? file_get_contents("$root/.htaccess") : '';
    $r = ask($cfg, ['domain' => $cfg['domain'], 'files' => (object) files($root, $st['watch']), 'ht' => base64_encode($ht), 'done' => array_values($st['tell'])]);
    if (!$r || empty($r['ok'])) { say('board not reached' . (extension_loaded('openssl') ? '' : ': this PHP has no openssl, so it can\'t open https addresses. Use another PHP path in cron')); break; }
    foreach ($st['tell'] as $x) say("reported $x[id]");
    $st['tell'] = [];
    $list = array_values(array_filter($r['watch'] ?? [], 'good')); $first = $list !== $st['watch']; $st['watch'] = $list; // new pages: report again at once
    foreach ($r['jobs'] ?? [] as $j) {
        $id = (string) ($j['id'] ?? '');
        if (!preg_match('~^[a-f0-9-]{36}$~', $id)) continue;
        if (!isset($st['did'][$id])) { // storage at the board can lag a minute: a job seen twice is done once
            [$ok, $msg, $was] = work($j, $root, $base, $cfg, $dir, $pause);
            $st['did'][$id] = ['id' => $id, 'ok' => $ok, 'msg' => $msg, 'was' => $was];
            $st['tell'][] = $st['did'][$id];
            say(($ok ? 'done ' : 'NOT done ') . "$j[rel]: $msg");
        }
        $keep();
    }
    $keep();
    if (!$st['tell'] && !$first) break;
}
