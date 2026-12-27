<?php
// Self-Healing Site, hourly on your server: keeps sitemaps current, lists noindexed pages Google still sends people to,
// finds pages without the analytics tag, and counts which sites send visitors. Hands the result to the board.
// php report.php [--dry]  (--dry writes nothing and prints the report)
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
@ini_set('memory_limit', '512M'); @set_time_limit(280);
umask(022); // visitors must be able to read what is written here
$dir = getenv('SH_DIR') ?: __DIR__;
$dry = in_array('--dry', $argv, true);
$cfg = require "$dir/config.php";
$sites = json_decode((string) file_get_contents("$dir/sites.json"), true) ?: [];
$lock = fopen("$dir/report.lock", 'c');
if (!flock($lock, LOCK_EX | LOCK_NB)) exit;
const UA = 'Mozilla/5.0 (compatible; SelfHealingSite/2.0; +https://github.com/High-Salience/self-healing-site)';

function call($cfg, $path, $body = null) {
    $h = ['Authorization: Bearer ' . $cfg['token'], 'User-Agent: self-healing-mailer', 'Connection: close'];
    if ($body !== null) $h[] = 'Content-Type: application/json';
    $c = stream_context_create(['http' => ['method' => $body === null ? 'GET' : 'POST', 'header' => implode("\r\n", $h), 'content' => (string) $body, 'timeout' => 40, 'follow_location' => 0]]);
    $r = @file_get_contents($cfg['board'] . $path, false, $c);
    return is_string($r) ? json_decode($r, true) : null;
}
function put($f, $s) {
    if (!is_string($s) || $s === '') return false;
    $mode = is_file($f) ? fileperms($f) & 0777 : 0644; $t = "$f.sbtmp";
    if (@file_put_contents($t, $s) === strlen($s) && @chmod($t, $mode) && @rename($t, $f)) return true;
    @unlink($t); return false;
}
function hidden($html) {
    foreach (preg_match_all('~<meta\b[^>]*>~i', substr($html, 0, 60000), $m) ? $m[0] : [] as $t)
        if (preg_match('~\bname\s*=\s*["\']?(robots|googlebot)\b~i', $t) && preg_match('~\bcontent\s*=\s*["\']?[^"\'>]*\b(noindex|none)\b~i', $t)) return true;
    return false;
}
function canon($html) { return preg_match('~<link\b(?=[^>]*\brel=["\']?canonical)[^>]*\bhref=["\']([^"\']+)~i', $html, $m) ? html_entity_decode($m[1]) : ''; }
// What the public sees: status, hidden or not, own canonical, tag
function look($s, $path) {
    $c = stream_context_create(['http' => ['method' => 'GET', 'header' => "User-Agent: " . UA . "\r\nX-Self-Healing: 1\r\nConnection: close", 'timeout' => 15, 'follow_location' => 0, 'ignore_errors' => true]]);
    $http_response_header = [];
    $b = @file_get_contents($s['base'] . $path, false, $c);
    $head = implode("\n", $http_response_header);
    if (!is_string($b) || !preg_match('~^HTTP/\S+ (\d+)~', $head, $m)) return ['c' => 0];
    $can = canon($b);
    return ['c' => (int) $m[1], 'hide' => hidden($b) || preg_match('~^X-Robots-Tag:.*\b(noindex|none)\b~im', $head), 'own' => $can === '' || $can === $s['base'] . $path, 'tag' => has_tag($s, $b)];
}
// 'via' = the shared script that loads the tag, on sites where the page itself never names it
function has_tag($s, $html) { return !$s['tag'] || strpos($html, $s['via'] ?? $s['tag']) !== false; }
// ../guides/ on /sitemap/ is /guides/
function absolute($from, $href) {
    if ($href[0] === '/') return $href;
    $out = explode('/', trim(substr($from, 0, strrpos($from, '/')), '/')); if ($out === ['']) $out = [];
    foreach (explode('/', $href) as $x) { if ($x === '..') array_pop($out); elseif ($x !== '.') $out[] = $x; }
    return '/' . ltrim(implode('/', $out), '/');
}
function h1($html) {
    $t = preg_match('~<h1\b[^>]*>(.*?)</h1>~is', $html, $m) || preg_match('~<title>(.*?)</title>~is', $html, $m) ? $m[1] : '';
    return trim(preg_replace('~\s+~', ' ', html_entity_decode(strip_tags($t), ENT_QUOTES | ENT_HTML5, 'UTF-8')));
}
// A page's content, to tell a real update from a new menu, script or cache stamp. It covers the title,
// description, and the body between the shared header and footer, without the parts the server refreshes every hour.
// $live = pages that ARE such a list: there the words count, but not numbers (views, dates) ticking over.
function content_key($html, $live) {
    $hd = explode('</head>', $html, 2)[0];
    $top = (preg_match('~<title>(.*?)</title>~s', $hd, $t) ? $t[1] : '') . "\n" . (preg_match('~<meta name="description" content="([^"]*)"~', $hd, $d) ? $d[1] : '');
    $b = explode('</header>', $html, 2); $b = $b[1] ?? $html;
    $cut = strrpos($b, '<footer'); if ($cut !== false) $b = substr($b, 0, $cut);
    $drop = ['~<(script|style|noscript|template)\b.*?</\1>~is', '~<!--.*?-->~s'];
    if (!$live) array_unshift($drop, '~<!--([a-z]+):([a-z0-9_-]+)-->.*?<!--/\1:\2-->~s', '~<!--sb:new-->.*?<!--/sb:new-->~s');
    $b = preg_replace($drop, '', $b);
    if (!is_string($b)) return '';
    if ($live) $b = preg_replace('~\d+|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b(second|minute|hour|day|week|month|year)s?\b~i', '', strip_tags(str_replace('<', ' <', $b)));
    else $b = preg_replace_callback('~<([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*)?>~', static function ($m) {
        preg_match_all('~\s(href|src)="([^"]*)"~', $m[2] ?? '', $a, PREG_SET_ORDER); $o = '';
        foreach ($a as $x) $o .= " $x[1]=" . preg_replace('~[?&]v=[^&"]*~', '', $x[2]);
        return "<$m[1]$o>";
    }, $b);
    return is_string($b) ? substr(sha1($top . "\n" . trim(preg_replace('~\s+~', ' ', $b))), 0, 16) : '';
}
// The "updated" date a page gives itself, when it has one
function own_date($html) {
    $d = '';
    if (preg_match_all('~"dateModified"\s*:\s*"(\d{4}-\d\d-\d\d)~', $html, $m)) foreach ($m[1] as $x) if ($x <= gmdate('Y-m-d')) $d = max($d, $x);
    return $d;
}
function pages($root, $skip, $dirs = false, $html = false) { // url path => file
    $out = []; $stack = ['']; $real = rtrim((string) realpath($root), '/\\');
    while ($stack) {
        $d = array_pop($stack);
        foreach (@scandir("$root/$d") ?: [] as $f) {
            if ($f[0] === '.') continue;
            $r = $d . $f;
            if (is_dir("$root/$r")) { if (realpath("$root/$r") === $real . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $r) && !in_array($r, $skip, true)) // a linked folder can lead back to itself
                    $stack[] = "$r/"; }
            elseif (substr($f, -5) === '.html' && $r !== '404.html' && !preg_match('~^google[0-9a-f]+\.html$~', $f)) $out[$r === 'index.html' ? '/' : ($html && $f !== 'index.html' ? "/$r" : (($dirs || $html) && $f === 'index.html' ? '/' . substr($r, 0, -10) : '/' . substr($r, 0, -5)))] = "$root/$r";
        }
    }
    ksort($out);
    return $out;
}

