<?php
// Backlinks: opens the pages that link to this site once a day and says when a link is lost or changed.
if (!defined('SH')) { http_response_code(404); exit; }

const LINKS_MAX = 500;
const LINK_WALL = '~just a moment\.\.\.|cf-chl-|challenge-platform/h/|sgcaptcha|px-captcha|_incapsula_|datadome|verify (?:that )?you are (?:a )?human|enable javascript and cookies|access denied|pardon our interruption~i';

// one spelling for the same address: no scheme, www, query, fragment or last slash
function plain_url($u) { return preg_match('~^(?:https?:)?//([^/?#]+)([^?#]*)~i', (string) $u, $m) ? rtrim(preg_replace('~^www\.~', '', strtolower($m[1])) . $m[2], '/') : ''; }
function short_url($u) { return rtrim(preg_replace('~^https?://(www\.)?~i', '', (string) $u), '/'); }
function join_url($base, $to) { // where a redirect leads
    $to = trim($to); if (preg_match('~^https?://~i', $to)) return $to;
    if (!preg_match('~^(https?:)(//[^/?#]+)([^?#]*)~i', $base, $m)) return '';
    if (strpos($to, '//') === 0) return $m[1] . $to;
    if ($to !== '' && $to[0] === '/') return $m[1] . $m[2] . $to;
    return $m[1] . $m[2] . ($to !== '' && $to[0] === '?' ? $m[3] : preg_replace('~[^/]*$~', '', $m[3] ?: '/')) . $to;
}
function open_web($url) { // only addresses on the public internet, never the hosting's own network. Returns the checked address, or false
    if (getenv('SELFHEAL_LOCAL')) return '';
    $h = (string) parse_url($url, PHP_URL_HOST); if ($h === '' || $h[0] === '[') return false;
    $ips = filter_var($h, FILTER_VALIDATE_IP) ? [$h] : (@gethostbynamel($h) ?: []);
    foreach ($ips as $ip) if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) return false;
    return $ips ? $ips[0] : null; // null = nobody knows that name
}

// every link on the page: ['to', 'nf', 'text']
function links_in($html, $base) {
    $html = preg_replace(['~<!--.*?-->~s', '~<(script|template|style)\b.*?</\1\s*>~is'], '', $html); if ($html === null) return null;
    preg_match_all('~<a\s[^>]*>~i', $html, $m, PREG_OFFSET_CAPTURE); $o = [];
    foreach ($m[0] as $x) {
        $to = (string) attr($x[0], 'href'); if ($to === '' || $to[0] === '#' || preg_match('~^(mailto|tel|javascript|data):~i', $to)) continue;
        $in = substr($html, $x[1] + strlen($x[0]), 3000); $end = stripos($in, '</a'); if ($end !== false) $in = substr($in, 0, $end);
        $t = text_of($in); if ($t === '' && stripos($in, '<img') !== false) $t = '(picture)';
        $o[] = ['to' => join_url($base, $to), 'nf' => (bool) preg_match('~\b(nofollow|ugc|sponsored)\b~i', (string) attr($x[0], 'rel')), 'text' => strlen($t) > 120 ? preg_replace('~[\xc0-\xff][\x80-\xbf]*$~', '', substr($t, 0, 120)) : $t];
    }
    return $o;
}
// What the page looks like right now: s = ok, gone, down or blocked
function link_read($url, $host, $text = '') {
    $at = $url;
    for ($i = 0; ; $i++) {
        $ip = open_web($at); if (!is_string($ip)) return ['s' => 'down', 'why' => $ip === null ? 'the page doesn\'t open, its site can\'t be found' : 'the page sits on a private address'];
        $r = fetch($at, true, $ip); $to = in_array($r['c'], [301, 302, 303, 307, 308], true) ? header_of($r, 'Location') : ''; if ($to === '') break;
        $at = preg_replace('~#.*~s', '', join_url($at, $to)); if ($i >= 5 || $at === '') return ['s' => 'down', 'why' => 'the page redirects in circles'];
    }
    $c = $r['c']; $b = $r['b'];
    if ($c === 0) return ['s' => 'down', 'why' => 'the page doesn\'t open'];
    if (in_array($c, [401, 403, 406, 429, 451, 503, 520, 525, 999], true)) return ['s' => 'blocked', 'why' => "that site doesn't let the tool in (error $c)"];
    if ($c >= 400) return ['s' => 'down', 'why' => "the page gives error $c"];
    if (stripos($at, '/cgi-sys/suspendedpage') !== false || preg_match('~<title>\s*(account|site|website) (has been )?suspended~i', $b)) return ['s' => 'down', 'why' => 'that site\'s hosting is suspended'];
    $all = links_in($b, $at); if ($all === null) return ['s' => 'blocked', 'why' => 'the page could not be read'];
    $ours = array_values(array_filter($all, static function ($l) use ($host) { return host_of($l['to']) === $host; }));
    if (!$ours && ($c === 202 || strlen($b) < 500 || strlen($b) >= 3000000 || (strlen($b) < 60000 && preg_match(LINK_WALL, $b)))) return ['s' => 'blocked', 'why' => 'that site showed the tool an empty page or a robot check'];
    $robots = robots_of($r); preg_match_all('~<meta\b[^>]*>~i', substr($b, 0, 400000), $m); foreach ($m[0] as $t) if (preg_match('~^(robots|googlebot)$~i', (string) attr($t, 'name'))) $robots .= ' ' . attr($t, 'content');
    if (preg_match('~\b(nofollow|none)\b~i', $robots)) foreach ($ours as &$l) $l['nf'] = true; unset($l);
    if ($ours) return ['s' => 'ok', 'links' => array_slice($ours, 0, 40), 'ni' => blocks_index($robots)];
    $now = ''; if ($text !== '' && $text !== '(picture)') foreach ($all as $l) if ($l['text'] === $text && host_of($l['to']) !== '' && host_of($l['to']) !== host_of($at)) { $now = $l['to']; break; }
    return ['s' => 'gone', 'why' => $now !== '' ? 'the link now goes to ' . short_url($now) : (plain_url($at) !== plain_url($url) ? 'the page now sends visitors to ' . short_url($at) . ', and your link isn\'t there' : 'the link is gone from the page')];
}

