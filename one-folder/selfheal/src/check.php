<?php
// The check that runs every 5 minutes: compare the site with its approved copies, repair, and collect what needs a yes.
if (!defined('SH')) { http_response_code(404); exit; }

const WIDER = 'The new version of this tool watches this file too. It may have been here all along. Keep it if you know it';
const HEAL_AFTER = 2; // a file has to be missing on two checks in a row, so an upload in progress is left alone
// Puts a file on the waiting list. Returns the reasons the owner hasn't been told yet, so a file that keeps changing is one email and not one per check.
// $calm = the owner is updating the site: a risky reason goes out without alarm then, so it doesn't count as told when it comes up again later.
function held(&$st, $rel, $h, $calm = false) {
    $was = $st['held'][$rel] ?? null; if ($was && $was['type'] !== $h['type']) $was = null;
    if ($was && ($was['sha'] ?? '') === ($h['sha'] ?? '')) return [];
    $key = static function ($w) { return preg_replace('~\d+~', '#', $w['m']); };
    $told = $was['said'] ?? []; $before = !empty($was['again']) && !isset($was['said']) ? array_map($key, $was['why']) : []; // what version 1.0 said about this very file
    $new = array_values(array_filter($h['why'], static function ($w) use ($told, $before, $key) { return !in_array($key($w), $told, true) && !in_array($key($w), $before, true); }));
    if ($was && ($was['sha'] ?? '') !== '') $st['old'][] = $was['sha'];
    $st['held'][$rel] = $h + ['said' => array_slice(array_values(array_unique(array_merge($told, array_map($key, array_filter($h['why'], static function ($w) use ($calm) { return !$calm || !$w['u']; }))))), -50), 't' => time()]; return $new;
}
function new_ground($s, $rel, $size) { // files version 1.0 didn't look at
    $own = own_dir($s['root']); return !in_array(ext($rel), array_merge(array_diff(SH_TEXT, ['xhtml', 'mjs']), $s['media'] ? SH_MEDIA : []), true) || (basename($rel)[0] === '.' && ext($rel) !== 'htaccess') || preg_match(SH_QUIET, $rel) || strpos($rel, '.shtmp') !== false || $size > SH_MAXFILE || ($own !== '' && strpos($rel, "$own/") === 0);
}
function fresh_start($s, $st, &$man) { // drops what must not be on the approved list, and reads records again that an older version made. True = something changed
    $did = false; $t = microtime(true);
    foreach ($man as $rel => $m) {
        if (unwatched($s, $rel) || (strpos($rel, "\u{FFFD}") !== false && !is_file("$s[root]/$rel"))) { unset($man[$rel]); $did = true; continue; } // an ignored file must not look like a missing one, and neither must a name 1.0 wrote down wrong
        if (empty($st['wide']) && ($m['code'] ?? 0) >= 300 && $m['code'] !== 401) { unset($man[$rel]['code']); $did = true; } // 1.0 took an error for how the page should be, and didn't note where a redirect went
        if (isset($m['sig']) && ($m['sig']['v'] ?? 0) !== SIG && microtime(true) - $t < 20 && ($b = blob_get($m['sha'])) !== null) { $man[$rel]['sig'] = signature($b, site_host($s)); $did = true; }
    }
    return $did;
}
function drawing_risks($s, $old, $new) { return array_values(array_filter(judge(signature($old, site_host($s)), signature($new, site_host($s)), true), static function ($x) { return $x['u']; })); } // an SVG picture can hold scripts
function pages_of($man) { $o = []; foreach ($man as $m) if (isset($m['at'])) $o[$m['at']] = $m['sig']['title']; return $o; }