// ---- who sends visitors, from the server's own log ----
const SEARCH = '~^(google\.[a-z.]+|bing\.com|duckduckgo\.com|search\.brave\.com|(search\.|r\.search\.)?yahoo\.[a-z.]+|yandex\.[a-z.]+|ecosia\.org|baidu\.com|startpage\.com|qwant\.com|kagi\.com)$~';
const AI = '~^(chatgpt\.com|chat\.openai\.com|openai|openai\.com|perplexity(\.ai)?|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com|copilot\.com|grok\.com|x\.ai|you\.com|phind\.com|meta\.ai|deepseek\.com|chat\.deepseek\.com)$~';
const SOCIAL = '~^((l|lm|m)\.)?(facebook|instagram)\.com$|^(t\.co|x\.com|twitter\.com|linkedin\.com|lnkd\.in|reddit\.com|(old|out|com\.reddit)\.reddit\.com|youtube\.com|youtu\.be|m\.youtube\.com|tiktok\.com|pinterest\.com|threads\.(net|com)|bsky\.app|news\.ycombinator\.com|com\.linkedin\.android|web\.whatsapp\.com|quora\.com|discord\.com)$~';
// apps and side addresses count under the site they belong to
const SAME = ['~^(com\.reddit\.frontpage|.+\.reddit\.com)$~' => 'reddit.com', '~^(com\.linkedin\.android|lnkd\.in|.+\.linkedin\.com)$~' => 'linkedin.com', '~^(x\.com|twitter\.com|mobile\.twitter\.com|com\.twitter\.android)$~' => 't.co',
    '~^((l|lm|m|web)\.facebook\.com|com\.facebook\.katana)$~' => 'facebook.com', '~^(l\.instagram\.com|com\.instagram\.android)$~' => 'instagram.com', '~^(youtu\.be|m\.youtube\.com|com\.google\.android\.youtube)$~' => 'youtube.com',
    '~^com\.google\.android\.googlequicksearchbox$~' => 'google.com', '~^(com\.google\.android\.gm|mail\.google\.com)$~' => 'gmail.com', '~^(com\.slack|app\.slack\.com)$~' => 'slack.com', '~^m\.baidu\.com$~' => 'baidu.com',
    '~^([a-z]+\.)?(r\.)?search\.yahoo\.com$~' => 'yahoo.com', '~^(chat\.openai\.com|openai|com\.openai\.chatgpt)$~' => 'chatgpt.com', '~^perplexity$~' => 'perplexity.ai'];
