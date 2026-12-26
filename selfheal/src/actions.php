<?php
// What the buttons do. Every one of them can be undone.
if (!defined('SH')) { http_response_code(404); exit; }

function remember(&$st, $u) { array_unshift($st['undo'], $u + ['t' => time(), 'id' => bin2hex(random_bytes(6))]); $st['undo'] = array_slice($st['undo'], 0, 40); }
function same_as_held($s, $h, $rel) { $b = site_read($s, $rel); if ($b === null || hash('sha256', $b) !== $h['sha']) throw new Trouble("$rel changed again since this page was opened. The next check will show the new version."); return $b; }

function act_keep(&$st, &$man, $s, $rel) {
    $h = $st['held'][$rel] ?? null; if (!$h) return 'Already settled.';
    $old = $man[$rel] ?? null;
    if ($h['type'] === 'gone') { if (site_read($s, $rel) !== null) throw new Trouble("$rel is back already."); unset($man[$rel], $st['miss'][$rel]); remember($st, ['what' => 'let go', 'rel' => $rel, 'before' => $old['sha'], 'after' => null, 'man' => $old]); $msg = "$rel stays gone."; }
    else { $b = same_as_held($s, $h, $rel); $man[$rel] = entry($s, $rel, $b) + ($old ? array_diff_key($old, ['sig' => 1, 'at' => 1]) : []); remember($st, ['what' => $old ? 'kept the change' : 'kept the new file', 'rel' => $rel, 'before' => $old['sha'] ?? null, 'after' => $h['sha'], 'man' => $old]); $msg = $old ? "$rel: your change is now the approved copy." : "$rel is approved and protected from now on."; }
    unset($st['held'][$rel]); note($st, 'kept', $msg); return $msg;
}
function act_back(&$st, &$man, $s, $rel) {
    $h = $st['held'][$rel] ?? null; if (!$h) return 'Already settled.';
    if ($h['type'] === 'new') {
        $b = same_as_held($s, $h, $rel); blob_put($b); if (!@unlink(inside($s['root'], $rel))) throw new Trouble("$rel could not be removed. Check the folder's permissions.");
        remember($st, ['what' => 'removed the new file', 'rel' => $rel, 'before' => $h['sha'], 'after' => null, 'man' => null]); $msg = "$rel was removed. A copy is kept, so you can undo it.";
    } else {
        $m = $man[$rel]; $body = blob_get($m['sha']); if ($body === null) throw new Trouble("The saved copy of $rel is damaged, so nothing was changed.");
        if ($h['type'] === 'changed') same_as_held($s, $h, $rel);
        if ($rel === '.htaccess') write_rules($s, $body, null); else site_write($s, $rel, $body, $m['mode']);
        remember($st, ['what' => 'put the old copy back', 'rel' => $rel, 'before' => $h['type'] === 'gone' ? null : $h['sha'], 'after' => $m['sha'], 'man' => $m]); $msg = "$rel: the approved copy is back.";
    }
    unset($st['held'][$rel], $st['miss'][$rel]); note($st, 'put back', $msg); return $msg;
}
function act_undo(&$st, &$man, $s, $id) {
    foreach ($st['undo'] as $i => $u) if ($u['id'] === $id) {
        if (isset($u['link'])) $msg = link_undo($u);
        elseif ($u['what'] === 'redirect') { set_rules($st, $man, $s, array_values(array_filter(redirects(site_read($s, '.htaccess')), static function ($r) use ($u) { return !same_addr($r['from'], $u['from']); })), ['from' => $u['from'], 'to' => $u['to'], 'gone' => true]); $msg = "The redirect from $u[from] is gone."; }
        else {
            $rel = $u['rel']; $now = site_read($s, $rel);
            if (($now === null ? null : hash('sha256', $now)) !== $u['after']) throw new Trouble("$rel changed since then, so this can't be undone safely.");
            $body = $u['before'] === null ? null : blob_get($u['before']); if ($u['before'] !== null && $body === null) throw new Trouble('The copy needed for this is no longer kept.');
            if ($body !== null) { if ($rel === '.htaccess') write_rules($s, $body, null); else site_write($s, $rel, $body, $u['man']['mode'] ?? null); }
            elseif ($u['what'] === 'put the old copy back' && $now !== null) @unlink(inside($s['root'], $rel));
            if ($u['man']) $man[$rel] = $u['man']; else unset($man[$rel]);
            unset($st['held'][$rel], $st['miss'][$rel]); $msg = "$rel is back to how it was before.";
        }
        array_splice($st['undo'], $i, 1); note($st, 'undone', $msg); return $msg;
    }
    throw new Trouble('That one can no longer be undone.');
}

