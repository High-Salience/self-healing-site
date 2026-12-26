<?php
// The check that runs every 5 minutes: compare the site with its approved copies, repair, and collect what needs a yes.
if (!defined('SH')) { http_response_code(404); exit; }

const HEAL_AFTER = 2; // a file has to be missing on two checks in a row, so an upload in progress is left alone
function held(&$st, $rel, $h) { $was = $st['held'][$rel] ?? null; if ($was && $was['type'] === $h['type'] && ($was['sha'] ?? '') === ($h['sha'] ?? '')) return false; $st['held'][$rel] = $h + ['t' => time()]; return true; }
function pages_of($man) { $o = []; foreach ($man as $m) if (isset($m['at'])) $o[$m['at']] = $m['sig']['title']; return $o; }

function run_check() {
    $s = settings(); $st = state(); $man = load('approved'); $now = time();
    $st['beat'] = $now;
    if ($st['pause'] > $now) { save('state', $st); return 'paused'; }
    if ($st['pause']) { $st['pause'] = 0; $st['updated'] = 1; note($st, 'update', 'Update time is over. The next check lists what changed.'); }
    $full = date('i') < 5 || !is_file(data_dir() . '/scan.json');
    $cur = scan($s, load('scan'), $full); save('scan', $cur);
    $news = ['u' => [], 'n' => []]; $calm = !empty($st['updated']); $say = static function ($h, $line) use (&$news, $calm) { $news[$h && !$calm ? 'u' : 'n'][] = $line; };

    // ---- missing files ----
    $big = false; foreach (array_diff_key($man, $cur) as $rel => $_) if (is_file("$s[root]/$rel") && !is_link("$s[root]/$rel") && filesize("$s[root]/$rel") > SH_MAXFILE) { unset($man[$rel], $st['held'][$rel]); $big = true; note($st, 'settings', "$rel is over 5 MB now, too big to watch."); }
    $gone = array_diff_key($man, $cur); $st['miss'] = array_intersect_key($st['miss'], $gone);
    foreach ($gone as $rel => $_) $st['miss'][$rel] = ($st['miss'][$rel] ?? 0) + 1;
    $many = count($gone) > max(5, count($man) * 0.3); $fixed = [];
    foreach ($gone as $rel => $m) {
        if ($st['miss'][$rel] < HEAL_AFTER && empty($st['updated'])) continue;
        if (($st['held'][$rel]['type'] ?? '') === 'gone') continue;
        unset($st['held'][$rel]);
        $st['heals'][$rel] = array_values(array_filter($st['heals'][$rel] ?? [], static function ($t) use ($now) { return $t > $now - 86400; }));
        $why = !empty($st['updated']) ? 'It went away while you were updating the site' : (!$s['heal'] ? 'The file is missing' : ($many ? 'Many files vanished at once' : (count($st['heals'][$rel]) >= 3 ? 'It keeps disappearing, 3 times in a day' : '')));
        if ($why === '') {
            $body = blob_get($m['sha']);
            try {
                if ($body === null) throw new Trouble('Its saved copy is damaged.');
                site_write($s, $rel, $body, $m['mode']); $st['heals'][$rel][] = $now; $fixed[] = $rel; unset($st['miss'][$rel]);
                note($st, 'fixed', "$rel was missing and has been put back."); continue;
            } catch (Trouble $e) { $why = 'It is missing and could not be put back. ' . $e->getMessage(); }
        }
        $u = empty($st['updated']);
        if (held($st, $rel, ['type' => 'gone', 'sha' => '', 'why' => [['u' => $u, 'm' => $why]], 'u' => $u])) $say($u, "$rel: $why");
    }
    if ($fixed) alert($st, false, count_of(count($fixed), 'missing file') . ' put back: ' . few($fixed));
    foreach ($st['held'] as $rel => $h) if ($h['type'] === 'gone' && isset($cur[$rel])) unset($st['held'][$rel]);

    // ---- changed and new files ----
    $manChanged = $big; $young = static function ($t) use ($now) { return $t <= $now && $now - $t < 45; }; // still being uploaded
    foreach ($cur as $rel => $c) {
        $m = $man[$rel] ?? null;
        if ($m && $m['sha'] === $c[2]) { if (isset($st['held'][$rel])) { unset($st['held'][$rel]); note($st, 'cleared', "$rel matches its approved copy again."); } continue; }
        if (($st['held'][$rel]['sha'] ?? '') === $c[2]) continue;
        if ($young($c[1]) && !getenv('SELFHEAL_NOWAIT')) continue;
        $body = site_read($s, $rel); if ($body === null) continue;
        $sha = hash('sha256', $body); if ($sha !== $c[2]) continue;
        if (!$m) {
            if (in_array(ext($rel), SH_MEDIA, true) || ext($rel) === 'css') { $man[$rel] = entry($s, $rel, $body); $manChanged = true; continue; }
            $u = is_code($rel) || ext($rel) === 'htaccess'; $why = $u ? (is_code($rel) ? 'A new program file appeared on the server' : 'New server rules appeared') : (is_page($rel) ? 'New page' : 'New file');
            $why = [['u' => $u, 'm' => $why]];
            if (is_page($rel)) foreach (judge(signature('', site_host($s)), $sig = signature($body, site_host($s)), true) as $x) if (strpos($x['m'], 'Spam') === 0) { $why[] = $x; $u = true; }
            blob_put($body); if (held($st, $rel, ['type' => 'new', 'sha' => $sha, 'why' => $why, 'u' => $u])) $say($u, "$rel: " . $why[count($why) - 1]['m']);
            continue;
        }
        $old = (string) blob_get($m['sha']);
        if (ext($rel) === 'htaccess' && norm_ht($old) === norm_ht($body)) { $man[$rel] = entry($s, $rel, $body); $manChanged = true; unset($st['held'][$rel]); continue; }
        if (is_page($rel)) {
            $why = judge($m['sig'], signature($body, site_host($s)), wild($s['feed'], $rel) || wild($s['feed'], ltrim($m['at'], '/')));
            if (!$why) { $man[$rel] = entry($s, $rel, $body) + $m; $manChanged = true; unset($st['held'][$rel]); continue; }
            $d = first_change(text_of($old), text_of($body));
        } else { $why = judge_file($rel, $old, $body); $d = in_array(ext($rel), SH_MEDIA, true) ? null : line_change($old, $body); }
        $u = (bool) array_filter($why, static function ($x) { return $x['u']; });
        blob_put($body); if (held($st, $rel, ['type' => 'changed', 'sha' => $sha, 'why' => $why, 'u' => $u, 'diff' => $d])) $say($u, "$rel: " . $why[0]['m']);
    }
    foreach ($st['held'] as $rel => $h) if ($h['type'] !== 'gone' && !isset($cur[$rel])) { if (!isset($man[$rel])) unset($st['held'][$rel]); }
    if ($news['u']) alert($st, true, 'Needs you now: ' . few($news['u'], 8));
    if ($news['n']) alert($st, false, 'Waiting for your OK: ' . few($news['n'], 8));
    unset($st['updated']);
    if ($manChanged) save('approved', $man);

    if ($s['webcheck']) web_check($s, $st, $man);
    take_dead($s, $st, $man);
    if ($s['map'] && $now - ($st['map']['t'] ?? 0) > 3300) { require_once __DIR__ . '/map.php'; map_job($s, $st, $man); }
    if (($st['tidy'] ?? '') !== date('Y-m-d')) { $st['tidy'] = date('Y-m-d'); blobs_tidy($man, $st); }
    send_mail($s, $st);
    save('state', $st);
    return 'ok';
}
function few($a, $n = 5) { return implode($n > 5 ? "\n  " : ', ', array_slice($a, 0, $n)) . (count($a) > $n ? ' and ' . (count($a) - $n) . ' more' : ''); }

