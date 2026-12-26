<?php
// Pure rules: what makes a change risky, redirects, and which page a dead address probably meant. No files, no network.
if (!defined('SH')) { http_response_code(404); exit; }

function unent($s) { return html_entity_decode((string) $s, ENT_QUOTES | ENT_HTML5, 'UTF-8'); }
function attr($tag, $name) { return preg_match('~[\s"\']' . $name . '\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+))~i', ' ' . $tag, $m) ? trim(unent(end($m))) : null; }
function host_of($u) { return preg_match('~^(?:https?:)?//([^/?#:]+)~i', trim((string) $u), $m) ? preg_replace('~^www\.~', '', strtolower($m[1])) : ''; }
function text_of($html) { return trim(preg_replace('~\s+~', ' ', unent(preg_replace(['~<(script|style)\b.*?</\1\s*>~is', '~<[^>]+>~'], ' ', $html)))); }
function blocks_index($s) { return (bool) preg_match('~\b(noindex|none)\b~i', (string) $s); }
const SPAM = '~\b(viagra|cialis|casino|slot gacor|slots? online|togel|judi|sportsbook|payday loans?|porn|xxx|escorts?|replica watches|essay writing service)\b~i';

function signature($html, $domain) {
    $own = static function ($u) use ($domain) { $h = host_of($u); return $h === '' || $h === $domain; };
    $bare = static function ($u) use ($own) { return $own($u) ? preg_replace(['~^(?:https?:)?//[^/]+~i', '~\?v=[\w.-]+$~'], '', (string) $u) : $u; };
    $scripts = $frames = $forms = $sites = $events = $robots = []; $canon = $refresh = $base = '';
    preg_match('~<title[^>]*>(.*?)</title>~is', $html, $t);
    preg_match_all('~<script\b([^>]*)>(.*?)</script\s*>~is', $html, $m, PREG_SET_ORDER);
    foreach ($m as $x) { $src = attr($x[1], 'src'); if ($src) $scripts[] = 'src ' . $bare($src); elseif (!preg_match('~json~i', (string) attr($x[1], 'type')) && trim($x[2]) !== '') $scripts[] = 'inline ' . substr(sha1(trim($x[2])), 0, 10); }
    $plain = (string) preg_replace('~<script\b.*?</script\s*>~is', ' ', $html);
    preg_match_all('~<(a|iframe|embed|object|form|meta|link|base|script)\b([^>]*)>~i', $plain, $m, PREG_SET_ORDER);
    foreach ($m as $x) {
        $n = strtolower($x[1]); $a = $x[2];
        if ($n === 'script') $scripts[] = 'unclosed script';
        elseif ($n === 'a' || $n === 'link') {
            $h = (string) attr($a, 'href');
            if ($n === 'link' && preg_match('~\bcanonical\b~i', (string) attr($a, 'rel'))) $canon = $h;
            if (!$own($h)) $sites[] = host_of($h);
            if (preg_match('~^\s*(javascript|data):~i', $h)) $events[] = 'link runs code ' . substr(sha1($h), 0, 10);
        } elseif ($n === 'form') $forms[] = $bare((string) attr($a, 'action'));
        elseif ($n === 'base') $base = (string) attr($a, 'href');
        elseif ($n === 'meta') { if (preg_match('~^(robots|googlebot)$~i', (string) attr($a, 'name'))) $robots[] = strtolower((string) attr($a, 'content')); if (preg_match('~^refresh$~i', (string) attr($a, 'http-equiv'))) $refresh = (string) attr($a, 'content'); }
        else $frames[] = $bare((string) attr($a, $n === 'object' ? 'data' : 'src'));
    }
    preg_match_all('~<[a-z][^>]*?\s(on[a-z]+)\s*=\s*("[^"]*"|\'[^\']*\')~i', $plain, $m, PREG_SET_ORDER);
    foreach ($m as $x) $events[] = strtolower($x[1]) . ' ' . substr(sha1($x[2]), 0, 10);
    $text = text_of($plain); preg_match_all(SPAM, $text, $sp);
    $u = static function ($a) { $a = array_values(array_unique($a)); sort($a); return $a; };
    return ['title' => trim(unent($t[1] ?? '')), 'canonical' => $canon, 'robots' => implode('; ', $robots), 'refresh' => $refresh, 'base' => $base, 'scripts' => $u($scripts), 'frames' => $u($frames), 'forms' => $u($forms), 'sites' => $u($sites), 'events' => $u($events), 'spam' => $u(array_map('strtolower', $sp[0])), 'len' => strlen($text)];
}
// Why a changed page has to wait for a yes. Empty = an ordinary update on a page that updates itself.
function judge($old, $new, $feed) {
    $r = []; $add = static function ($u, $m) use (&$r) { $r[] = ['u' => $u, 'm' => $m]; }; $more = static function ($k) use ($old, $new) { return array_values(array_diff($new[$k], $old[$k])); };
    foreach ($more('scripts') as $x) $add(true, strpos($x, 'src ') === 0 ? 'New script loads from ' . substr($x, 4) : 'New or changed code inside the page');
    foreach ($more('frames') as $x) $add(true, 'New embedded frame: ' . ($x ?: '(no address)'));
    foreach ($more('forms') as $x) $add(true, 'A form now sends to ' . ($x ?: '(this page)'));
    if ($more('events')) $add(true, 'New code attached to a link or button');
    if ($new['refresh'] !== $old['refresh'] && $new['refresh'] !== '') $add(true, 'The page now sends visitors on by itself: ' . $new['refresh']);
    if ($new['base'] !== $old['base']) $add(true, 'The base address of its links changed to ' . ($new['base'] ?: 'nothing'));
    if (blocks_index($new['robots']) && !blocks_index($old['robots'])) $add(true, 'It now tells Google not to list it (noindex)'); elseif ($new['robots'] !== $old['robots']) $add(false, 'Its robots tag changed to ' . ($new['robots'] ?: 'nothing'));
    if ($new['canonical'] !== $old['canonical']) $add(true, 'Its canonical address changed from ' . ($old['canonical'] ?: 'nothing') . ' to ' . ($new['canonical'] ?: 'nothing'));
    if ($x = $more('spam')) $add(true, 'Spam words appeared: ' . implode(', ', $x));
    if ($x = $more('sites')) $add(count($x) > 3, 'New links to ' . implode(', ', array_slice($x, 0, 5)) . (count($x) > 5 ? ' and ' . (count($x) - 5) . ' more' : ''));
    if ($new['title'] !== $old['title']) $add(false, 'Title changed to "' . $new['title'] . '"');
    if ($old['len'] > 400 && $new['len'] < $old['len'] * 0.6) $add(true, 'It lost ' . round(100 - $new['len'] / $old['len'] * 100) . '% of its text');
    if (!$r && !$feed) $add(false, 'The page changed');
    return $r;
}
function robots_blocks_all($t) {
    $who = []; $in = false; $hit = false;
    foreach (preg_split('~\r?\n~', $t) as $l) {
        if (!preg_match('~^\s*([a-z-]+)\s*:\s*(.*?)\s*$~i', preg_replace('~#.*~', '', $l), $m)) continue;
        $k = strtolower($m[1]);
        if ($k === 'user-agent') { if ($in) { $who = []; $in = false; } $who[] = strtolower($m[2]); }
        elseif ($k === 'allow' || $k === 'disallow') { $in = true; if ($k === 'disallow' && preg_match('~^/\*?$~', $m[2]) && array_intersect($who, ['*', 'googlebot'])) $hit = true; }
    }
    return $hit;
}
function judge_file($rel, $old, $new) {
    if ($rel === 'robots.txt') return robots_blocks_all($new) && !robots_blocks_all($old) ? [['u' => true, 'm' => 'robots.txt now blocks Google from the whole site']] : [['u' => false, 'm' => 'robots.txt changed']];
    if (preg_match('~sitemap[^/]*\.xml$~', $rel)) { $a = substr_count($old, '<loc>'); $b = substr_count($new, '<loc>'); return [$b < $a ? ['u' => true, 'm' => 'The sitemap lost ' . ($a - $b) . " of $a entries"] : ['u' => false, 'm' => 'The sitemap changed']]; }
    if (ext($rel) === 'htaccess') return [['u' => true, 'm' => 'The server rules file changed']];
    if (is_code($rel)) return [['u' => true, 'm' => 'A program file on the server changed']];
    if (ext($rel) === 'js') return [['u' => true, 'm' => 'A script file changed']];
    return [['u' => false, 'm' => 'The file changed']];
}
function first_change($a, $b, $max = 220) { // the first stretch of text that differs
    if ($a === $b) return null;
    $i = 0; $n = min(strlen($a), strlen($b)); while ($i < $n && $a[$i] === $b[$i]) $i++;
    $x = strlen($a); $y = strlen($b); while ($x > $i && $y > $i && $a[$x - 1] === $b[$y - 1]) { $x--; $y--; }
    while ($i > 0 && $a[$i - 1] !== ' ') $i--;
    while ($x < strlen($a) && (ord($a[$x]) & 0xC0) === 0x80) $x++; while ($y < strlen($b) && (ord($b[$y]) & 0xC0) === 0x80) $y++;
    $cut = static function ($s, $e) use ($i, $max) { $t = substr($s, $i, max(0, $e - $i)); return strlen($t) > $max ? preg_replace('~[\x80-\xff]*$~', '', substr($t, 0, $max)) . '...' : $t; };
    return ['was' => $cut($a, $x), 'now' => $cut($b, $y)];
}
function line_change($a, $b) { $s = static function ($t) { return array_values(array_filter(array_map('trim', preg_split('~\r?\n~', $t)), 'strlen')); }; $A = $s($a); $B = $s($b); $c = static function ($x) { return substr(implode("\n", array_slice($x, 0, 6)), 0, 400); }; return ['was' => $c(array_values(array_diff($A, $B))), 'now' => $c(array_values(array_diff($B, $A)))]; }