// ---- server rules: written, tried out, and taken straight back when they fail ----
function write_rules($s, $new, $test) {
    $old = site_read($s, '.htaccess'); $before = fetch($s['base'] . '/')['c'];
    if ($before === 0 && $test) throw new Trouble('This hosting doesn\'t let the tool open your site, so new rules can\'t be tested. Nothing was changed.');
    site_write($s, '.htaccess', $new); $bad = '';
    for ($i = 0; $i < 4; $i++) {
        wait_rules(); $bad = ''; $home = fetch($s['base'] . '/')['c'];
        if ($before === 200 && $home !== 200) $bad = 'the home page stopped working';
        elseif ($test) $bad = $test();
        if ($bad === '') return;
    }
    if ($old === null) @unlink(inside($s['root'], '.htaccess')); else site_write($s, '.htaccess', $old);
    throw new Trouble("The new rules didn't pass their test ($bad), so the old ones went straight back.");
}
function rules_ready($st) { if (isset($st['held']['.htaccess'])) throw new Trouble('The server rules have a change waiting for your OK. Settle that first.'); }
function set_rules(&$st, &$man, $s, $list, $t) {
    rules_ready($st); $new = with_redirects((string) site_read($s, '.htaccess'), $s['base'], $list);
    write_rules($s, $new, static function () use ($s, $t) { $r = fetch($s['base'] . $t['from']); $right = $r['c'] === 301 && header_of($r, 'Location') === $s['base'] . $t['to']; return (empty($t['gone']) ? $right : !$right) ? '' : "the old address answers $r[c]"; });
    $man['.htaccess'] = entry($s, '.htaccess', $new);
}
function act_redirect(&$st, &$man, $s, $from, $to) {
    $from = rtrim((string) $from, '/'); $list = redirects(site_read($s, '.htaccess'));
    if ($bad = redirect_problem($from, $to, array_keys(pages_of($man)), $list)) throw new Trouble($bad);
    $list[] = ['from' => $from, 'to' => $to]; set_rules($st, $man, $s, $list, ['from' => $from, 'to' => $to]);
    remember($st, ['what' => 'redirect', 'from' => $from, 'to' => $to]); $msg = "$from now sends visitors to $to."; note($st, 'redirect', $msg); return $msg;
}
// Dead address list: the server shows our small page for a missing address, which notes it and then shows the site's own 404 page
function dead_on($s) { return strpos((string) site_read($s, '.htaccess'), E0) !== false; }
function act_dead(&$st, &$man, $s, $on) {
    rules_ready($st); $ht = (string) site_read($s, '.htaccess'); $cfg = load('settings'); $new = cut_block($ht, E0, E1);
    $tool = substr(tool_dir(), strlen($s['root'])); if (strpos(tool_dir() . '/', $s['root'] . '/') !== 0) throw new Trouble('This only works when the tool sits inside the site folder.');
    if ($on) {
        $was = preg_match_all('~^\s*ErrorDocument\s+404\s+"?([^"\r\n]+?)"?\s*$~mi', $new, $m) ? end($m[1]) : (is_file($s['root'] . '/404.html') ? '/404.html' : '');
        if ($was !== '' && !preg_match('~^/[^?]+\.html?$~i', $was)) throw new Trouble("Your 404 page is $was, which isn't an HTML file. Add this line at its top instead: <?php @include '" . tool_dir() . "/src/seen404.php'; ?>");
        $cfg['page404'] = ltrim($was, '/'); save('settings', $cfg);
        $new = rtrim($new) . ($new === '' ? '' : "\n") . E0 . "\nErrorDocument 404 $tool/missing.php\n" . E1 . "\n";
    }
    write_rules($s, $new, static function () use ($s, $on) { $r = fetch($s['base'] . '/no-such-page-' . bin2hex(random_bytes(4))); if ($r['c'] !== 404) return "a missing page answers $r[c]"; return (header_of($r, 'X-Self-Heal') !== '') === $on ? '' : 'the server ignored the new rule'; });
    $man['.htaccess'] = entry($s, '.htaccess', $new); $msg = $on ? 'Dead addresses are being noted from now on.' : 'Dead addresses are no longer noted.'; note($st, 'settings', $msg); return $msg;
}