const OVER = 'This site has more than 20,000 files now. The files you approved are still protected, and new program files are still reported, but other new files are not looked at. If you didn\'t add that many files, the site may be hacked. If you did, add big folders to the ignore list in Settings';
function run_check() {
    $mended = mend(); $s = settings(); $st = state(); $man = load('approved'); $now = time();
    $st['beat'] = $now;
    if ($mended) { $m = 'A file the tool keeps its records in was damaged (' . implode(', ', $mended) . '), so its spare copy is in use. A change you made on the board lately may be missing or may ask again.'; note($st, 'settings', $m); alert($st, true, $m); }
    if ($st['pause'] > $now) { save('state', $st); return 'paused'; }
    if ($st['pause']) { $st['pause'] = 0; $st['updated'] = 1; note($st, 'update', 'Update time is over. The next check lists what changed.'); }
    $manChanged = fresh_start($s, $st, $man); foreach ($st['held'] as $rel => $_) if (unwatched($s, $rel)) unset($st['held'][$rel]);
    if (empty($st['wide'])) foreach ($st['held'] as $rel => $h) if ($h['type'] !== 'gone') $st['held'][$rel] = ['sha' => '', 'again' => 1] + $h; // version 1.0 missed things, so what waits is judged again
    $full = date('i') < 5 || !is_file(data_dir() . '/scan.json');
    $cur = scan($s, load('scan'), $full, $man + $st['held'], $over); save('scan', $cur);
    if ($over && empty($st['over'])) { note($st, 'settings', OVER); alert($st, true, OVER); } $st['over'] = $over ? 1 : 0;
    $news = ['u' => [], 'n' => []]; $soft = $calm = !empty($st['updated']); $st['old'] = []; // $soft = no alarm for the file at hand
    $say = static function ($rel, $new) use (&$news, &$soft, &$st, &$cur) { if (!$new) return; if ($rel === '.htaccess' && rules_again($st, $cur[$rel][2] ?? '')) { $st['hush'] = $st['hush'] ?? 0; return; } $x = $new[0]; foreach ($new as $w) if ($w['u']) { $x = $w; break; } $news[$x['u'] && !$soft ? 'u' : 'n'][] = preg_replace('~[\x00-\x1f]~', '?', $rel) . ": $x[m]"; };

    // ---- missing files ----
    $gone = array_diff_key($man, $cur); $st['miss'] = array_intersect_key($st['miss'], $gone);
    foreach ($gone as $rel => $_) $st['miss'][$rel] = ($st['miss'][$rel] ?? 0) + 1;
    $many = count(array_filter(array_keys($gone), static function ($rel) use ($st) { return ($st['held'][$rel]['type'] ?? '') !== 'gone'; })) > max(5, count($man) * 0.3); $fixed = [];
    foreach ($gone as $rel => $m) {
        if ($st['miss'][$rel] < HEAL_AFTER && empty($st['updated'])) continue;
        $stuck = !empty($st['held'][$rel]['stuck']); if (($st['held'][$rel]['type'] ?? '') === 'gone' && !$stuck) continue; // one that couldn't be put back is tried again each time, and told once
        if (!$stuck) unset($st['held'][$rel]);
        $st['heals'][$rel] = array_values(array_filter($st['heals'][$rel] ?? [], static function ($t) use ($now) { return $t > $now - 86400; }));
        $why = !empty($st['updated']) ? 'It went away while you were updating the site' : (!$s['heal'] ? 'The file is missing' : ($many ? 'Many files vanished at once' : (count($st['heals'][$rel]) >= 3 ? 'It keeps disappearing, 3 times in a day' : '')));
        if ($why === '') {
            $body = blob_get($m['sha']); clearstatcache();
            try {
                if (file_exists("$s[root]/$rel")) throw new Trouble('Something with that name is there, but the tool can\'t read it.'); // only a missing file is put back without asking
                if ($body === null) throw new Trouble('Its saved copy is damaged.');
                site_write($s, $rel, $body, $m['mode']); $st['heals'][$rel][] = $now; $fixed[] = $rel; unset($st['miss'][$rel], $st['held'][$rel]);
                note($st, 'fixed', "$rel was missing and has been put back."); continue;
            } catch (Trouble $e) { $stuck = true; $why = 'It could not be put back. ' . $e->getMessage(); }
        }
        $u = empty($st['updated']);
        $say($rel, held($st, $rel, ['type' => 'gone', 'sha' => '', 'why' => [['u' => $u, 'm' => $why]], 'u' => $u] + ($stuck ? ['stuck' => 1] : []), $calm));
    }
    if ($fixed) alert($st, false, count_of(count($fixed), 'missing file') . ' put back: ' . few($fixed));
    $again = []; foreach ($st['held'] as $rel => $h) if ($h['type'] === 'gone' && isset($cur[$rel])) { unset($st['held'][$rel]); $again[$rel] = 1; }

    // ---- changed and new files ----
    $was = $st['young'] ?? []; $st['young'] = []; $wait = static function ($rel) use (&$st, $was, $cur, $calm) { if (isset($was[$rel])) return false; $st['young'][$rel] = $calm ? $cur[$rel][2] : 1; return true; }; // still being uploaded, but that excuse counts for one check only
    $young = static function ($t) use ($now) { return $t <= $now && $now - $t < 45; };
    foreach ($cur as $rel => $c) {
        $m = $man[$rel] ?? null; $soft = $calm || ($was[$rel] ?? 0) === $c[2]; // skipped as too young when the owner's update ended, and the same since
        if (!empty($c[4])) { // the records can't hold this name, so the file can only be pointed at
            $u = is_code($rel) || ext($rel) === 'htaccess'; $say($rel, held($st, $rel, ['type' => 'new', 'sha' => $c[2], 'why' => [['u' => $u, 'm' => ($u ? 'A program file' : 'A file') . ' with a name the tool can\'t handle (the signs after % are not readable text). Look at it in your hosting\'s file manager, then rename or delete it']], 'u' => $u, 'odd' => 1], $soft)); continue;
        }
        if ($m && $m['sha'] === $c[2]) { if (isset($st['held'][$rel]) || isset($again[$rel])) blob_put((string) site_read($s, $rel)); if (isset($st['held'][$rel])) { unset($st['held'][$rel]); note($st, 'cleared', "$rel matches its approved copy again."); } continue; }
        if (($st['held'][$rel]['sha'] ?? '') === $c[2]) continue;
        if ($young($c[1]) && !getenv('SELFHEAL_NOWAIT') && $wait($rel)) continue;
        if ($c[3] > SH_MAXFILE) { // too big to read each time, so it's only compared
            $u = true; $why = $m ? 'It is over 5 MB now, too big to check for hidden code' : 'A new program file over 5 MB appeared on the server'; if (!$m && empty($st['wide'])) { $u = false; $why = WIDER; }
            $say($rel, held($st, $rel, ['type' => $m ? 'changed' : 'new', 'sha' => $c[2], 'why' => [['u' => $u, 'm' => $why]], 'u' => $u], $soft)); continue;
        }
        try { $body = site_read($s, $rel); } catch (Trouble $e) { // one file with an impossible name must not stop the check for all the others
            $say($rel, held($st, $rel, ['type' => $m ? 'changed' : 'new', 'sha' => $c[2], 'why' => [['u' => true, 'm' => 'The tool can\'t handle this file\'s name or place. Look at it in your hosting\'s file manager, then rename or delete it']], 'u' => true, 'odd' => 1], $soft)); continue;
        }
        if ($body === null) continue;
        $sha = hash('sha256', $body); if ($sha !== $c[2] && $wait($rel)) continue;
        if (!$m) {
            $bad = ext($rel) === 'svg' && !is_code($rel) ? drawing_risks($s, '', $body) : [];
            if (!$bad && !is_code($rel) && (in_array(ext($rel), SH_MEDIA, true) || ext($rel) === 'css')) { $man[$rel] = entry($s, $rel, $body); $manChanged = true; continue; }
            $u = is_code($rel) || ext($rel) === 'htaccess'; $why = $u ? (is_code($rel) ? 'A new program file appeared on the server' : 'New server rules appeared') : (is_page($rel) ? 'New page' : 'New file');
            if (empty($st['wide']) && new_ground($s, $rel, 0)) { $u = false; $why = WIDER; }
            $why = [['u' => $u, 'm' => $why]];
            if (is_page($rel)) foreach (judge(signature('', site_host($s)), signature($body, site_host($s)), true) as $x) if (strpos($x['m'], 'Spam') === 0 || $x['m'] === TANGLED || $x['m'] === WIDE) { $why[] = $x; $u = true; }
            if ($bad) { $why = array_merge([['u' => true, 'm' => 'A new drawing holds code']], $bad); $u = true; }
            blob_put($body); $say($rel, held($st, $rel, ['type' => 'new', 'sha' => $sha, 'why' => $why, 'u' => $u], $soft));
            continue;
        }
        $copy = blob_get($m['sha']); $old = (string) $copy;
        if (ext($rel) === 'htaccess' && $copy !== null && norm_ht($old) === norm_ht($body)) { $man[$rel] = entry($s, $rel, $body); $manChanged = true; unset($st['held'][$rel]); continue; }
        if (is_page($rel)) {
            $why = judge($copy !== null ? signature($old, site_host($s)) : $m['sig'], signature($body, site_host($s)), wild($s['feed'], $rel) || wild($s['feed'], ltrim($m['at'], '/')));
            if (!$why) { $man[$rel] = entry($s, $rel, $body, $m) + $m; $manChanged = true; unset($st['held'][$rel]); continue; }
            $d = first_change(text_of($old), text_of($body));
        } else { $why = judge_file($rel, $old, $body); if (ext($rel) === 'svg' && $copy !== null) $why = array_merge(drawing_risks($s, $old, $body), $why); $d = in_array(ext($rel), SH_MEDIA, true) ? null : line_change($old, $body); }
        $u = (bool) array_filter($why, static function ($x) { return $x['u']; });
        blob_put($body); $say($rel, held($st, $rel, ['type' => 'changed', 'sha' => $sha, 'why' => $why, 'u' => $u, 'diff' => $d], $soft));
    }
    foreach ($st['held'] as $rel => $h) if ($h['type'] !== 'gone' && !isset($cur[$rel])) { if (!isset($man[$rel])) unset($st['held'][$rel]); }
    if ($news['u']) alert($st, true, 'Needs you now: ' . few($news['u'], 8));
    if ($news['n']) alert($st, false, 'Waiting for your OK: ' . few($news['n'], 8));
    unset($st['updated']); $st['wide'] = 1; $old = $st['old']; unset($st['old']);
    $st['bad'] = $s['webcheck'] ? array_intersect_key($st['bad'], $man) : [];
    if ($manChanged) save('approved', $man);

    if ($s['webcheck']) web_check($s, $st, $man);
    if (!isset($st['held']['.htaccess'])) unset($st['hush']); elseif (isset($st['hush']) && ++$st['hush'] > 3) { unset($st['hush']); alert($st, true, 'Needs you now: .htaccess: The server rules file changed again, and this time it stays that way'); } // not put back within a few checks, so it's not the same old story
    take_dead($s, $st, $man);
    if ($s['map'] && $now - ($st['map']['t'] ?? 0) > 3300) { require_once __DIR__ . '/map.php'; map_job($s, $st, $man); }
    if (($st['tidy'] ?? '') !== date('Y-m-d')) { $st['tidy'] = date('Y-m-d'); blobs_tidy($man, $st); }
    send_mail($s, $st);
    save('state', $st);
    if ($old) { $keep = blobs_used($man, $st); foreach ($old as $sha) if (!isset($keep[$sha])) @unlink(blob_file($sha)); } // versions that were replaced while they waited
    return 'ok';
}
function few($a, $n = 5) { return implode($n > 5 ? "\n  " : ', ', array_slice($a, 0, $n)) . (count($a) > $n ? ' and ' . (count($a) - $n) . ' more' : ''); }