// ---- server rules (.htaccess) ----
const R0 = '# BEGIN self-healing redirects (made on the board)'; const R1 = '# END self-healing redirects';
const E0 = '# BEGIN self-healing dead addresses'; const E1 = '# END self-healing dead addresses';
const OK_ADDR = '~^/[A-Za-z0-9._\~/-]{1,300}$~';
// cPanel rewrites its own block whenever it likes, so that part never counts as a change
function norm_ht($t) { return trim(preg_replace(['~# BEGIN cPanel-generated.*?# END cPanel-generated[^\n]*~s', '~\r~', '~[ \t]+$~m'], '', (string) $t)); }
function cut_block($t, $a, $b) { return preg_replace('~^' . preg_quote($a, '~') . '.*?' . preg_quote($b, '~') . '\r?\n?~ms', '', $t); }
function redirects($ht) {
    if (!preg_match('~' . preg_quote(R0, '~') . '(.*?)' . preg_quote(R1, '~') . '~s', (string) $ht, $m)) return [];
    preg_match_all('~^RewriteRule "\^(.+)/\?\$" "https?://[^/"]+(/[^"]*)" \[R=301,L\]\r?$~m', $m[1], $r, PREG_SET_ORDER);
    return array_map(static function ($x) { return ['from' => '/' . preg_replace('~\\\\(.)~', '$1', $x[1]), 'to' => $x[2]]; }, $r);
}
function with_redirects($ht, $base, $list) {
    $out = cut_block((string) $ht, R0, R1); if (!$list) return $out;
    $l = [R0, '<IfModule mod_rewrite.c>', 'RewriteEngine On'];
    foreach ($list as $r) $l[] = 'RewriteRule "^' . preg_quote(trim($r['from'], '/')) . '/?$" "' . $base . $r['to'] . '" [R=301,L]';
    return implode("\n", array_merge($l, ['</IfModule>', R1])) . "\n" . $out;
}
function same_addr($a, $b) { return rtrim($a, '/') === rtrim($b, '/'); }
function redirect_problem($from, $to, $pages, $list) {
    if (!preg_match(OK_ADDR, $from) || strpos($from, '..') !== false || strpos($from, '//') !== false) return 'That address has characters a redirect can\'t use.';
    if (rtrim($from, '/') === '') return 'The home page can\'t be redirected.';
    foreach ($pages as $p) if (same_addr($p, $from)) return 'That address is a working page.';
    if (!in_array($to, $pages, true)) return 'The target isn\'t one of your pages.';
    foreach ($list as $r) { if (same_addr($r['from'], $to)) return 'The target redirects somewhere else itself.'; if (same_addr($r['from'], $from)) return 'That address already has a redirect.'; }
    return '';
}

