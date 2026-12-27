<?php
// The sitemap: approved new pages go in, dead and hidden pages come out, and a page's date moves when its content does.
if (!defined('SH')) { http_response_code(404); exit; }

function content_key($html) { // the same words, links and pictures give the same key; menus, scripts and cache stamps don't count
    $hd = explode('</head>', $html, 2)[0]; $top = (preg_match('~<title[^>]*>(.*?)</title>~is', $hd, $t) ? $t[1] : '') . "\n" . (preg_match('~<meta\s+name=["\']description["\']\s+content="([^"]*)"~i', $hd, $d) ? $d[1] : '');
    $b = explode('</header>', $html, 2); $b = $b[1] ?? $html; $cut = strrpos($b, '<footer'); if ($cut !== false) $b = substr($b, 0, $cut);
    $b = preg_replace(['~<(script|style|noscript|template)\b.*?</\1>~is', '~<!--.*?-->~s'], '', $b) ?? $b; // a search that gave up leaves the text as it is
    $b = preg_replace_callback('~<([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*)?>~', static function ($m) { preg_match_all('~\s(href|src)=["\']([^"\']*)["\']~', $m[2] ?? '', $a, PREG_SET_ORDER); $o = ''; foreach ($a as $x) $o .= " $x[1]=" . preg_replace('~[?&]v=[^&]*~', '', $x[2]); return "<$m[1]$o>"; }, $b) ?? $b;
    return substr(sha1($top . "\n" . trim(preg_replace('~\s++~', ' ', $b) ?? $b)), 0, 16);
}
function own_date($html) { $d = ''; if (preg_match_all('~"dateModified"\s*:\s*"(\d{4}-\d\d-\d\d)~', $html, $m)) foreach ($m[1] as $x) if ($x <= date('Y-m-d')) $d = max($d, $x); return $d; }
function map_can() { return function_exists('simplexml_load_string'); }
const MAP_NO = 'PHP\'s SimpleXML is switched off on this hosting, and the sitemap work needs it';
function map_read($s) { // [files => xml, main, list address => file]
    if (!map_can()) return [[], '', []];
    $root = $s['root']; $q = []; $rb = (string) @file_get_contents("$root/robots.txt");
    preg_match_all('~^[ \t]*+sitemap:[ \t]*+(\S++)~mi', $rb, $m); foreach ($m[1] as $u) if (host_of($u) === site_host($s)) $q[] = ltrim((string) parse_url($u, PHP_URL_PATH), '/');
    $q[] = 'sitemap.xml'; $files = []; $list = []; $main = '';
    while ($q) {
        $f = array_shift($q); if (isset($files[$f]) || count($files) > 60 || !preg_match('~^[A-Za-z0-9._/-]+\.xml$~', $f) || strpos($f, '..') !== false || !is_file("$root/$f")) continue;
        $x = (string) file_get_contents("$root/$f"); if (@simplexml_load_string($x) === false) continue;
        $files[$f] = $x; if ($main === '') $main = $f; preg_match_all('~<loc>([^<]++)</loc>~', $x, $l);
        foreach ($l[1] as $u) { $u = trim(unent($u)); if ($u === '') continue; $p = rawurldecode(parse_url($u, PHP_URL_PATH) ?: '/'); if (host_of($u) !== site_host($s)) continue; if (strpos($x, '<sitemapindex') !== false) $q[] = ltrim($p, '/'); else $list[rtrim($p, '/') ?: '/'] = [$f, $u]; }
    }
    return [$files, $main, $list];
}
function map_open($s, $st, $man) { // approved pages Google may list, untouched since: address => file
    $o = [];
    foreach ($man as $rel => $m) {
        if (!isset($m['at']) || isset($st['held'][$rel]) || $m['sig']['title'] === '' || preg_match('~(^|/)(404|google[0-9a-f]{8,})\.html?$~i', $rel) || blocks_index($m['sig']['robots'])) continue;
        $c = $m['sig']['canonical']; if ($c !== '' && !same_addr(rawurldecode(parse_url($c, PHP_URL_PATH) ?: '/'), $m['at'])) continue;
        $o[$m['at']] = $rel;
    }
    return $o;
}
function map_first($s, &$st, $man) { // pages the owner's sitemap leaves out today are left out on purpose until told otherwise
    [$files, , $list] = map_read($s); $st['map'] = ['t' => 0, 'left' => [], 'gone' => [], 'txt' => [], 'log' => []] + (map_can() ? [] : ['first' => 1]);
    if ($files) foreach (map_open($s, $st, $man) as $at => $_) if (!isset($list[rtrim($at, '/') ?: '/'])) $st['map']['left'][$at] = 1;
}
function sent_on($m) { return !empty($m['hid']) || !empty($m['away']) || (($m['to'] ?? '') !== '' && bare_at($m['to']) !== bare_at($m['at'])); } // the owner is fine with it being hidden, or with sending visitors to another page
function map_url($s, $at, $day) { return '<url><loc>' . htmlspecialchars($s['base'] . at_url($at), ENT_XML1) . '</loc><lastmod>' . $day . '</lastmod></url>'; }
function map_write($s, &$man, $f, $x, $was = null) { if (site_read($s, $f) !== $was) throw new Trouble("$f changed in the meantime, so it was left alone"); if (@simplexml_load_string($x) === false) throw new Trouble("$f would not have been valid, so it was left alone."); site_write($s, $f, $x); $man[$f] = entry($s, $f, $x); }
function map_log(&$st, $line) { array_unshift($st['map']['log'], ['t' => time(), 'm' => $line]); $st['map']['log'] = array_slice($st['map']['log'], 0, 30); note($st, 'sitemap', $line); }
const MAP_HEAD = '<?xml version="1.0" encoding="UTF-8"?>' . "\n" . '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">';