function act($do, $in) {
    if ($do === 'linkcheck') return link_now((string) ($in['id'] ?? '')); // opens another site, so it takes the lock only to save
    return locked(12, static function () use ($do, $in) {
        $s = settings(); $st = state(); $man = load('approved'); $rel = (string) ($in['rel'] ?? '');
        switch ($do) {
            case 'keep': $msg = act_keep($st, $man, $s, $rel); break;
            case 'back': $msg = act_back($st, $man, $s, $rel); break;
            case 'keepall': case 'backall':
                $n = 0; $err = []; $type = (string) ($in['type'] ?? '');
                foreach (array_keys(array_filter($st['held'], static function ($h) use ($type) { return $h['type'] === $type; })) as $r) { try { $do === 'keepall' ? act_keep($st, $man, $s, $r) : act_back($st, $man, $s, $r); $n++; } catch (Trouble $e) { $err[] = $e->getMessage(); } }
                $msg = count_of($n, 'file') . ' settled.' . ($err ? ' ' . $err[0] : ''); break;
            case 'undo': $msg = act_undo($st, $man, $s, (string) ($in['id'] ?? '')); break;
            case 'redirect': $msg = act_redirect($st, $man, $s, (string) ($in['from'] ?? ''), (string) ($in['to'] ?? '')); break;
            case 'hide': $p = (string) ($in['from'] ?? ''); $st['hide'][$p] = 1; $msg = "$p stays a missing page."; break;
            case 'deadon': $msg = act_dead($st, $man, $s, true); break;
            case 'deadoff': $msg = act_dead($st, $man, $s, false); break;
            case 'pause': $st['pause'] = time() + 3600; $msg = 'Go ahead and update your site. Nothing is put back for the next hour.'; note($st, 'update', 'You started an update.'); break;
            case 'resume': $st['pause'] = 1; $msg = 'Welcome back. The next check lists what changed, so you can approve it.'; break;
            case 'linkadd': $msg = links_add($s, $st, (string) ($in['urls'] ?? '')); break;
            case 'linkdrop': $msg = link_drop($st, (string) ($in['id'] ?? '')); break;
            case 'linkok': $msg = link_accept($st, (string) ($in['id'] ?? '')); break;
            case 'mapmake': case 'mapadd': require_once __DIR__ . '/map.php'; $msg = $do === 'mapmake' ? map_make($s, $st, $man) : map_add($s, $st, $man, (string) ($in['at'] ?? '')); break;
            default: throw new Trouble('That button isn\'t known.');
        }
        save('approved', $man); save('state', $st); return $msg;
    });
}
function approve_everything() { // the first set of approved copies
    return locked(12, static function () {
        $s = settings(); $cur = scan($s, [], true); $man = [];
        foreach ($cur as $rel => $c) { $b = site_read($s, $rel); if ($b !== null) $man[$rel] = entry($s, $rel, $b); }
        save('scan', $cur); save('approved', $man); $st = state(); $st['held'] = []; $st['since'] = time(); note($st, 'kept', count_of(count($man), 'file') . ' approved as the good copies.');
        require_once __DIR__ . '/map.php'; map_first($s, $st, $man); save('state', $st); return $man;
    });
}