// ---- which page did a dead address mean? ----
function word_set($s) { $o = []; foreach (preg_split('~[^a-z0-9]+~', preg_replace('~\.(html?|php|aspx?)$~', '', strtolower($s))) as $w) if ($w !== '' && !in_array($w, ['the', 'a', 'an', 'of', 'for', 'to', 'and', 'in', 'on', 'is', 'are', 'html', 'htm', 'index', 'page', 'com', 'www'], true)) $o[strlen($w) > 3 ? preg_replace('~s$~', '', $w) : $w] = 1; return array_map('strval', array_keys($o)); }
function overlap($a, $b) { return $a && $b ? 2 * count(array_intersect($a, $b)) / (count($a) + count($b)) : 0; }
function near($a, $b) { return $a === $b ? 1 : ($a === '' || $b === '' || strlen($a) > 90 || strlen($b) > 90 ? 0 : 1 - levenshtein($a, $b) / max(strlen($a), strlen($b))); }
function suggest($path, $pages) { // [address => title]
    $tidy = static function ($p) { return preg_replace('~(/index)?\.(html?|php)$~', '', rtrim(strtolower($p), '/')); };
    $clean = $tidy($path); $last = basename($clean); $w = word_set($clean); $best = null; $flat = static function ($t) { return preg_replace('~[^a-z0-9]~', '', strtolower($t)); };
    foreach ($pages as $p => $title) {
        if ($p === '/') continue; $c = $tidy($p); $end = basename($c);
        $slug = max(near($clean, $c), $last !== '' && $last === $end ? 0.95 : near($last, $end) * 0.95);
        $s = max($slug >= 0.8 ? $slug : $slug * 0.7, ($x = near($flat($last), $flat($title))) >= 0.7 ? $x * 0.9 : 0, overlap($w, word_set($c)) * 0.92, overlap($w, word_set($title)) * 0.8);
        if (!$best || $s > $best[1]) $best = [$p, $s];
    }
    return $best && $best[1] >= 0.5 ? $best[0] : '';
}
// The address of a page file. Its own canonical decides between /about, /about/ and /about.html.
function address($s, $rel, $html) {
    $bare = '/' . preg_replace('~\.html?$~i', '', $rel); $dir = preg_match('~(^|/)index\.html?$~i', $rel);
    $plain = $dir ? '/' . preg_replace('~index\.html?$~i', '', $rel) : "/$rel";
    if (preg_match('~<link\b(?=[^>]*\brel=["\']?canonical)[^>]*>~i', $html, $m)) {
        $c = (string) attr($m[0], 'href'); $p = parse_url($c, PHP_URL_PATH) ?: '/';
        if ($c !== '' && (host_of($c) === '' || host_of($c) === site_host($s)) && in_array($p, $dir ? [$plain, rtrim($plain, '/')] : [$plain, $bare, "$bare/"], true) && $p !== '') return $p;
    }
    return $plain;
}