function map_make($s, &$st, &$man) {
    if (!map_can()) throw new Trouble(MAP_NO . '. You can switch it on in your hosting panel, under PHP extensions.');
    if (map_read($s)[0] || is_file($s['root'] . '/sitemap.xml')) throw new Trouble('This site already has a sitemap.');
    $o = array_filter(map_open($s, $st, $man), static function ($rel) use ($man) { return !sent_on($man[$rel]); }); if (!$o) throw new Trouble('There are no pages to list yet.'); ksort($o); $x = MAP_HEAD;
    foreach ($o as $at => $rel) $x .= "\n" . map_url($s, $at, own_date((string) site_read($s, $rel)) ?: date('Y-m-d', (int) filemtime($s['root'] . '/' . $rel)));
    map_write($s, $man, 'sitemap.xml', $x . "\n</urlset>\n"); $st['map']['left'] = []; map_log($st, 'sitemap.xml was made with ' . count_of(count($o), 'page') . '.');
    return 'Your sitemap is at ' . $s['base'] . '/sitemap.xml. Submit it once in Google Search Console.';
}
function map_add($s, &$st, &$man, $at) { if (!isset($st['map']['left'][$at])) throw new Trouble('That page isn\'t on the list any more.'); unset($st['map']['left'][$at]); $st['map']['t'] = 0; return "$at goes into the sitemap at the next check."; }