// What is wrong, compared with how the link looked the first time: [kind, why, what was seen]
function link_judge($l, $r) {
    $want = $l['want'] ?? null;
    if ($r['s'] === 'gone' && !$want) return ['none', 'no link to your site was found on it. Check the address. Links that only appear through JavaScript can\'t be seen', null];
    if ($r['s'] !== 'ok') return [$r['s'], $r['why'], null];
    $score = static function ($x) use ($want) { return ($want && plain_url($x['to']) === plain_url($want['to']) ? 4 : 0) + ($want && $x['text'] === $want['text'] ? 2 : 0) + ($x['nf'] ? 0 : 1); };
    $best = $r['links'][0]; foreach ($r['links'] as $x) if ($score($x) > $score($best)) $best = $x;
    $best['ni'] = $r['ni'];
    if ($want && $best['ni'] && !$want['ni']) return ['noindex', 'the page now tells Google not to list it', $best];
    if ($want && plain_url($best['to']) !== plain_url($want['to'])) return ['moved', 'the link now goes to ' . short_url($best['to']) . ' instead of ' . short_url($want['to']), $best];
    if ($want && $best['nf'] && !$want['nf']) return ['nofollow', 'the link was switched to nofollow', $best];
    return ['ok', '', $best];
}
// Folds one reading into the record: [record, event]. A problem counts after 3 readings an hour apart, and a page that doesn't open gets half a day.
function link_fold($l, $r, $now, $hand = false) {
    [$k, $why, $seen] = link_judge($l, $r); $told = $l['told'] ?? ''; $l['t'] = $now;
    if ($k === 'blocked') {
        $l['b'] = ($l['b'] ?? 0) + 1; $l['next'] = $now + 86400; if ($told === '') { $l['k'] = 'blocked'; $l['why'] = $why; $l['bad'] = ''; $l['f'] = 0; }
        return [$l, $l['b'] === 7 && !$hand && !empty($l['want']) ? 'unread' : ''];
    }
    $l['b'] = 0;
    if ($k === 'ok') { if (empty($l['want'])) $l['want'] = $seen; return [['k' => 'ok', 'why' => '', 'bad' => '', 'f' => 0, 'told' => '', 'ok' => $now, 'seen' => $seen, 'next' => $now + 82800] + $l, $told !== '' ? 'back' : '']; }
    $same = ($l['bad'] ?? '') === $k; $l = ['k' => $k, 'why' => $why, 'bad' => $k, 'f' => $same ? $l['f'] + 1 : 1, 'since' => $same ? $l['since'] : $now, 'seen' => $seen] + $l; $event = '';
    if ($told !== $k && ($hand || $k === 'none' || ($l['f'] >= 3 && ($k !== 'down' || $now - $l['since'] >= 43200)))) { $l['told'] = $told = $k; $event = 'lost'; }
    $l['next'] = $now + ($told === $k ? 82800 : 3300);
    return [$l, $event];
}