function same($src) { foreach (SAME as $rx => $to) if (preg_match($rx, $src)) return $to; return $src; }
function kind($src) { return preg_match(AI, $src) ? 'ai' : (preg_match(SEARCH, $src) ? 'search' : (preg_match(SOCIAL, $src) ? 'social' : 'site')); }
function traffic($s, $file, $from) {
    $rx = '~^(\S+) \S+ \S+ \[(\d+)/(\w+)/(\d+):[^\]]*\] "(GET) (\S+)[^"]*" (\d+) \S+ "([^"]*)" "([^"]*)"~';
    $mon = ['Jan' => '01', 'Feb' => '02', 'Mar' => '03', 'Apr' => '04', 'May' => '05', 'Jun' => '06', 'Jul' => '07', 'Aug' => '08', 'Sep' => '09', 'Oct' => '10', 'Nov' => '11', 'Dec' => '12'];
    $bot = '~bot|crawl|spider|slurp|curl|wget|python|headless|scan|monitor|preview|facebookexternal|http-?client|libwww|lighthouse|java/|go-http|node|axios~i';
    $asset = '~\.(css|js|woff2?|png|jpe?g|webp|svg|ico|json)(\?|$)~i';
    $people = $seen = []; $days = []; $google = []; $n = $bad = 0; $last = '';
    foreach ([1, 2] as $pass) { // a real browser also fetches the page's files; a fake referrer hit doesn't
        $g = gzopen($file, 'rb');
        if (!$g) return null;
        while (($l = gzgets($g, 16384)) !== false) {
            if ($pass === 1) $n++;
            if (!preg_match($rx, $l, $m)) { if ($pass === 1 && strpos($l, '"GET ') !== false) $bad++; continue; }
            $day = "$m[4]-{$mon[$m[3]]}-" . str_pad($m[2], 2, '0', STR_PAD_LEFT);
            $last = max($last, $day);
            if ($day < $from || preg_match($bot, $m[9])) continue;
            $who = substr(md5("$m[1]|$m[9]|$day", true), 0, 8);
            if ($pass === 1) { if (preg_match($asset, $m[6])) $people[$who] = 1; continue; }
            if (!isset($people[$who]) || !in_array($m[7], ['200', '304'], true) || preg_match($asset, $m[6])) continue;
            $u = parse_url($m[6]); $path = $u['path'] ?? '';
            if (!preg_match('~^/[A-Za-z0-9._\~/-]{0,300}$~', $path) || preg_match('~\.(php|xml|txt|webmanifest|ics|csv|tsv|pdf|zip|gz|xlsx?|docx?|mp3|mp4|webm)$~i', $path)) continue;
            parse_str($u['query'] ?? '', $q);
            $r = parse_url($m[8]); $src = strtolower(preg_replace('~^www\.~i', '', (string) ($r['host'] ?? '')));
            $utm = isset($q['utm_source']) && is_string($q['utm_source']) ? strtolower(preg_replace('~^www\.~', '', $q['utm_source'])) : '';
            if ($src === '' && preg_match('~^[a-z0-9.-]{2,60}$~', $utm)) $src = $utm;
            if (!preg_match('~^[a-z0-9.-]{2,90}$~', $src)) continue;
            $src = same($src);
            foreach ($s['own'] as $o) if ($src === $o || substr($src, -strlen(".$o")) === ".$o") continue 2;
            if (preg_match('~^(\d+\.){3}\d+$|localhost~', $src)) continue;
            $k = "$who|$src";
            if (isset($seen[$k])) continue; // one visit per person, source and day
            $seen[$k] = 1;
            $e = &$days[$day][$src]; $e ??= ['n' => 0, 'p' => []];
            $e['n']++; $e['p'][$path] = ($e['p'][$path] ?? 0) + 1; unset($e);
            if (preg_match('~^google\.~', $src)) $google[$path] = ($google[$path] ?? 0) + 1;
        }
        gzclose($g);
    }
    foreach ($days as &$d) foreach ($d as &$e) { arsort($e['p']); $e['p'] = array_slice($e['p'], 0, 8, true); }
    unset($d, $e);
    ksort($days); arsort($google);
    return ['days' => $days, 'google' => $google, 'lines' => $n, 'bad' => $bad, 'last' => $last];
}