function map_job($s, &$st, &$man) {
    if (!map_can()) { $st['map']['why'] = MAP_NO; return; }
    if (!empty($st['map']['first'])) map_first($s, $st, $man); // SimpleXML was off at setup, so the list is read now
    $st['map'] += ['left' => [], 'gone' => [], 'txt' => [], 'log' => []]; $st['map']['t'] = time(); $st['map']['why'] = '';
    [$files, $main, $list] = map_read($s); $st['map']['n'] = count($list); $st['map']['file'] = $main;
    if (!$files) return;
    foreach ($files as $f => $_) if (isset($st['held'][$f]) || !isset($man[$f])) { $st['map']['why'] = $f . (wild($s['skip'], $f) ? ' is on your list of files to ignore' : ' has a change waiting for your OK'); return; }
    foreach ($files as $f => $x) if (hash('sha256', $x) !== $man[$f]['sha']) { $st['map']['why'] = "$f changed since the last check"; $st['map']['t'] = 0; return; } // nobody has seen that yet, so it isn't touched
    $was = $files; $o = map_open($s, $st, $man); $today = date('Y-m-d'); $index = strpos($files[$main], '<sitemapindex') !== false; $canOpen = $st['web'] === 'ok';
    // out: gone or hidden, seen twice, checked as a visitor, and never many at once
    $dead = []; $byAt = []; $bare = $same = []; foreach ($man as $rel => $m) if (isset($m['at'])) { $byAt[rtrim($m['at'], '/') ?: '/'] = $rel; $bare["/$rel"] = $bare[preg_replace('~\.x?html?$~i', '', "/$rel")] = $rel; }
    foreach ($list as $k => $_) if (($x = $byAt[$k] ?? $bare[$k] ?? '') !== '') unset($st['map']['left'][$man[$x]['at']]); // it is listed, so it isn't left out
    $other = array_values(array_filter(array_keys($list), static function ($k) use ($byAt, $bare) { return !isset($byAt[$k]) && isset($bare[$k]); })); // listed at another address than the page has now: those are opened too, 60 per run
    $turn = $st['map']['turn'] ?? 0; if ($turn >= count($other)) $turn = 0; $look = array_flip(array_merge(array_slice($other, $turn, 60), array_filter($other, static function ($k) use ($st) { return isset($st['map']['gone'][at_url($k)]); }))); $st['map']['turn'] = $turn + 60;
    foreach ($list as $k => $_) if (!isset($byAt[$k])) $same[$bare[$k] ?? ''] = 1; // listed as /bread.html while the page is /bread now: the same page, so it's not added twice
    $swap = []; // dead addresses of pages that work at another one: the page isn't lost, so these don't count as many at once
    if ($canOpen) foreach ($list as $k => $in) {
        $rel = $byAt[$k] ?? $bare[$k] ?? ''; $fine = $rel !== '' && ((isset($o[$man[$rel]['at']]) && !sent_on($man[$rel])) || isset($st['held'][$rel])); if ($fine && !isset($look[$k])) continue;
        if (count($dead) - count($swap) > 40) break;
        $r = fetch($in[1]); if ($fine && !in_array($r['c'], [404, 410], true)) continue;
        if (in_array($r['c'], [301, 302, 308], true) && same_addr(rawurldecode(parse_url(header_of($r, 'Location'), PHP_URL_PATH) ?: ''), $k)) continue;
        $why = in_array($r['c'], [404, 410, 301, 302, 308], true) ? ($r['c'] < 400 ? 'it redirects' : 'it is gone') : ($r['c'] === 200 && (blocks_index(robots_of($r)) || blocks_index(signature($r['b'], site_host($s))['robots'])) ? 'it is set to noindex' : '');
        if ($why !== '') $dead[$k] = [$why, ($st['map']['gone'][at_url($k)] ?? 0) + 1]; if ($why !== '' && $fine && !isset($st['held'][$rel])) { $v = visit($s, $man[$rel]); if ($v['c'] === 200 && $v['at'] === $man[$rel]['at']) $swap[$k] = 1; }
    }
    foreach ($dead as $k => $_) unset($same[$bare[$k] ?? '']); // an address that is dead doesn't stand for its page
    $st['map']['gone'] = []; foreach ($dead as $k => $d) $st['map']['gone'][at_url($k)] = $d[1]; $ripe = array_filter($dead, static function ($d) { return $d[1] >= 2; }); $out = [];
    $lose = count(array_diff_key($ripe, $swap)); if ($lose > max(5, count($list) * 0.05)) $st['map']['why'] = $lose . ' listed pages are gone or hidden at once, so none were taken out';
    else foreach ($ripe as $k => $d) { [$f, $u] = $list[$k]; $q = preg_quote(htmlspecialchars($u, ENT_XML1), '~'); $n = preg_replace("~<url>(?:(?!</url>).)*?<loc>\\s*$q\\s*</loc>(?:(?!</url>).)*?</url>\\s*~s", '', $files[$f], -1, $c); if ($c === 1 && strpos((string) $n, '<url>') !== false) { $files[$f] = $n; $out[$k] = $d[0]; } }
    // in: pages approved since
    $new = [];
    foreach ($o as $at => $rel) if (!isset($list[rtrim($at, '/') ?: '/']) && !isset($same[$rel]) && !isset($st['map']['left'][$at])) { if ($canOpen) { $v = visit($s, $man[$rel]); if ($v['c'] !== 200 || $v['at'] !== $at || blocks_index(robots_of($v['r']))) continue; } $new[$at] = $rel; }
    if ($new) {
        $f = $main;
        if ($index) {
            $f = ltrim(dirname($main) . '/', './') . 'sitemap-new.xml'; $loc = $s['base'] . "/$f";
            if (!isset($files[$f])) $files[$f] = MAP_HEAD . "\n</urlset>\n";
            if (strpos($files[$main], "<loc>$loc</loc>") === false) $files[$main] = str_replace('</sitemapindex>', "<sitemap><loc>$loc</loc></sitemap>\n</sitemapindex>", $files[$main]);
        }
        $x = ''; foreach ($new as $at => $_) $x .= map_url($s, $at, $today) . "\n"; $files[$f] = str_replace('</urlset>', $x . '</urlset>', $files[$f]);
    }
    // dates: the page's own "updated" date, or the day its content changed; never backwards; a new design is not that many updates
    $txt = &$st['map']['txt']; $chg = []; $says = []; $dated = [];
    foreach ($o as $at => $rel) { $b = (string) blob_get($man[$rel]['sha']); $says[$at] = own_date($b); $k = content_key($b); if (!isset($txt[$at])) $txt[$at] = ['k' => $k, 'd' => '']; elseif ($txt[$at]['k'] !== $k) $chg[$at] = $k; }
    $mass = count($chg) > max(20, count($o) * 0.25); foreach ($chg as $at => $k) $txt[$at] = ['k' => $k, 'd' => $mass ? $txt[$at]['d'] : $today]; $txt = array_intersect_key($txt, $o); unset($txt);
    foreach ($files as $f => $x) if (strpos($x, '<sitemapindex') === false) $files[$f] = preg_replace_callback('~<url>.*?</url>~s', static function ($u) use ($man, $byAt, $bare, $o, $says, $st, &$dated) {
        if (!preg_match('~<loc>\s*([^<]+?)\s*</loc>~', $u[0], $l)) return $u[0]; $p = rawurldecode(parse_url(unent($l[1]), PHP_URL_PATH) ?: '/'); $at = $man[$byAt[rtrim($p, '/') ?: '/'] ?? $bare[$p] ?? '']['at'] ?? ''; if (!isset($o[$at])) return $u[0];
        $to = $says[$at] ?: ($st['map']['txt'][$at]['d'] ?? ''); if ($to === '') return $u[0];
        if (!preg_match('~<lastmod>\s*(\d{4}-\d\d-\d\d)[^<]*</lastmod>~', $u[0], $d)) $n = strpos($u[0], '<lastmod') === false ? str_replace($l[0], "$l[0]<lastmod>$to</lastmod>", $u[0]) : $u[0]; else $n = $d[1] < $to ? str_replace($d[0], "<lastmod>$to</lastmod>", $u[0]) : $u[0];
        if ($n !== $u[0]) $dated[] = $at; return $n;
    }, $x) ?? $x;
    if ($index) $files[$main] = preg_replace_callback('~<sitemap>.*?</sitemap>~s', static function ($u) use ($files) {
        if (!preg_match('~<loc>\s*([^<]+?)\s*</loc>~', $u[0], $l)) return $u[0]; preg_match_all('~<lastmod>\s*(\d{4}-\d\d-\d\d)~', $files[ltrim((string) parse_url($l[1], PHP_URL_PATH), '/')] ?? '', $d); if (!$d[1]) return $u[0]; $to = max($d[1]);
        if (!preg_match('~<lastmod>\s*(\d{4}-\d\d-\d\d)[^<]*</lastmod>~', $u[0], $h)) return strpos($u[0], '<lastmod') === false ? str_replace($l[0], "$l[0]<lastmod>$to</lastmod>", $u[0]) : $u[0]; return $h[1] < $to ? str_replace($h[0], "<lastmod>$to</lastmod>", $u[0]) : $u[0];
    }, $files[$main]) ?? $files[$main];
    try { foreach ($files as $f => $x) if (($was[$f] ?? '') !== $x) map_write($s, $man, $f, $x, $was[$f] ?? null); } catch (Trouble $e) { $st['map']['why'] = $e->getMessage(); save('approved', $man); return; }
    save('approved', $man); $st['map']['n'] = count($list) + count($new) - count($out);
    if ($new) { map_log($st, 'Added to the sitemap: ' . few(array_keys($new))); alert($st, false, 'Added to the sitemap: ' . few(array_keys($new))); }
    foreach ($out as $k => $w) map_log($st, "$k was taken out of the sitemap, because $w."); if ($out) alert($st, false, 'Taken out of the sitemap: ' . few(array_keys($out)));
    if ($dated) map_log($st, 'Date updated in the sitemap: ' . few($dated));
}
