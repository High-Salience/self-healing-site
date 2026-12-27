<?php
// Self-Healing Site helper. Cron, every 5 minutes: tells the board what the site's files
// look like, and puts back the approved copies the board asks for. It works inside one site folder only, never writes
// PHP, saves the old file first, and tests server rules before leaving them in place.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
@set_time_limit(240);
umask(022); // visitors must be able to read what is written here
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
    $c = stream_context_create(['http' => ['method' => 'POST', 'header' => "Authorization: Bearer $cfg[token]\r\nUser-Agent: self-healing-helper\r\nContent-Type: application/json\r\nConnection: close", 'content' => json_encode($body, JSON_INVALID_UTF8_SUBSTITUTE), 'timeout' => 60, 'follow_location' => 0]]);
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
    if (rename($t, $f)) return true;
    @unlink($t); return false;
}
// Puts the server rules back as they were before a test. $old null means there was no .htaccess.
function undo($f, $old, $dir) {
    if ($old === null) return @rename($f, "$dir/refused-htaccess") || @unlink($f);
    for ($i = 0; $i < 3; $i++) { if ($i) sleep(1); if (@write($f, $old)) return true; }
    $h = @fopen($f, 'c'); // last way: write over it in place, which needs no room for a second copy
    if (!$h) return false;
    $ok = fwrite($h, $old) === strlen($old) && ftruncate($h, strlen($old));
    if (fclose($h) && $ok) return true;
    // half written: note what is there now, so the next run knows it is ours and tries again
    if (($n = json_decode((string) @file_get_contents("$dir/rules-test.json"), true)) && ($h = @fopen("$dir/rules-test.json", 'r+'))) { $n['sha'] = hash_file('sha256', $f); fwrite($h, json_encode($n)); fclose($h); }
    return false;
}
const STUCK = 'the old server rules could NOT be put back, check .htaccess by hand (the helper keeps trying)';
// The helper was stopped in the middle of a rules test: put the old rules back. Returns [clean, message].
function recover($mark, $f, $dir) {
    $m = json_decode((string) @file_get_contents($mark), true);
    $old = is_string($m['old'] ?? null) ? base64_decode($m['old']) : null;
    $live = is_file($f) ? @file_get_contents($f) : null;
    $why = 'the helper was stopped in the middle of testing new server rules, ';
    if ($live === false) return [false, STUCK];
    if ($live === $old) return [true, $why . 'the old rules are in place'];
    if ($live === null || hash('sha256', $live) !== ($m['sha'] ?? '')) return [true, $why . 'and .htaccess was changed since, so it was left alone'];
    return undo($f, $old, $dir) ? [true, $why . 'so it put the old rules back'] : [false, STUCK];
}
function work($j, $root, $base, $cfg, $dir, $pause) {
    $rel = $j['rel'] ?? '';
    if (!good($rel)) return [false, 'that file is not one the helper may write', ''];
    $new = base64_decode((string) ($j['body'] ?? ''), true);
    if (!is_string($new) || hash('sha256', $new) !== ($j['sha'] ?? '')) return [false, 'the copy did not arrive whole', ''];
    $f = "$root/$rel"; $real = realpath($root);
    for ($up = dirname($f); !file_exists($up) && !is_link($up); $up = dirname($up));
    $at = realpath($up);
    if (!$real || !$at || ($at !== $real && strpos($at . DIRECTORY_SEPARATOR, $real . DIRECTORY_SEPARATOR) !== 0) || is_link($f)) return [false, 'the file sits outside the site folder', ''];
    $old = is_file($f) ? @file_get_contents($f) : null;
    if ($old === false) return [false, 'could not read the old file, so nothing was changed', ''];
    $was = $old === null ? 'missing' : 'changed';
    if ($old === $new) return [true, 'already in place', 'same'];
    if (!empty($j['base']) && hash('sha256', (string) $old) !== $j['base']) return [false, ($rel === '.htaccess' ? 'the server rules' : 'the file') . ' changed in the meantime, so nothing was touched', ''];
    if ($old !== null) {
        $b = ($cfg['backups'] ?? dirname($root) . '/selfheal-backups') . '/' . $cfg['domain'];
        if (!is_dir($b)) @mkdir($b, 0700, true);
        $bf = "$b/" . gmdate('Ymd\THis') . '__' . str_replace('/', '__', ltrim($rel, '.'));
        if (@file_put_contents($bf, $old) !== strlen($old)) return [false, 'could not save the old copy, so nothing was changed', ''];
    }
    $rules = $rel === '.htaccess'; $mark = "$dir/rules-test.json";
    if ($rules && is_file($mark)) return [false, STUCK, ''];
    $before = $rules ? look("$base/")[0] : 0;
    if (!is_dir(dirname($f)) && !@mkdir(dirname($f), 0755, true)) return [false, 'could not make its folder', ''];
    if ($rules) { // if this run is cut short, the next one finds this note and puts the old rules back
        $note = json_encode(['id' => $j['id'], 'sha' => $j['sha'], 'old' => $old === null ? null : base64_encode($old)]);
        if (@file_put_contents("$mark.tmp", $note) !== strlen($note) || !@chmod("$mark.tmp", 0600) || !@rename("$mark.tmp", $mark)) return [false, 'could not save the old rules first, so nothing was changed', ''];
    }
    if (!write($f, $new)) { if ($rules) @unlink($mark); return [false, 'could not write the file', '']; }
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
        if ($bad === '' && ($home === 200 || $i === 7)) { @unlink($mark); return [true, $home === 200 ? 'put in place and tested' : "put in place, but the home page answers $home, as it did not work before either", $was]; }
    }
    if (!undo($f, $old, $dir)) return [false, STUCK . ", because the new ones didn't pass their test ($bad)", ''];
    @unlink($mark);
    return [false, "it didn't pass its test ($bad), so the old rules went straight back", ''];
}

$sf = "$dir/agent-state.json";
$st = json_decode((string) @file_get_contents($sf), true) ?: [];
$st += ['watch' => [], 'did' => [], 'tell' => []];
$keep = static function () use (&$st, $sf) { $st['did'] = array_slice($st['did'], -200, null, true); file_put_contents("$sf.tmp", json_encode($st, JSON_INVALID_UTF8_SUBSTITUTE)) && rename("$sf.tmp", $sf); };
$mark = "$dir/rules-test.json";
if (is_file($mark)) {
    $id = json_decode((string) @file_get_contents($mark), true)['id'] ?? '';
    [$clean, $msg] = recover($mark, "$root/.htaccess", $dir);
    say("NOT done .htaccess: $msg");
    if ($id !== '' && !isset($st['did'][$id])) $st['tell'][] = $st['did'][$id] = ['id' => $id, 'ok' => false, 'msg' => $msg, 'was' => ''];
    $keep();
    if ($clean) @unlink($mark);
}
for ($round = 0; $round < 4; $round++) {
    clearstatcache();
    $ht = is_file("$root/.htaccess") ? @file_get_contents("$root/.htaccess") : '';
    if ($ht === false) { say('could not read .htaccess, so nothing was reported'); break; } // never report rules as gone when they are only locked
    if (strlen($ht) > 1000000) say('.htaccess is over 1 MB, which is too big for the board, so it takes no reports');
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