// ---- how people use the pages, from the notes seen.php keeps ----
const V_DAYS = 28; const V_SHORT = 10; const V_LONG = 60; const V_BACK = 1800; const V_MAX = 200000;
function middle($a) { if (!$a) return 0; sort($a); $n = count($a); $h = intdiv($n, 2); return (int) round($n % 2 ? $a[$h] : ($a[$h - 1] + $a[$h]) / 2); }
function visits($s, $dir, $dom) {
    $today = gmdate('Y-m-d'); $first = gmdate('Y-m-d', time() - V_DAYS * 86400); $half = gmdate('Y-m-d', time() - V_DAYS / 2 * 86400);
    $v = []; $per = []; $last = ''; $since = '';
    foreach (array_reverse(glob("$dir/visits/" . preg_replace('~^www\.~', '', $dom) . '-*.log') ?: []) as $f) { // newest first
        $day = substr($f, -14, 10);
        if ($day < gmdate('Y-m-d', time() - 60 * 86400)) { @unlink($f); continue; }
        $since = $since === '' ? $day : min($since, $day); $last = max($last, $day);
        if ($day < $first) continue;
        $h = fopen($f, 'rb');
        while ($h && ($l = fgets($h, 4096)) !== false) {
            $c = explode("\t", rtrim($l, "\n"));
            if (count($c) !== 11) continue;
            // a page can report more than once (tab switched away and back): the last note has the full count
            $k = "$day|$c[2]|$c[1]";
            if (!isset($v[$k])) { if (count($v) >= V_MAX) continue; if (($per["$day|$c[2]"] = ($per["$day|$c[2]"] ?? 0) + 1) > 200) continue; $v[$k] = ['at' => (int) $c[0]]; }
            elseif ((int) $c[6] < $v[$k]['t']) continue;
            $v[$k] = ['at' => $v[$k]['at'], 'd' => $day, 'who' => "$day|$c[2]", 'p' => $c[3], 'src' => same($c[4]), 'b' => (int) $c[5], 't' => (int) $c[6], 's' => (int) $c[7], 'm' => (int) $c[8], 'a' => (int) $c[9], 'n' => $c[10]];
        }
        if ($h) fclose($h);
    }
    $kinds = []; $pages = []; $land = [];
    foreach ($v as $x) {
        $k = 'direct';
        if ($x['src'] !== '') { $k = kind($x['src']); foreach ($s['own'] as $o) if ($x['src'] === $o || substr($x['src'], -strlen(".$o")) === ".$o") $k = 'own'; }
        $g = $k === 'search' && preg_match('~^google\.~', $x['src']) && !$x['b']; // back-button reloads are not a new click from Google
        $kk = $g ? 'google' : $k; if ($x['b']) $kk = 'own';
        $kinds[$kk][] = $x['t'];
        $e = &$pages[$x['p']]; $e ??= ['t' => [], 'g' => [], 'gs' => [], 'short' => 0, 'long' => 0, 'back' => 0, 'new' => [], 'old' => [], 'next' => []];
        $e['t'][] = $x['t'];
        if ($x['n'] !== '') $e['next'][$x['n']] = ($e['next'][$x['n']] ?? 0) + 1;
        if ($g) {
            $e['g'][] = $x['t']; $e['gs'][] = $x['s'];
            if ($x['t'] < V_SHORT && !$x['m'] && !$x['a']) $e['short']++;
            if ($x['t'] >= V_LONG || ($x['n'] !== '' && $x['n'][0] === '/')) $e['long']++;
            $e[$x['d'] >= $half ? 'new' : 'old'][] = $x['t'];
            $land[$x['who']][] = [$x['at'] - $x['t'], $x['p']];
        }
        unset($e);
    }
    // the same person came in from Google again soon after: the earlier page didn't settle it
    foreach ($land as $l) { sort($l); for ($i = 1; $i < count($l); $i++) if ($l[$i][0] - $l[$i - 1][0] <= V_BACK) $pages[$l[$i - 1][1]]['back']++; }
    $out = [];
    foreach ($pages as $p => $e) {
        arsort($e['next']);
        $out[$p] = ['n' => count($e['t']), 't' => middle($e['t']), 'g' => count($e['g']), 'gt' => middle($e['g']), 'gs' => middle($e['gs']), 'short' => $e['short'], 'long' => $e['long'], 'back' => $e['back'],
            'new' => [count($e['new']), middle($e['new'])], 'old' => [count($e['old']), middle($e['old'])], 'next' => (object) array_slice($e['next'], 0, 3, true)];
    }
    uasort($out, static fn($a, $b) => $b['g'] <=> $a['g'] ?: $b['n'] <=> $a['n']);
    return ['since' => $since, 'last' => $last, 'days' => V_DAYS, 'total' => count($v), 'kinds' => (object) array_map(static fn($t) => ['n' => count($t), 't' => middle($t)], $kinds), 'pages' => (object) array_slice($out, 0, 400, true)];
}