// ---- open the pages as a visitor would ----
function shut_out($r) { return $r['c'] === 0 || header_of($r, 'cf-mitigated') !== '' || (in_array($r['c'], [403, 429, 503], true) && stripos($r['b'], 'Just a moment') !== false); }
const RULES_FIRST = 'The server rules (.htaccess) have a change waiting for your OK, so look at that change first';
const HIDDEN = 'the server tells Google not to list it';
function can_be_meant($b) { return $b['why'] === HIDDEN || !empty($b['moved']) || !empty($b['away']) || (($b['c'] ?? 0) >= 400 && $b['c'] < 500); } // a hidden, closed or moved page can be on purpose, a server error can't
function visit($s, $m) { // opens a page like a visitor and goes along with redirects as long as they stay on this site
    $u = $s['base'] . at_url($m['at']); $path = static function ($u) { return rtrim(rawurldecode((string) parse_url($u, PHP_URL_PATH)), '/'); };
    $first = $r = fetch($u); $v = ['r' => $r, 'c' => $r['c'], 'err' => '', 'to' => '', 'away' => '', 'end' => $r['c'], 'at' => $m['at']]; // 'to' = the page of this site it ends on, 'away' = the other site it goes to, 'end' = the last answer, 'at' = where it was
    for ($i = 0; in_array($r['c'], [301, 302, 303, 307, 308], true) && ($to = header_of($r, 'Location')) !== ''; $i++) {
        $v['away'] = other_site($to, site_host($s));
        if ($v['away'] !== '') { // with the page there, because one site can belong to many people
            $x = ltrim(preg_replace('~^[a-z]+:~i', '', strtr(trim($to), '\\', '/')), '/'); $x = substr($x, 0, strcspn($x, '?#')); $v['away'] .= preg_replace('~[^!-\~]~', '?', rtrim(substr($x, strcspn($x, '/')), '/')); $v['err'] = "it sends visitors to $v[away]"; return $v; }
        if ($i > 5) { $v['err'] = 'it sends visitors in circles'; return $v; }
        $u = join_url($u, $to); $r = fetch($u); $v['end'] = $r['c'];
    }
    $v['r'] = ['h' => $r['h'], 'b' => $first['b'], 'c' => $first['c']];
    if ($i) { if ($r['c'] !== 200) $v['err'] = 'it sends visitors to ' . ($path($u) ?: '/') . ', which ' . ($r['c'] ? "answers with error $r[c]" : 'gives no answer'); else { $v['at'] = rawurldecode((string) parse_url($u, PHP_URL_PATH)) ?: '/'; if ($path($u) === rtrim($m['at'], '/')) $v['c'] = 200; else $v['to'] = $path($u) ?: '/'; } } // the same address with https or www is the same page
    return $v;
}
function bare_at($p) { return preg_replace(['~/+$~', '~\.x?html?$~i', '~(^|/)index$~i'], '', (string) $p); } // /bread, /bread/ and /bread.html are one page, and so are / and /index.html
function own_pages($man) { $o = []; foreach ($man as $rel => $m) if (isset($m['at'])) $o[bare_at($m['at'])] = $o[bare_at("/$rel")] = 1; elseif (preg_match('~\.php$~i', $rel)) $o["/$rel"] = $o[bare_at('/' . substr($rel, 0, -4))] = 1; return $o; }
// What is wrong with what a visitor got: '' = nothing, 'moved' = another approved page opens instead, 'astray' = something on this site that isn't an approved page
function verdict($v, $m, $own) {
    $new = $v['to'] !== '' && ($m['to'] ?? '') !== $v['to'];
    if ($v['away'] !== '' && ($m['away'] ?? '') === $v['away']) return ''; // the owner said it should go there
    if ($v['err'] !== '') return $v['err'];
    if ($v['c'] !== 200 && $v['to'] === '' && $v['c'] !== ($m['code'] ?? 200)) return $v['c'] ? "it answers with error $v[c]" : 'it gives no answer';
    if ($new && !isset($own[bare_at($v['to'])])) return 'astray';
    return blocks_index(robots_of($v['r'])) && empty($m['hid']) ? HIDDEN : ($new ? 'moved' : '');
}
function is_down($v, $m) { return $v['end'] === 0 || ($v['end'] >= 400 && $v['end'] !== ($m['code'] ?? 200)) || ($v['away'] !== '' && ($m['away'] ?? '') !== $v['away']); } // no page at all, or somebody else's
// Puts the approved server rules back when they make the page work and the live ones don't. True = they stay. False = the rules aren't the cause.
function try_rules($s, $m, $own, $ht, $copy, $live) {
    $put = static function ($from, $to, $mode = null) use ($s) { if (site_read($s, '.htaccess') !== $from) throw new Trouble('They changed while the tool was testing.'); site_write($s, '.htaccess', $to, $mode); wait_rules(); };
    $good = static function () use ($s, $m, $own) { return in_array(verdict(visit($s, $m), $m, $own), ['', 'moved'], true); };
    $put($live, $copy, $ht['mode']); if (!$good()) { if ($live !== null) $put($copy, $live); return false; }
    if ($live === null) return true;
    $put($copy, $live); if ($good()) return false; // it works with the newer rules too, so something else was wrong for a moment
    $put($live, $copy, $ht['mode']); return true;
}
const PUT_BACK = 'server rules put back by the tool';
function rules_today($st) { return count(array_filter($st['rules']['t'] ?? [], static function ($t) { return $t > time() - 86400; })); } // how often the approved rules were put back in a day
function rules_again($st, $sha) { $n = rules_today($st); return $n && (in_array($sha, $st['rules']['v'] ?? [], true) || ($n >= 3 && ($st['rules']['told'] ?? 0) > time() - 86400)); } // something keeps writing the same thing, so it isn't news
function rules_back(&$st, $at, $why, $live, $ht) { // tells about a repair of the server rules, and lets the owner undo it
    $r = ($st['rules'] ?? []) + ['t' => [], 'v' => [], 'told' => 0]; if (!rules_today($st)) $r['v'] = [];
    $r['t'] = array_slice(array_merge(array_filter($r['t'], static function ($t) { return $t > time() - 86400; }), [time()]), -300); $n = count($r['t']); $mine = '';
    if ($live !== null) {
        $sha = blob_put($live); $r['v'] = array_slice(array_values(array_unique(array_merge($r['v'], [$sha]))), -20); $mine = ' If the newer rules were yours, you can get them back on the History screen.';
        if (!array_filter($st['undo'], static function ($u) use ($sha, $ht) { return $u['what'] === PUT_BACK && $u['before'] === $sha && $u['after'] === $ht['sha']; })) remember($st, ['what' => PUT_BACK, 'rel' => '.htaccess', 'before' => $sha, 'after' => $ht['sha'], 'man' => $ht]);
        $k = 0; $st['undo'] = array_values(array_filter($st['undo'], static function ($u) use (&$k) { return $u['what'] !== PUT_BACK || ++$k <= 5; })); // so they can't push out what the owner did
    }
    if ($n < 3) { $m = "$at was broken: $why. The newer server rules (.htaccess) caused that, so the tool put the approved ones back, and the page works again.$mine"; note($st, 'fixed', $m); alert($st, true, $m); }
    elseif ($r['told'] <= time() - 86400) {
        $r['told'] = time(); $m = "It keeps coming back: the server rules (.htaccess) were changed and put back $n times in a day. The last time, $at was broken: $why. Something on the server writes them, so find out what: look for program files you don't know, change your hosting and FTP passwords, and ask your hosting for help. The tool goes on putting the approved rules back, and you hear about it at most once a day.$mine"; note($st, 'fixed', $m); alert($st, true, $m);
    } else { $st['log'] = array_values(array_filter($st['log'], static function ($l) { return empty($l['loop']); })); note($st, 'fixed', "The server rules keep changing. The approved ones were put back $n times in the last day."); $st['log'][0]['loop'] = 1; } // one line that is kept up to date
    $st['rules'] = $r;
}
function web_check($s, &$st, &$man) {
    $all = array_keys(array_filter($man, static function ($m) { return isset($m['at']); })); if (!$all) return;
    usort($all, static function ($a, $b) use ($man) { return [$man[$a]['at'] !== '/', $a] <=> [$man[$b]['at'] !== '/', $b]; });
    $pick = [$all[0]]; for ($i = 0; $i < min(8, count($all) - 1); $i++) $pick[] = $all[1 + ($st['turn'] + $i) % (count($all) - 1)];
    $st['turn'] = ($st['turn'] + 8) % max(1, count($all) - 1);
    $pick = array_values(array_unique(array_merge($pick, array_slice(array_intersect(array_keys($st['bad']), $all), 0, 8)))); $moved = false; $on = $off = []; $own = own_pages($man); $looked = $lost = 0; $soon = $wait = []; foreach ($st['held'] as $x => $h) if ($h['type'] === 'new' && !$h['u'] && is_page($x)) $wait[bare_at("/$x")] = 1; // $wait = new pages that wait for an OK
    $cured = false;
    $ht = $man['.htaccess'] ?? null; $copy = $ht ? blob_get($ht['sha']) : null; $rules = static function () use ($s, $copy) { $live = site_read($s, '.htaccess'); return [$live, $copy !== null && ($live === null || norm_ht($live) !== norm_ht($copy)) ? substr(sha1(norm_ht($live)), 0, 12) : '']; };
    $known = getenv('SELFHEAL_NOWAIT') || ($st['held']['.htaccess']['t'] ?? time()) < time() - 30; // the server may still use the old rules in the first seconds
    [$live, $other] = $rules(); if ($other === '') $st['fine'] = []; // 'fine' = pages that worked with the rules that wait for an OK, so those rules can't be what breaks them
    foreach ($pick as $i => $rel) {
        if (!is_file($s['root'] . '/' . $rel)) { if ($i === 0) unset($st['down']); continue; } // the file check deals with that
        $v = visit($s, $man[$rel]); $r = $v['r'];
        if ($i === 0 && shut_out($r) && $st['web'] !== 'ok') { $st['web'] = 'no'; return; } // this host won't let the site open itself
        if (shut_out($r) && $r['c'] !== 0) continue;
        if ($i === 0 && $r['c'] > 0) $st['web'] = 'ok';
        if ($i === 0) { // when the home page (or the first page there is) fails and so do others, the whole site is down: one message, and the other pages don't count
            $was = !empty($st['down']); $down = is_down($v, $man[$rel]) && ($man[$rel]['at'] === '/' || count($pick) > 1);
            if ($down && !$was) foreach (array_slice($pick, 1, 3) as $x) if (is_file("$s[root]/$x") && !is_down(visit($s, $man[$x]), $man[$x])) { $down = false; break; }
            if ($down) $st['down'] = 1; else unset($st['down']);
            if ($down || $was) foreach ($st['bad'] as $x => $b) if ($x !== $rel && empty($b['told'])) unset($st['bad'][$x]);
        }
        $down = !empty($st['down']); if ($down && $i) break;
        if ($other === '' && !isset($st['held']['.htaccess']) && ($ht || $live === null) && $man[$rel]['at'] !== '/') { // the approved server rules are in place, so they decide what a page's address is
            $was = $man[$rel]['at']; $new = static function ($at) use (&$st, &$man, $rel, $was) { foreach (['left', 'txt'] as $k) if (isset($st['map'][$k][$was])) { $st['map'][$k][$at] = $st['map'][$k][$was]; unset($st['map'][$k][$was]); } $man[$rel]['at'] = $at; };
            if ($v['c'] === 404 && ($p = address($s, $rel, (string) blob_get($man[$rel]['sha']))) !== $was) { $x = visit($s, ['at' => $p]); if ($x['c'] === 200) { $new($p); $v = $x; $r = $v['r']; $moved = true; } } // /bread is gone, but /bread.html works
            elseif ($v['to'] !== '' && $man[$rel]['sig']['canonical'] === '' && bare_at($v['to']) === bare_at($was) && !isset(pages_of($man)[$v['at']])) { $new($v['at']); $man[$rel]['code'] = $v['c'] = 200; $v['to'] = ''; unset($man[$rel]['to']); $moved = true; } // the server uses /bread for bread.html
        }
        $looked++;
        if (!isset($man[$rel]['code'])) { // the first look is how the page should be, unless it's an error page or opens something that isn't approved
            if ($r['c'] === 0) continue;
            if (($v['c'] < 400 && $v['err'] === '' && ($v['to'] === '' || isset($own[bare_at($v['to'])]))) || $r['c'] === 401) { $man[$rel]['code'] = $v['c']; if ($v['to'] !== '') $man[$rel]['to'] = $v['to']; if (blocks_index(robots_of($r)) && !isset($st['held']['.htaccess'])) $man[$rel]['hid'] = 1; $moved = true; }
        }
        $why = verdict($v, $man[$rel], $own); $b = $st['bad'][$rel] ?? ['n' => 0, 't' => time()]; $first = $man[$rel]['at'] === '/' ? 'the home page' : $man[$rel]['at'];
        if ($why === '' || $why === 'moved') { if ($other !== '' && $known) $st['fine'][$rel] = $other; if (!empty($b['told']) && empty($b['moved'])) { $m = !empty($b['down']) ? "The site is back: $first works again." : $man[$rel]['at'] . ' works again.'; note($st, 'up', $m); alert($st, true, $m); $b = ['n' => 0, 't' => time()]; } }
        if ($why === '') { if ($v['c'] === 200 && ($man[$rel]['code'] ?? 200) >= 400 && $other === '' && !isset($st['held']['.htaccess']) && ($ht || $live === null)) { $man[$rel]['code'] = 200; $moved = true; } if (($b['moved'] ?? 0) === 2) $cured = true; unset($st['bad'][$rel]); continue; }
        if ($why === 'moved' || $why === 'astray') {
            $kind = $why === 'moved' ? 1 : 2; $asked = $kind === 2 && $man[$rel]['at'] !== '/' && isset($wait[bare_at($v['to'])]); if ($kind === 2 && !$asked) $lost++;
            if ($kind === 1 && $other === '' && !isset($st['held']['.htaccess'])) { $man[$rel]['code'] = $v['c']; $man[$rel]['to'] = $v['to']; $moved = true; unset($st['bad'][$rel]); note($st, 'kept', $man[$rel]['at'] . " sends visitors to $v[to] now. That is one of your approved pages, and your approved server rules are in place, so it's fine."); continue; }
            if (($b['moved'] ?? 0) !== $kind || ($b['to'] ?? '') !== $v['to']) $b = ['n' => 0, 't' => $b['t']];
            $b['n']++; $b = ['c' => $v['c'], 'to' => $v['to'], 'why' => $kind === 1 ? "it sends visitors to $v[to], and that page works" : "it opens $v[to], which " . ($asked ? 'waits for your OK' : "isn't one of your approved pages"), 'moved' => $kind] + $b;
            if ($b['n'] > 1 && empty($b['told'])) { $b['told'] = 1; if ($kind === 1) $on[] = $man[$rel]['at'] . " to $v[to]"; elseif ($asked) $soon[] = $man[$rel]['at'] . " opens $v[to]"; else $off[$man[$rel]['at']] = $man[$rel]['at'] . " opens $v[to]"; } $st['bad'][$rel] = $b; continue;
        }
        if (!empty($b['moved']) || ($v['away'] !== '' && strtok($v['away'], '/') !== strtok($b['away'] ?? '', '/'))) $b = ['n' => 0, 't' => time()]; // another site than before is news
        $b['away'] = $v['away']; $b['n']++; $b['c'] = $v['c']; $b['why'] = $why; $st['bad'][$rel] = $b;
        if ($b['n'] < 2 || (!empty($b['told']) && empty($b['stuck']))) continue;
        $stuck = ''; $ask = isset($st['held']['.htaccess']) && ($st['fine'][$rel] ?? null) !== $other; // the waiting rules may be the cause, unless the test below says they aren't
        if ($s['heal'] && $other !== '' && ($st['fine'][$rel] ?? '') !== $other) try { // the page file is fine and the rules are not
            if (try_rules($s, $man[$rel], $own, $ht, $copy, $live)) {
                rules_back($st, $man[$rel]['at'], $why, $live, $ht); unset($st['bad'][$rel], $st['held']['.htaccess'], $st['down']); [$live, $other] = $rules(); $st['fine'] = []; if ($down) break; continue;
            }
            $ask = false; if (in_array(verdict(visit($s, $man[$rel]), $man[$rel], $own), ['', 'moved'], true)) { $st['fine'][$rel] = $other; unset($st['bad'][$rel]); if (!empty($b['told'])) { $m = $man[$rel]['at'] . ' works again.'; note($st, 'up', $m); alert($st, true, $m); } continue; }
        } catch (Trouble $e) { $stuck = $e->getMessage(); [$live, $other] = $rules(); }
        elseif ($s['heal'] && $ht && $copy === null && ($live === null || hash('sha256', $live) !== $ht['sha'])) $stuck = 'Their saved copy is damaged.';
        $told = !empty($b['told']); $st['bad'][$rel]['told'] = 1; $st['bad'][$rel]['stuck'] = $stuck !== ''; $st['bad'][$rel]['rules'] = $ask; if ($down) $st['bad'][$rel]['down'] = 1; if ($told) continue; // tried again each time, told once
        $m = ($down ? ($v['away'] !== '' || ($v['end'] >= 400 && $v['end'] < 500) ? 'Visitors don\'t reach your site any more. ' : 'The site is down. ') . ucfirst($first) . " is broken: $why. " : $man[$rel]['at'] . " is broken: $why. ") . ($stuck !== '' ? "The approved server rules could not be put back. $stuck" : ($ask ? RULES_FIRST . '.' : 'Its file matches the approved copy, so the cause is somewhere else, like the hosting itself.') . (can_be_meant($b) ? ' If you set this up yourself, press "It\'s meant to be like this" on the board.' : ''));
        note($st, 'down', $m); alert($st, true, $m);
    }
    if ($on) { $m = count_of(count($on), 'page now sends', 'pages now send') . ' visitors to another page of your site: ' . few($on) . '. The new server rules do that, and they wait for your OK.'; note($st, 'moved', $m); alert($st, false, $m); }
    if ($soon) { $m = count_of(count($soon), 'page now opens', 'pages now open') . ' a new page that waits for your OK: ' . few($soon) . '. Keep the new page if it\'s yours.'; note($st, 'moved', $m); alert($st, false, $m); }
    if ($off && empty($st['astray'])) { // the hosting may have put its own page in place of the site
        $all = isset($off['/']) || ($lost > 1 && $lost * 2 > $looked); if ($all) $st['astray'] = 1;
        $m = (isset($off['/']) ? 'The home page now ' . substr($off['/'], 2) . ', and that isn\'t' : ($all ? 'Most of your pages now open' : count_of(count($off), 'page now opens', 'pages now open')) . ' something that isn\'t') . ' one of your approved pages' . (isset($off['/']) ? '' : ': ' . few(array_values($off))) . '. ' . ($other === '' && !isset($st['held']['.htaccess']) ? 'Your server rules didn\'t change, so ask your hosting what did.' : 'The server rules changed too, so look at that change first.') . ' If you did this yourself, press "It\'s meant to be like this" on the board.';
        note($st, 'down', $m); alert($st, $all, $m);
    }
    if (!empty($st['astray']) && !array_filter($st['bad'], static function ($b) { return ($b['moved'] ?? 0) === 2; })) { unset($st['astray']); if ($cured) { $m = 'Your pages open as they should again.'; note($st, 'up', $m); alert($st, true, $m); } }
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