// ---- open the pages as a visitor would ----
function shut_out($r) { return $r['c'] === 0 || header_of($r, 'cf-mitigated') !== '' || (in_array($r['c'], [403, 429, 503], true) && stripos($r['b'], 'Just a moment') !== false); }
function web_check($s, &$st, &$man) {
    $all = array_keys(array_filter($man, static function ($m) { return isset($m['at']); })); if (!$all) return;
    usort($all, static function ($a, $b) use ($man) { return [$man[$a]['at'] !== '/', $a] <=> [$man[$b]['at'] !== '/', $b]; });
    $pick = [$all[0]]; for ($i = 0; $i < min(8, count($all) - 1); $i++) $pick[] = $all[1 + ($st['turn'] + $i) % (count($all) - 1)];
    $st['turn'] = ($st['turn'] + 8) % max(1, count($all) - 1);
    $pick = array_values(array_unique(array_merge($pick, array_slice(array_intersect(array_keys($st['bad']), $all), 0, 8)))); $moved = false;
    foreach ($pick as $i => $rel) {
        if (!is_file($s['root'] . '/' . $rel)) continue; // the file check deals with that
        $r = fetch($s['base'] . $man[$rel]['at']);
        if ($i === 0 && shut_out($r) && $st['web'] !== 'ok') { $st['web'] = 'no'; return; } // this host won't let the site open itself
        if (shut_out($r) && $r['c'] !== 0) continue;
        if ($i === 0 && $r['c'] > 0) $st['web'] = 'ok';
        if (!isset($man[$rel]['code'])) { if ($r['c'] === 0) continue; $man[$rel]['code'] = $r['c']; $moved = true; continue; }
        $hid = blocks_index(header_of($r, 'X-Robots-Tag')) && empty($man[$rel]['hid']); $good = $r['c'] === $man[$rel]['code'] || $r['c'] === 200;
        if ($good && !$hid) { if (!empty($st['bad'][$rel]['told'])) { note($st, 'up', $man[$rel]['at'] . ' works again.'); alert($st, true, $man[$rel]['at'] . ' works again.'); } unset($st['bad'][$rel]); continue; }
        $b = $st['bad'][$rel] ?? ['n' => 0, 't' => time()]; $b['n']++; $b['why'] = $good ? 'the server tells Google not to list it' : ($r['c'] ? "it answers with error $r[c]" : 'it gives no answer'); $st['bad'][$rel] = $b;
        if ($b['n'] < 2 || !empty($b['told'])) continue;
        $ht = $man['.htaccess'] ?? null; $live = site_read($s, '.htaccess');
        if ($s['heal'] && $ht && ($live === null || norm_ht($live) !== norm_ht(blob_get($ht['sha'])))) { // the page file is fine and the rules are not
            site_write($s, '.htaccess', (string) blob_get($ht['sha']), $ht['mode']); wait_rules();
            $r2 = fetch($s['base'] . $man[$rel]['at']);
            if ($r2['c'] === $man[$rel]['code'] && !blocks_index(header_of($r2, 'X-Robots-Tag'))) {
                unset($st['bad'][$rel], $st['held']['.htaccess']); $m = $man[$rel]['at'] . " was broken ($b[why]). The approved server rules were put back and it works again.";
                note($st, 'fixed', $m); alert($st, true, $m); continue;
            }
            if ($live !== null) site_write($s, '.htaccess', $live);
        }
        $st['bad'][$rel]['told'] = 1; $m = $man[$rel]['at'] . " is broken: $b[why]. Its file matches the approved copy, so the cause is somewhere else, like the hosting itself.";
        note($st, 'down', $m); alert($st, true, $m);
    }
    if ($moved) save('approved', $man);
}
function wait_rules() { sleep((int) (getenv('SELFHEAL_PAUSE') !== false ? getenv('SELFHEAL_PAUSE') : 3)); } // some servers take a few seconds to read new rules