$sf = "$dir/report-state.json";
$st = json_decode((string) @file_get_contents($sf), true) ?: [];
$board = call($cfg, '/api/alerts?quiet=1');
foreach ($sites as $dom => $s) {
    $s += ['skip' => [], 'tag' => '', 'logs' => '', 'own' => [], 'edit' => [], 'newmap' => 'sitemap-new.xml', 'batch' => 10, 'samples' => [], 'html' => null];
    $root = $s['docroot']; $s['base'] = $s['base'] ?? "https://$dom"; $touched = [];
    $m = $st[$dom] ?? []; $m += ['gone' => [], 'no' => [], 'log' => null, 'logkey' => '', 'seen' => [], 'txt' => []];
    $info = null; foreach ($board['sites'] ?? [] as $b) if ($b['domain'] === $dom) $info = $b;
    $held = array_flip($info['held_ids'] ?? []);
    $files = pages($root, $s['skip'], !empty($s['dirs']), !empty($s['ends_html']));
    // one page is fine, unless there were more last time
    if (!isset($files['/']) || (count($files) < 2 && ($m['size'] ?? count($m['txt'])) > 1)) { echo gmdate('c') . " $dom: page folder looks wrong, nothing done\n"; continue; }
    $m['size'] = count($files);

    // read every page once
    $noindex = $open = $untagged = $body = $keys = $says = []; $live = array_flip($s['live'] ?? []);
    foreach ($files as $p => $f) {
        $t = (string) @file_get_contents($f);
        if ($t === '') continue;
        if (hidden($t)) $noindex[$p] = 1; elseif (canon($t) === '' || canon($t) === $s['base'] . $p) { $open[$p] = 1; }
        if (!has_tag($s, $t)) $untagged[$p] = 1;
        $body[$p] = h1($t);
        if (isset($open[$p])) { $says[$p] = own_date($t); if ($says[$p] === '') $keys[$p] = content_key($t, isset($live[$p])); }
    }

    // XML sitemaps: what is listed, and where
    $xml = $list = $index = [];
    foreach (glob("$root/sitemap*.xml") ?: [] as $f) {
        $x = (string) file_get_contents($f);
        if (strpos($x, '<sitemapindex') !== false) { $index[basename($f)] = $x; continue; }
        $xml[basename($f)] = $x;
        preg_match_all('~<loc>\s*([^<]+?)\s*</loc>~', $x, $l);
        foreach ($l[1] as $u) { $p = strpos($u, $s['base']) === 0 ? (substr(html_entity_decode($u), strlen($s['base'])) ?: '/') : $u; $list[$p][] = basename($f); }
    }
    $mine = $s['newmap']; $dead = $added = $hold = [];
    // listed, but gone or hidden: twice in a row, checked in public, and never while the board holds a change on that page
    foreach ($list as $p => $in) {
        if (isset($open[$p])) continue;
        if (isset($held[$p]) || !$info) continue;
        $v = look($s, $p);
        $why = in_array($v['c'], [404, 410, 301, 302, 308], true) ? "answers $v[c]" : ($v['c'] === 200 && $v['hide'] ? 'is set to noindex' : '');
        if ($why === '') { continue; }
        $dead[$p] = ['path' => $p, 'why' => $why, 'in' => $in, 'n' => ($m['gone'][$p] ?? 0) + 1];
    }
    $m['gone'] = array_map(static fn($d) => $d['n'], $dead);
    $ripe = array_filter($dead, static fn($d) => $d['n'] >= 2);
    $removed = [];
    $canEdit = array_flip($s['edit']); $claim = []; // sitemap file => the changes it carries
    if ($ripe && count($ripe) <= max(5, (int) (count($list) * 0.05))) {
        foreach ($ripe as $p => $d) foreach ($d['in'] as $f) if (isset($canEdit[$f]) || $f === $mine) {
            $q = preg_quote(htmlspecialchars($s['base'] . ($p === '/' ? '/' : $p), ENT_XML1), '~');
            $new = preg_replace("~<url>(?:(?!</url>).)*?<loc>\\s*$q\\s*</loc>(?:(?!</url>).)*?</url>\\s*~s", '', $xml[$f], -1, $c);
            if ($c === 1 && is_string($new) && strpos($new, '<url>') !== false) { $xml[$f] = $new; $removed[$p] = $d['why']; $claim[$f]['removed'][] = $p; $touched[$f] = 1; }
        }
    } elseif ($ripe) $hold[] = count($ripe) . ' pages in the sitemap are gone or hidden at once, so none were taken out';

    // open pages no sitemap lists
    $new = [];
    foreach ($open as $p => $_) {
        if (!$info || isset($list[$p]) || isset($held[$p]) || isset($untagged[$p])) continue; // without the board nobody knows what is on hold
        $key = filemtime($files[$p]) . '-' . gmdate('Y-m-d');
        if (($m['no'][$p] ?? '') === $key) continue;
        $v = look($s, $p);
        if ($v['c'] === 200 && !$v['hide'] && $v['own']) $new[] = $p; else $m['no'][$p] = $key;
    }
    $m['no'] = array_intersect_key($m['no'], $files);
    $sig = substr(sha1(implode("\n", $new)), 0, 12);
    if (count($new) > $s['batch'] && ($info['map_ok'] ?? '') !== $sig) { $hold[] = count($new) . ' new pages appeared at once, so they wait for your OK'; $waiting = $new; }
    else { $added = $new; $waiting = []; }
    $urls = [];
    if (isset($xml[$mine])) { preg_match_all('~<url>.*?</url>~s', $xml[$mine], $u); foreach ($u[0] as $x) if (preg_match('~<loc>([^<]+)</loc>~', $x, $l)) { $p = substr($l[1], strlen($s['base'])) ?: '/'; if (count(array_diff($list[$p] ?? [], [$mine])) === 0) $urls[$p] = $x; } }
    foreach ($added as $p) $urls[$p] = '<url><loc>' . htmlspecialchars($s['base'] . $p, ENT_XML1) . '</loc><lastmod>' . gmdate('Y-m-d') . '</lastmod></url>';
    foreach ($removed as $p => $_) unset($urls[$p]);
    if (!$urls) $urls['/'] = '<url><loc>' . $s['base'] . '/</loc></url>'; // Search Console calls an empty sitemap an error
    elseif (count($urls) > 1) unset($urls['/']);
    ksort($urls);
    $xml[$mine] = '<?xml version="1.0" encoding="UTF-8"?>' . "\n" . '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' . implode('', $urls) . '</urlset>' . "\n";
    $touched[$mine] = 1;

    // "last changed" dates: a page that shows its own date sets it; for the rest it is the day the content was first seen changed,
    // two runs in a row. Never backwards, never for a page the board holds, never without the board's answer.
    $dated = []; $edit = array_merge(array_values($s['edit']), [$mine]);
    if ($info) {
        $change = [];
        foreach ($keys as $p => $k) {
            if ($k === '' || isset($held[$p])) continue;
            $o = $m['txt'][$p] ?? null;
            if (!$o) { $m['txt'][$p] = ['k' => $k, 'd' => '']; continue; }
            if ($o['k'] === $k) { unset($m['txt'][$p]['first']); continue; }
            if (empty($o['first'])) { $m['txt'][$p]['first'] = gmdate('Y-m-d'); continue; }
            $change[$p] = ['k' => $k, 'd' => $o['first']];
        }
        // the same change on a big part of the site is a new design, not that many updates
        $mass = count($change) > max(20, (int) (count($keys) * 0.25));
        foreach ($change as $p => $c) $m['txt'][$p] = ['k' => $c['k'], 'd' => $mass ? ($m['txt'][$p]['d'] ?? '') : $c['d']];
        $m['txt'] = array_intersect_key($m['txt'], $keys);
        foreach ($edit as $f) {
            if (!isset($xml[$f])) continue;
            $new = preg_replace_callback('~<url>.*?</url>~s', static function ($u) use ($s, $open, $held, $says, $m, $f, $mine, &$dated, &$claim) {
                if (!preg_match('~<loc>\s*([^<]+?)\s*</loc>~', $u[0], $l)) return $u[0];
                $loc = html_entity_decode($l[1]); if (strpos($loc, $s['base']) !== 0) return $u[0];
                $p = substr($loc, strlen($s['base'])) ?: '/';
                $to = ($says[$p] ?? '') ?: ($m['txt'][$p]['d'] ?? '');
                if ($to === '' || !isset($open[$p]) || isset($held[$p]) || ($f === $mine && $p === '/')) return $u[0]; // / is only a stand-in there
                if (!preg_match('~<lastmod>\s*(\d{4}-\d\d-\d\d)[^<]*</lastmod>~', $u[0], $d)) $out = strpos($u[0], '<lastmod') === false ? preg_replace('~</loc>~', "</loc><lastmod>$to</lastmod>", $u[0], 1) : $u[0];
                elseif ($d[1] < $to) $out = str_replace($d[0], "<lastmod>$to</lastmod>", $u[0]);
                else return $u[0];
                if ($out !== $u[0]) { $dated[$p] = $to; $claim[$f]['dated'][] = $p; }
                return $out;
            }, $xml[$f]);
            if (is_string($new) && $new !== $xml[$f] && substr_count($new, '<loc>') === substr_count($xml[$f], '<loc>')) { $xml[$f] = $new; $touched[$f] = 1; }
        }
    }
    // the main sitemap that lists the others: each one's newest page date
    foreach ($index as $f => $x) {
        if (!in_array($f, $s['index'] ?? [], true)) continue;
        $new = preg_replace_callback('~<sitemap>.*?</sitemap>~s', static function ($u) use ($s, $xml) {
            if (!preg_match('~<loc>\s*([^<]+?)\s*</loc>~', $u[0], $l) || strpos($l[1], $s['base'] . '/') !== 0) return $u[0];
            preg_match_all('~<lastmod>\s*(\d{4}-\d\d-\d\d)~', $xml[substr($l[1], strlen($s['base']) + 1)] ?? '', $d);
            if (!$d[1]) return $u[0];
            $to = max($d[1]);
            if (!preg_match('~<lastmod>\s*(\d{4}-\d\d-\d\d)[^<]*</lastmod>~', $u[0], $h)) return strpos($u[0], '<lastmod') === false ? preg_replace('~</loc>~', "</loc><lastmod>$to</lastmod>", $u[0], 1) : $u[0];
            return $h[1] < $to ? str_replace($h[0], "<lastmod>$to</lastmod>", $u[0]) : $u[0];
        }, $x);
        if (is_string($new) && $new !== $x && substr_count($new, '<loc>') === substr_count($x, '<loc>')) { $xml[$f] = $new; $touched[$f] = 1; }
    }

    // HTML sitemap: a "new pages" group for open pages no HTML sitemap links to
    $hm = $s['html'] ?: ['read' => [], 'write' => '', 'before' => "\0", 'block' => '']; $links = []; $htmlNew = $htmlDead = [];
    foreach ($hm['read'] as $f) { $f = "$root/$f";
        $t = preg_replace('~<!--sb:new-->.*?<!--/sb:new-->~s', '', (string) file_get_contents($f));
        preg_match_all('~\bhref="(?:' . preg_quote($s['base'], '~') . ')?((?!//)(?:/|\.\.?/|[a-z0-9_-]+/)[^"#?:]*)["#?]~i', $t, $l);
        $at = '/' . substr($f, strlen("$root/"));
        foreach ($l[1] as $p) $links[rtrim(absolute($at, $p), '/') ?: '/'] = 1;
    }
    $wait = array_flip($waiting);
    if ($s['html'] && $info) foreach ($open as $p => $_) if (!isset($links[rtrim($p, '/') ?: '/']) && !isset($held[$p]) && !isset($untagged[$p]) && !isset($wait[$p]) && !isset($m['no'][$p]) && ($body[$p] ?? '') !== '') $htmlNew[] = $p;
    $main = "$root/" . $hm['write']; $old = $s['html'] ? (string) @file_get_contents($main) : ''; $page = preg_replace('~<!--sb:new-->.*?<!--/sb:new-->\n?~s', '', $old);
    if ($htmlNew && count($htmlNew) <= 60 && substr_count($page, $hm['before']) >= 1) {
        $li = ''; foreach ($htmlNew as $p) $li .= '<li><a href="' . htmlspecialchars($p) . '">' . htmlspecialchars($body[$p]) . '</a></li>';
        $at = strpos($page, $hm['before']);
        $page = substr($page, 0, $at) . '<!--sb:new-->' . str_replace('{list}', $li, $hm['block']) . "<!--/sb:new-->\n" . substr($page, $at);
    }
    if (!$info) $page = $old;
    $wrote = [];
    if (!$dry) {
        foreach (array_keys($touched) as $f) {
            if (@simplexml_load_string($xml[$f]) === false) { $hold[] = "$f would not have been valid, so it was left alone"; continue; }
            if ($xml[$f] !== (string) @file_get_contents("$root/$f")) { if (is_file("$root/$f")) copy("$root/$f", "$dir/last-$f"); if (put("$root/$f", $xml[$f])) $wrote[] = $f; else $hold[] = "$f could not be written, so it is as it was"; }
        }
        // report only what is really in the files now. The rest is tried again next time
        foreach ($claim as $f => $c) if (!in_array($f, $wrote, true)) { foreach ($c['removed'] ?? [] as $p) unset($removed[$p]); foreach ($c['dated'] ?? [] as $p) unset($dated[$p]); }
        if (!in_array($mine, $wrote, true)) $added = [];
        // the site's own job may have just rewritten the page: only write over what was read
        if ($page !== $old && $old !== '' && (string) file_get_contents($main) === $old) { copy($main, "$dir/last-sitemap.html"); if (put($main, $page)) $wrote[] = $hm['write']; else $hold[] = "$hm[write] could not be written, so it is as it was"; }
    }

    // visits: read the log again only when the host has added to it
    $logs = $s['logs'] ? (glob($s['logs']) ?: []) : []; usort($logs, static fn($a, $b) => filemtime($a) <=> filemtime($b)); $logs = array_slice($logs, -2);
    $key = implode('|', array_map(static fn($f) => basename($f) . filemtime($f) . filesize($f), $logs));
    $key .= '|' . filemtime(__FILE__); // new rules here mean a fresh count
    if ($logs && $key !== $m['logkey']) {
        $all = ['days' => [], 'google' => [], 'lines' => 0, 'bad' => 0, 'last' => ''];
        foreach ($logs as $f) if ($t = traffic($s, $f, gmdate('Y-m-d', time() - 35 * 86400))) {
            foreach ($t['days'] as $d => $r) foreach ($r as $src => $e) { // a day can be split over two logs
                $x = &$all['days'][$d][$src]; $x ??= ['n' => 0, 'p' => []]; $x['n'] += $e['n'];
                foreach ($e['p'] as $p => $n) $x['p'][$p] = ($x['p'][$p] ?? 0) + $n;
                arsort($x['p']); $x['p'] = array_slice($x['p'], 0, 8, true); unset($x);
            }
            foreach ($t['google'] as $p => $n) $all['google'][$p] = ($all['google'][$p] ?? 0) + $n;
            $all['lines'] += $t['lines']; $all['bad'] += $t['bad']; $all['last'] = max($all['last'], $t['last']);
        }
        foreach ($all['days'] as &$r) { uasort($r, static fn($a, $b) => $b['n'] <=> $a['n']); $r = array_slice($r, 0, 200, true); } unset($r); // fake sources can't fill the report
        ksort($all['days']); arsort($all['google']); $m['log'] = $all; $m['logkey'] = $key; $m['landed'] = [];
        // noindexed pages people still reach from Google: pages built on request are looked at in public
        foreach (array_slice($all['google'], 0, 60, true) as $p => $n) {
            if (isset($noindex[$p])) $m['landed'][$p] = $n;
            elseif (!isset($files[$p])) { $v = look($s, $p); if ($v['c'] === 200 && $v['hide']) $m['landed'][$p] = $n; if ($v['c'] === 200 && !$v['tag']) $m['lt'][$p] = 1; else unset($m['lt'][$p]); }
        }
    }
    // no tag: confirmed in public, so old files behind a redirect don't count
    $tagless = [];
    foreach (array_slice(array_keys($untagged), 0, 80) as $p) { $v = look($s, $p); if ($v['c'] === 200 && !$v['tag']) $tagless[] = $p; }
    foreach ($s['samples'] as $p) { $v = look($s, $p); if ($v['c'] === 200 && !$v['tag']) $tagless[] = $p; }
    // pages from the visit log: look again, 30 a run, so a fixed page leaves the list
    foreach (array_slice(array_keys($m['lt'] ?? []), 0, 30) as $p) { $v = look($s, $p); if ($v['c'] === 0 || $v['c'] >= 500) continue; unset($m['lt'][$p]); if ($v['c'] === 200 && !$v['tag']) $m['lt'][$p] = 1; }
    $tagless = array_values(array_unique(array_merge($tagless, array_keys($m['lt'] ?? []))));

    $all = $m['log'] ?? ['days' => [], 'last' => '', 'lines' => 0, 'bad' => 0];
    foreach ($all['days'] as $d => $r) foreach ($r as $src => $e) $all['days'][$d][$src]['k'] = kind($src);
    $rep = ['domain' => $dom, 'pages' => count($files), 'open' => count($open), 'noindex' => count($noindex), 'in_xml' => count($list) + count($added) - count($removed),
        'added' => $added, 'removed' => $removed, 'dated' => (object) $dated, 'html_new' => $htmlNew, 'waiting' => array_slice($waiting, 0, 200), 'waiting_sig' => $waiting ? $sig : '', 'hold' => $hold,
        'open_list' => array_slice(array_keys($open), 0, 2000), 'noindex_list' => array_slice(array_keys($noindex), 0, 2000), 'landed' => (object) array_slice($m['landed'] ?? [], 0, 60, true),
        'tag' => $s['tag'], 'tagless' => array_slice($tagless, 0, 200), 'tagless_files' => count($untagged),
        'days' => (object) $all['days'], 'log_to' => $all['last'], 'log_lines' => $all['lines'], 'log_bad' => $all['bad'], 'visits' => is_dir("$dir/visits") ? visits($s, $dir, $dom) : null];
    if ($dry) { echo json_encode($rep, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE) . "\n"; continue; }
    foreach ([200, 100, 50, 20, 5, 0] as $top) { // the board takes 3,000,000 characters at most
        $rep['days'] = (object) array_map(static fn($r) => array_slice($r, 0, $top, true), $all['days']);
        $send = (string) json_encode($rep, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
        if (strlen($send) < 2900000) break;
    }
    $ans = call($cfg, '/api/report', $send);
    echo gmdate('Y-m-d H:i:s') . " $dom: " . count($files) . ' pages, wrote ' . (implode(', ', $wrote) ?: 'nothing') . ', added ' . count($added) . ', removed ' . count($removed) . ', dates moved ' . count($dated) . ', no tag ' . count($tagless) . ', log lines ' . $all['lines'] . ' (' . $all['bad'] . ' unread), board ' . ($ans ? 'ok' : 'NOT reached') . "\n";
    $st[$dom] = $m;
    if (!put($sf, json_encode($st, JSON_INVALID_UTF8_SUBSTITUTE))) echo gmdate('Y-m-d H:i:s') . " $dom: could not save report-state.json. Is the disk full?\n";
}
