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
function call($cfg, $path, $body = null) {
    $h = ['Authorization: Bearer ' . $cfg['token'], 'User-Agent: self-healing-mailer', 'Connection: close'];
    if ($body !== null) $h[] = 'Content-Type: application/json';
    $c = stream_context_create(['http' => ['method' => $body === null ? 'GET' : 'POST', 'header' => implode("\r\n", $h), 'content' => (string) $body, 'timeout' => 40, 'follow_location' => 0]]);
    $r = @file_get_contents($cfg['board'] . $path, false, $c);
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
    say(($ok ? 'sent ' : 'NOT sent ') . $id . ' ' . $plain);
    return $ok;
}

if (in_array('--test', $argv, true)) { send($cfg, 'Self-Healing Site: test email', ['This is a test. Alerts from your board will arrive like this one.']); exit; }

$sf = "$dir/state.json";
$st = json_decode((string) @file_get_contents($sf), true) ?: [];
$st += ['seq' => [], 'wait' => [], 'miss' => 0, 'stopped' => 0, 'digest' => ''];

if (empty($cfg['only404'])) { // another host's mailer sends the emails
// 1. alerts
$d = call($cfg, '/api/alerts');
$last = $d ? max(array_merge([0], array_map(static fn($s) => (int) strtotime((string) $s['last_run']), $d['sites']))) : 0;
if ($d && $now - $last < 3600) {
    if ($st['stopped'] && send($cfg, 'Self-Healing Site: checks are running again', ['The board is checking your sites again.'])) $st['stopped'] = 0;
    $st['miss'] = 0;
} else {
    $st['miss']++;
    if ($st['miss'] >= 3 && !$st['stopped'] && send($cfg, 'Self-Healing Site has STOPPED checking', [$d ? 'The board answers, but its last check was ' . ($last ? round(($now - $last) / 60) . ' minutes ago.' : 'never.') : 'The board has not answered for about 30 minutes.', 'Until it runs again nobody is watching the sites and broken pages are not put back.'])) $st['stopped'] = 1;
}
foreach ($d['sites'] ?? [] as $s) {
    $dom = $s['domain'];
    $seq = (int) ($st['seq'][$dom] ?? 0);
    $nums = array_column($s['alerts'], 'n');
    if ($nums && max($nums) < $seq) $seq = 0; // the board's record was reset
    $new = array_values(array_filter($s['alerts'], static fn($a) => $a['n'] > $seq));
    if (!$new) { $st['seq'][$dom] = $seq; continue; }
    $hot = array_values(array_filter($new, static fn($a) => !empty($a['urgent'])));
    if ($hot && !send($cfg, count($hot) === 1 ? $hot[0]['msg'] : "$dom: " . count($hot) . ' alerts', array_column($hot, 'msg'))) continue; // try again in 10 minutes
    foreach ($new as $a) if (empty($a['urgent'])) $st['wait'][] = $a['msg'];
    $st['wait'] = array_slice($st['wait'], -60);
    $st['seq'][$dom] = max($nums);
}

// 2. morning summary, 8 AM in your time zone, only when there is something in it
$local = (new DateTime("@$now"))->setTimezone(new DateTimeZone($cfg['timezone'] ?? 'UTC'));
if ((int) $local->format('G') >= 8 && $st['digest'] !== $local->format('Y-m-d')) {
    if (!$st['wait'] || send($cfg, 'Self-Healing Site: ' . count($st['wait']) . (count($st['wait']) === 1 ? ' thing' : ' things') . ' to know this morning', $st['wait'])) { $st['wait'] = []; $st['digest'] = $local->format('Y-m-d'); }
}
file_put_contents("$sf.tmp", json_encode($st)) && rename("$sf.tmp", $sf);

}

// 3. 404 counts, about once an hour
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
    $ans = call($cfg, '/api/404', json_encode(['domain' => $own, 'rows' => array_slice($rows, 0, 300)]));
    if ($ans) { unlink($busy); touch("$f.stamp", $now); say("404s for $own: " . json_encode($ans)); }
    else say("404s for $own not taken, will retry");
}
