<?php
// Self-Healing Site mailer. Cron, every 10 minutes: emails new alerts, sends the morning summary, hands in 404 counts,
// and says so when the board itself stops. php mailer.php [--test] sends one test email.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$dir = __DIR__;
$cfg = require "$dir/config.php"; // board, token, to, from, timezone
$now = (int) (getenv('SH_NOW') ?: time());
$lock = fopen("$dir/mailer.lock", 'c');
if (!flock($lock, LOCK_EX | LOCK_NB)) exit;

function say($m) { echo gmdate('Y-m-d H:i:s') . " $m\n"; }
function call($cfg, $path, $body = null, &$code = 0) {
    $h = ['Authorization: Bearer ' . $cfg['token'], 'User-Agent: self-healing-mailer', 'Connection: close'];
    if ($body !== null) $h[] = 'Content-Type: application/json';
    $c = stream_context_create(['http' => ['method' => $body === null ? 'GET' : 'POST', 'header' => implode("\r\n", $h), 'content' => (string) $body, 'timeout' => 40, 'follow_location' => 0]]);
    $http_response_header = [];
    $r = @file_get_contents($cfg['board'] . $path, false, $c);
    $code = preg_match('~^HTTP/\S+ (\d+)~', implode("\n", $http_response_header), $m) ? (int) $m[1] : 0;
    return is_string($r) ? json_decode($r, true) : null;
}
function send($cfg, $subject, $lines) {
    $body = implode("\n\n", $lines) . "\n\nOpen the board: " . $cfg['board'] . "/\n";
    $clean = static fn($s) => trim(preg_replace('/[\x00-\x09\x0b-\x1f\x7f]+/', ' ', $s));
    $plain = preg_replace('/^(.{0,120}).*$/su', '$1', str_replace("\n", ' ', $clean($subject)));
    $subject = preg_match('/^[\x20-\x7e]*$/', $plain) ? $plain : '=?UTF-8?B?' . base64_encode($plain) . '?=';
    $id = '<sb-' . bin2hex(random_bytes(8)) . '@' . substr(strrchr($cfg['from'], '@'), 1) . '>';
    $head = implode("\r\n", ['From: "Self-Healing Site" <' . $cfg['from'] . '>', 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', "Message-ID: $id"]);
    if (!empty($cfg['dry'])) { say("DRY $subject | " . str_replace("\n", ' / ', $body)); return true; }
    $ok = mail($cfg['to'], $subject, chunk_split(base64_encode($clean($body))), $head, '-f' . $cfg['from']);
    say(($ok ? 'sent ' : 'FAILED ') . $id . ' ' . $plain);
    return $ok;
}

if (in_array('--test', $argv, true)) { send($cfg, 'Self-Healing Site: test email', ['This is a test. Alerts from your board will arrive like this one.']); exit; }

$sf = "$dir/state.json";
$tf = sys_get_temp_dir() . '/selfheal-' . substr(hash('sha256', $cfg['token'] . $dir), 0, 24) . '.json'; // used only when this folder can't be written
$st = json_decode((string) @file_get_contents($sf), true) ?: [];
$spare = json_decode((string) @file_get_contents($tf), true) ?: [];
if (($spare['rev'] ?? 0) > ($st['rev'] ?? 0)) $st = $spare;
$st += ['seq' => [], 'wait' => [], 'miss' => 0, 'stopped' => 0, 'digest' => '', 'low' => [], 'rev' => 0];
// Saved after every email, so nothing that goes wrong later can send the same one again.
$save = static function () use (&$st, $sf, $tf) {
    $st['rev']++; $s = json_encode($st);
    foreach ([$sf, $tf] as $f) {
        if (@file_put_contents("$f.tmp", $s) !== strlen($s) || !@chmod("$f.tmp", 0600) || !@rename("$f.tmp", $f)) { @unlink("$f.tmp"); continue; }
        if ($f === $sf) @unlink($tf);
        return true;
    }
    return false;
};

if (empty($cfg['only404']) && !$save()) say("can't save a file here or in the temp folder, so no emails go out until that is fixed. Is the disk full?");
elseif (empty($cfg['only404'])) { // another host's mailer sends the emails
// 1. alerts
$d = call($cfg, '/api/alerts');
$last = $d ? max(array_merge([0], array_map(static fn($s) => (int) strtotime((string) $s['last_run']), $d['sites']))) : 0;
if ($d && $now - $last < 3600) {
    if ($st['stopped'] && send($cfg, 'Self-Healing Site: checks are running again', ['The board is checking your sites again.'])) { $st['stopped'] = 0; $save(); }
    $st['miss'] = 0;
} else {
    $st['miss']++;
    if ($st['miss'] >= 3 && !$st['stopped'] && send($cfg, 'Self-Healing Site has STOPPED checking', [$d ? 'The board answers, but its last check was ' . ($last ? round(($now - $last) / 60) . ' minutes ago.' : 'never.') : 'The board has not answered for about 30 minutes.', 'Until it runs again nobody is watching the sites and broken pages are not put back.'])) { $st['stopped'] = 1; $save(); }
}
foreach ($d['sites'] ?? [] as $s) {
    $dom = $s['domain'];
    $seq = (int) ($st['seq'][$dom] ?? 0);
    $nums = array_column($s['alerts'], 'n');
    // lower numbers than last time: the board's storage gave an old answer, or its record was reset. Three in a row means reset
    if ($nums && max($nums) < $seq) { if (($st['low'][$dom] = ($st['low'][$dom] ?? 0) + 1) < 3) continue; $seq = 0; }
    unset($st['low'][$dom]);
    $new = array_values(array_filter($s['alerts'], static fn($a) => $a['n'] > $seq));
    if (!$new) { $st['seq'][$dom] = $seq; continue; }
    $hot = array_values(array_filter($new, static fn($a) => !empty($a['urgent'])));
    if ($hot && !send($cfg, count($hot) === 1 ? $hot[0]['msg'] : "$dom: " . count($hot) . ' alerts', array_column($hot, 'msg'))) continue; // try again in 10 minutes
    foreach ($new as $a) if (empty($a['urgent'])) $st['wait'][] = $a['msg'];
    $st['wait'] = array_slice($st['wait'], -60);
    $st['seq'][$dom] = max($nums);
    $save();
}

// 2. morning summary, 8 AM in your time zone, only when there is something in it
try { $zone = new DateTimeZone($cfg['timezone'] ?? 'UTC'); } catch (\Exception $e) { $zone = new DateTimeZone('UTC'); }
$local = (new DateTime("@$now"))->setTimezone($zone);
if ((int) $local->format('G') >= 8 && $st['digest'] !== $local->format('Y-m-d')) {
    if (!$st['wait'] || send($cfg, 'Self-Healing Site: ' . count($st['wait']) . (count($st['wait']) === 1 ? ' thing' : ' things') . ' to know this morning', $st['wait'])) { $st['wait'] = []; $st['digest'] = $local->format('Y-m-d'); }
}
$save();

}

// 3. 404 counts, about once an hour
$bare = static fn($x) => preg_replace('~^www\.~', '', strtolower((string) $x));
$mine = array_map($bare, array_keys(json_decode((string) @file_get_contents("$dir/sites.json"), true) ?: []));
if (is_file("$dir/agent-config.php")) $mine[] = $bare((require "$dir/agent-config.php")['domain'] ?? '');
$logs = array_merge(glob("$dir/404/*.log") ?: [], array_map(static fn($x) => substr($x, 0, -8), glob("$dir/404/*.log.sending") ?: []));
foreach (array_unique($logs) as $f) {
    $busy = "$f.sending";
    if (!is_file($busy)) {
        if ($now - (int) @filemtime("$f.stamp") < 3300) continue;
        rename($f, $busy);
    }
    $rows = [];
    $own = basename($f, '.log');
    foreach (file($busy, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $l) {
        [$day, $path, $ref] = explode("\t", $l) + ['', '', ''];
        if ($path === '') continue;
        $r = &$rows[$path];
        $r ??= ['path' => $path, 'n' => 0, 'first' => $day, 'refs' => []];
        $r['n']++; $r['last'] = $day;

        if ($ref !== '' && (count($r['refs']) < 20 || isset($r['refs'][$ref]))) $r['refs'][$ref] = ($r['refs'][$ref] ?? 0) + 1;
        unset($r);
    }
    foreach ($rows as &$r) { arsort($r['refs']); $r['refs'] = (object) array_slice($r['refs'], 0, 5); } unset($r);
    usort($rows, static fn($a, $b) => $b['n'] <=> $a['n']);
    $rows = array_slice($rows, 0, 300);
    // the board takes 400,000 characters at most: the least visited addresses go first
    while (strlen($s = (string) json_encode(['domain' => $own, 'rows' => $rows], JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE)) > 390000) $rows = array_slice($rows, 0, -10);
    $ans = call($cfg, '/api/404', $s, $code);
    if ($ans) { unlink($busy); touch("$f.stamp", $now); say("404s for $own: " . json_encode($ans)); }
    elseif ($code === 400 && $mine && !in_array($own, $mine, true)) { unlink($busy); touch("$f.stamp", $now); say("404s for $own dropped, it is another name for this server and not a site on the board"); }
    else say("404s for $own not taken, will retry");
}