function links_store($got, $hand = false) { // [id => reading]
    return locked(20, static function () use ($got, $hand) {
        $s = settings(); $st = state(); $all = load('links');
        foreach ($got as $id => $r) {
            if (!isset($all[$id])) continue; // taken off the list meanwhile
            [$l, $event] = link_fold($all[$id], $r, time(), $hand); $all[$id] = $l; $u = short_url($l['url']);
            if ($event === '') continue;
            $m = $event === 'back' ? "Your backlink on $u is fine again." : ($event === 'unread' ? "Your backlink on $u couldn't be checked for a week: $l[why]. Open the page yourself to be sure." : ($l['k'] === 'none' ? "$u: $l[why]." : "Your backlink on $u needs a look: $l[why]."));
            note($st, 'backlink', $m); if (!$hand) alert($st, $event === 'lost' && $l['k'] !== 'none', $m);
        }
        save('links', $all); if (!$hand) send_mail($s, $st); save('state', $st); return $all;
    });
}
function links_run() { // part of the 5-minute job, after the files. Other sites can be slow, so the board isn't locked while they answer.
    $now = time(); $due = array_filter(load('links'), static function ($l) use ($now) { return ($l['next'] ?? 0) <= $now; }); if (!$due) return;
    $h = fopen(data_dir() . '/links.lock', 'c'); if (!flock($h, LOCK_EX | LOCK_NB)) { fclose($h); return; }
    try {
        uasort($due, static function ($a, $b) { return ($a['next'] ?? 0) <=> ($b['next'] ?? 0); }); $host = site_host(settings()); $got = [];
        foreach (array_slice($due, 0, 12, true) as $id => $l) { if (time() - $now > 90) break; $got[$id] = link_read($l['url'], $host, $l['want']['text'] ?? ''); }
        links_store($got);
    } finally { flock($h, LOCK_UN); fclose($h); }
}
function link_now($id) {
    $l = load('links')[$id] ?? null; if (!$l) throw new Trouble('That page is no longer on the list.');
    $l = links_store([$id => link_read($l['url'], site_host(settings()), $l['want']['text'] ?? '')], true)[$id] ?? $l; $u = short_url($l['url']);
    return $l['k'] === 'ok' ? "$u: your link is in place." : "$u: $l[why].";
}
function links_bad($all) { return array_filter($all, static function ($l) { return ($l['told'] ?? '') !== ''; }); }

// ---- buttons ----
function links_add($s, &$st, $text) {
    $all = load('links'); $have = []; foreach ($all as $l) $have[$l['url']] = 1; $n = 0; $no = [];
    foreach (preg_split('~\s+~', trim($text), -1, PREG_SPLIT_NO_EMPTY) as $u) {
        if (!preg_match('~^https?://~i', $u)) $u = "https://$u"; $u = preg_replace('~#.*~s', '', $u);
        if (strlen($u) > 1000 || !preg_match('~^https?://[a-z0-9.-]+(:\d+)?([/?][^\s"<>\\\\]*)?$~i', $u) || !(strpos(host_of($u), '.') || getenv('SELFHEAL_LOCAL')) || !is_string(open_web($u))) { $no[] = short_url($u) . ' isn\'t a web address the tool can open'; continue; }
        if (host_of($u) === site_host($s)) { $no[] = short_url($u) . ' is your own site'; continue; }
        if (isset($have[$u])) { $no[] = short_url($u) . ' is on the list already'; continue; }
        if (count($all) >= LINKS_MAX) { $no[] = 'the list is full at ' . LINKS_MAX; break; }
        $have[$u] = 1; $all['b' . substr(sha1($u), 0, 14)] = ['url' => $u, 'added' => time(), 'next' => 0]; $n++;
    }
    if (!$n) throw new Trouble($no ? 'Nothing added: ' . few($no, 3) . '.' : 'Paste at least one address.');
    save('links', $all); $m = count_of($n, 'page') . ' added to your backlinks.'; note($st, 'backlink', $m);
    return $m . ' The first look happens within a few minutes.' . ($no ? ' Not added: ' . few($no, 3) . '.' : '');
}
function link_drop(&$st, $id) {
    $all = load('links'); if (!isset($all[$id])) return 'Already off the list.'; $l = $all[$id]; unset($all[$id]); save('links', $all);
    remember($st, ['what' => 'stopped watching this backlink', 'rel' => short_url($l['url']), 'link' => $id, 'was' => $l]); $m = short_url($l['url']) . ' is no longer watched.'; note($st, 'backlink', $m); return $m;
}
function link_accept(&$st, $id) { // the new state is how the link should look from now on
    $all = load('links'); $l = $all[$id] ?? null; if (!$l || empty($l['seen']) || !in_array($l['told'] ?? '', ['moved', 'nofollow', 'noindex'], true)) return 'Already settled.';
    remember($st, ['what' => 'accepted the changed backlink', 'rel' => short_url($l['url']), 'link' => $id, 'was' => $l]);
    $all[$id] = ['want' => $l['seen'], 'k' => 'ok', 'why' => '', 'bad' => '', 'f' => 0, 'told' => ''] + $l; save('links', $all); $m = short_url($l['url']) . ' is fine the way it is now.'; note($st, 'backlink', $m); return $m;
}
function link_undo($u) { $all = load('links'); $all[$u['link']] = $u['was']; save('links', $all); return "$u[rel] is back on your backlink list as it was."; }