// ---- dead addresses visitors ran into ----
function take_dead($s, &$st, $man) {
    $f = data_dir() . '/dead.log'; if (!is_file($f)) return;
    $t = "$f.now"; if (!@rename($f, $t)) return; $pages = array_keys(pages_of($man));
    foreach (file($t, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $l) {
        $c = explode("\t", $l); if (count($c) !== 3 || !preg_match(OK_ADDR, $c[1])) continue;
        $p = rtrim($c[1], '/') ?: '/'; foreach ($pages as $x) if (same_addr($x, $p)) continue 2;
        $d = $st['dead'][$p] ?? ['n' => 0, 'from' => []]; $d['n']++; $d['last'] = $c[0];
        if ($c[2] !== '' && count($d['from']) < 5 && !in_array($c[2], $d['from'], true)) $d['from'][] = $c[2];
        $st['dead'][$p] = $d;
    }
    @unlink($t);
    uasort($st['dead'], static function ($a, $b) { return $b['n'] <=> $a['n']; }); $old = date('Y-m-d', time() - 60 * 86400);
    $st['dead'] = array_slice(array_filter($st['dead'], static function ($d) use ($old) { return $d['last'] >= $old; }), 0, 400, true);
}
function dead_list($st, $list) { // worth asking about: 3 visits, or a page that links there
    return array_filter($st['dead'], static function ($d, $p) use ($st, $list) { foreach ($list as $r) if (same_addr($r['from'], $p)) return false; return !isset($st['hide'][$p]) && ($d['n'] >= 3 || $d['from']); }, ARRAY_FILTER_USE_BOTH);
}

// ---- email: urgent at once, the rest once a day ----
function send_mail($s, &$st) {
    if (!$st['alerts'] || $s['email'] === '') return;
    $u = array_filter($st['alerts'], static function ($a) { return $a['u']; }); $daily = $st['digest'] !== date('Y-m-d') && (int) date('G') >= 8;
    if (!$u && !$daily) return;
    $send = $daily ? $st['alerts'] : $u; $host = site_host($s);
    $body = implode("\n\n", array_map(static function ($a) { return '- ' . $a['m']; }, $send)) . "\n\nOpen your board: " . board_url($s) . "\n";
    if (!mail_out($s, ($u ? "$host needs a look" : "$host daily update"), $body)) { $st['mail'] = 'no'; return; }
    $st['mail'] = 'ok'; if ($daily) $st['digest'] = date('Y-m-d');
    $st['alerts'] = $daily ? [] : array_values(array_filter($st['alerts'], static function ($a) { return !$a['u']; }));
}