// ---- the screen ----
function view_links($msg, $s) {
    $all = load('links'); $bad = links_bad($all); $rest = array_diff_key($all, $bad); $good = count(array_filter($all, static function ($l) { return ($l['k'] ?? '') === 'ok'; })); $n = count($all);
    $link = static function ($l) { return '<a href="' . e($l['url']) . '" target="_blank" rel="noopener noreferrer">' . e(short_url($l['url'])) . '</a>'; };
    $o = '<h1>' . (!$n ? 'Find out when a backlink disappears' : ($bad ? count_of(count($bad), 'backlink needs', 'backlinks need') . ' a look' : ($good === $n ? ($n === 1 ? 'Your backlink is in place' : "All $n backlinks are in place") : "$good of $n backlinks are in place"))) . '</h1>' . say($msg);
    $o .= $n ? '<p>Each page is opened once a day. When something looks wrong, it\'s checked again for a few hours before you get an email.</p>' : '<p>Paste the pages that link to you, like paid links, guest posts and listings. Each one is opened once a day. You get an email when your link is gone, goes somewhere else or turns nofollow, and when the page is down or hidden from Google.</p>';
    if ($bad) {
        $o .= '<ul class="held">'; foreach ($bad as $id => $l) $o .= '<li class="urgent"><h3>' . $link($l) . '</h3><p>' . e(ucfirst($l['why'])) . '.</p>' . (!empty($l['want']) ? '<p>It was a link to ' . e(short_url($l['want']['to'])) . ($l['want']['text'] !== '' ? ' on the words "' . e($l['want']['text']) . '"' : '') . (!empty($l['ok']) ? ', last seen right ' . ago($l['ok']) : '') . '.</p>' : '') . '<div class="do">' . button('linkcheck', 'Check it now', ['id' => $id]) . (in_array($l['told'], ['moved', 'nofollow', 'noindex'], true) ? button('linkok', 'It\'s fine like this', ['id' => $id], 'second') : '') . button('linkdrop', 'Stop watching', ['id' => $id], 'second') . '</div></li>'; $o .= '</ul>';
    }
    $o .= '<h2>' . ($n ? 'Add more pages' : 'Your backlinks') . '</h2><form method="post" class="fields">' . csrf() . area('urls', 'Pages that link to you', [], 'One address per line, the page the link is on. Up to ' . LINKS_MAX . '.') . '<button name="do" value="linkadd">Watch these</button></form>';
    if ($rest) {
        uasort($rest, static function ($a, $b) { return [($a['k'] ?? '') === 'ok', short_url($a['url'])] <=> [($b['k'] ?? '') === 'ok', short_url($b['url'])]; }); $o .= '<h2>Watching</h2><ul class="adds">';
        foreach ($rest as $id => $l) {
            $k = $l['k'] ?? ''; $w = $l['want'] ?? null;
            $line = $k === '' ? 'Not looked at yet' : ($k === 'ok' ? 'Links to ' . (parse_url($l['seen']['to'], PHP_URL_PATH) ?: '/') . ($l['seen']['text'] !== '' ? ' on "' . $l['seen']['text'] . '"' : '') . ($w['nf'] ? ', nofollow' : '') . ($w['ni'] ? ', on a page hidden from Google' : '') . '. Checked ' . ago($l['t']) : ($k === 'blocked' ? 'Can\'t be checked: ' . $l['why'] . (!empty($l['ok']) ? '. Last seen right ' . ago($l['ok']) : '') : ucfirst($l['why']) . '. Checking again to be sure'));
            $o .= '<li><span>' . $link($l) . '<small>' . e($line) . '.</small></span><span>' . button('linkcheck', 'Check now', ['id' => $id], 'second') . button('linkdrop', 'Stop watching', ['id' => $id], 'plain') . '</span></li>';
        }
        $o .= '</ul>';
    }
    page('Backlinks', $o, 'links');
}
