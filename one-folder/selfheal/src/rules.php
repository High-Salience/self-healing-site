<?php
// Pure rules: what makes a change risky, redirects, and which page a dead address probably meant. No files, no network.
if (!defined('SH')) { http_response_code(404); exit; }

function unent($s) { return html_entity_decode((string) $s, ENT_QUOTES | ENT_HTML5, 'UTF-8'); }
function attr($tag, $name) { return preg_match('~[\s"\']' . $name . '\s*+=\s*+(?:"([^"]*+)"|\'([^\']*+)\'|([^\s>]++))~i', ' ' . $tag, $m) ? trim(unent(end($m))) : null; }
// PHP gives up on a search that takes too many steps, and answers false or null. That must never read as "nothing there" or "the same", so every search on a site's content says what it means then.
const LONG = 'an address too long to read';
function host_of($u) { $r = preg_match('~^(?:https?:)?//(?:[^/?#\\\\]*@)?([^/?#:\\\\]+)~i', trim((string) $u), $m); return $r ? preg_replace('~^www\.~', '', strtolower($m[1])) : ($r === false ? LONG : ''); }
function other_site($u, $me) { // the other site a link goes to, or ''. Read as a browser does: /\evil.example is another site too
    $u = (string) preg_replace('~[\t\r\n]~', '', trim((string) $u, "\x00..\x20"));
    $r = preg_match('~^(?:(?:https?|ftp):[/\\\\]*|[/\\\\]{2,})(?:[^/\\\\?#]*@)?([^/\\\\?#:]+)~i', $u, $m); if ($r === false) return LONG;
    if (!$r || preg_match('~^https?:(?![/\\\\])~i', $u)) return '';
    $h = preg_replace('~^www\.~', '', strtolower(rawurldecode($m[1]))); return $h === $me ? '' : $h;
}
function text_of($html) { return tidy(read_tags($html)['text']); }
function blocks_index($s) { return preg_match('~\b(noindex|none)\b~i', preg_replace('~max-image-preview\s*+:\s*+none~i', '', (string) $s) ?? (string) $s) !== 0; } // that "none" is about pictures
const SPAM = '~\b(viagra|cialis|casino|slot gacor|slots? online|togel|judi|sportsbook|payday loans?|porn|xxx|escorts?|replica watches|essay writing service)\b~i';

// The attributes of a tag, from $i to its end. The first of a name counts. $n counts them.
function read_parts($h, $i, &$has, &$n = 0) {
    $len = strlen($h);
    while (true) {
        $i += strspn($h, "\t\n\f\r /", $i); if ($i >= $len) return $len;
        if ($h[$i] === '>') return $i + 1;
        $n++; $e = $h[$i] === '=' ? 1 : 0; $e += strcspn($h, "\t\n\f\r />=", $i + $e); $key = strtolower(substr($h, $i, $e)); $i += $e; $v = '';
        $j = $i + strspn($h, "\t\n\f\r ", $i);
        if (($h[$j] ?? '') === '=') {
            $j++; $j += strspn($h, "\t\n\f\r ", $j); $q = $h[$j] ?? '';
            if ($q === '"' || $q === "'") { $e = strpos($h, $q, $j + 1); if ($e === false) $e = $len; $v = (string) substr($h, $j + 1, $e - $j - 1); $i = min($len, $e + 1); } // a quote that never closes takes the rest
            else { $e = strcspn($h, "\t\n\f\r >", $j); $v = (string) substr($h, $j, $e); $i = $j + $e; }
        }
        if (!isset($has[$key])) $has[$key] = $v;
    }
}
// Every spot where a tag could start, inside comments, scripts, drawings and quotes too. Which of them a browser really follows depends on
// everything before it, and that can be bent. This list can't: a tag that runs in some browser always starts at one of these spots.
// Hands out [name, attributes, what a script or style holds, script never closed] one by one. A page built to take forever to read ends with null.
function all_tags($h) {
    $len = strlen($h); $low = strtr($h, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'); $room = $len * 8 + 100000; $from = 0; $stop = -1; // $stop = the last </script> found, looking from $from
    for ($at = -1; ($at = strpos($h, '<', $at + 1)) !== false;) {
        $c = $low[$at + 1] ?? ''; if (strcmp($c, 'a') < 0 || strcmp($c, 'z') > 0) continue;
        $e = strcspn($h, "\t\n\f\r />", $at + 1); $name = substr($low, $at + 1, $e); $has = []; $n = 0; $end = read_parts($h, $at + 1 + $e, $has, $n); $in = ''; $open = false;
        $room -= $end - $at + $n * 4;
        if ($name === 'script') {
            if ($from > $end || $stop < $end) { $from = $end; for ($stop = $end; ($stop = strpos($low, '</script', $stop)) !== false; $stop++) { $x = $h[$stop + 8] ?? ''; if ($x !== '' && strpos("\t\n\f\r />", $x) !== false) break; } if ($stop === false) $stop = PHP_INT_MAX; }
            $open = $stop === PHP_INT_MAX; $in = (string) substr($h, $end, min($len, $stop) - $end);
        } elseif ($name === 'style' || substr($name, -7) === ':script') { $e = strpos($h, '</', $end); $in = (string) substr($h, $end, ($e === false ? $len : $e) - $end); }
        $room -= strlen($in); yield [$name, $has, $in, $open]; if ($room < 0) { yield null; return; }
    }
}
// Reads a page the way a browser does, in one pass, for its words, its title and the robots tags in plain sight. What is risky is looked for with all_tags.
const READ_RAW = ['script' => 1, 'style' => 1, 'textarea' => 1, 'title' => 1, 'xmp' => 1, 'iframe' => 1, 'noembed' => 1, 'noframes' => 1, 'noscript' => 1]; // a browser reads what is inside these as plain text
const READ_QUIET = ['script' => 1, 'style' => 1, 'iframe' => 1, 'noembed' => 1, 'noframes' => 1]; // and never shows what is inside these
function read_tags($h, $deep = 0, $from = 0) { // 'title' = where the title's words start, or null
    $h = (string) $h; $n = strlen($h); $low = strtr($h, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'); $title = null; $live = []; $text = ''; $i = $draw = 0; $seen = [];
    $next = static function ($what, $at) use ($h, $n, &$seen) { // each sign is looked for once, however often it's asked for
        if (!isset($seen[$what]) || $seen[$what] < $at) { $p = $at < $n ? strpos($h, $what, $at) : false; $seen[$what] = $p === false ? $n : $p; } return $seen[$what];
    };
    while ($i < $n) {
        $lt = strpos($h, '<', $i); if ($lt === false) break;
        $text .= substr($h, $i, $lt - $i); $close = ($h[$lt + 1] ?? '') === '/'; $i = $lt + ($close ? 2 : 1); $first = $low[$i] ?? '';
        if (strcmp($first, 'a') < 0 || strcmp($first, 'z') > 0) {
            if (substr($h, $lt, 4) === '<!--') {
                if (substr($h, $lt, 5) === '<!-->') $i = $lt + 5; elseif (substr($h, $lt, 6) === '<!--->') $i = $lt + 6;
                else { $a = $next('-->', $lt + 4); $b = $next('--!>', $lt + 4); $i = min($n, $a <= $b ? $a + 3 : $b + 4); }
            } elseif ($close || $first === '!' || $first === '?') {
                $i = min($n, $next('>', $lt) + 1); $data = substr($h, $lt, 9) === '<![CDATA[';
                if ($data && ($over = $next(']]>', $lt + 9)) > $lt + 9) $i = $over >= $n ? $n : ($next('<', $lt + 9) < $over ? $i : $over + 3); // plain CDATA, as drawing programs write around styles, is taken whole
                if ($data) $text .= ' ' . substr($h, $lt + 9, $i - $lt - 9); // a drawing shows its words, and so does a page after the first >
            } else $text .= '<';
            continue;
        }
        $e = strcspn($low, "\t\n\f\r />", $i); $name = substr($low, $i, $e); $has = []; $i = read_parts($h, $i + $e, $has);
        if ($name === 'svg' || $name === 'math') $draw = $close ? max(0, $draw - 1) : $draw + ($h[$i - 2] === '/' ? 0 : 1);
        $text .= ' '; if ($close) continue;
        if ($name === 'title' && $title === null && !$draw) $title = $from + $i;
        if ($name === 'meta' && preg_match('~^(robots|googlebot)$~i', trim((string) decode($has['name'] ?? '')))) $live[] = strtolower((string) decode($has['content'] ?? ''));
        if (!isset(READ_RAW[$name]) || ($deep > 2 && $name !== 'script')) continue;
        for ($e = $i; ($e = strpos($low, "</$name", $e)) !== false; $e++) { $c = $h[$e + strlen($name) + 2] ?? ''; if ($c !== '' && strpos("\t\n\f\r />", $c) !== false) break; }
        if ($name !== 'script') { // not always plain text (a drawing, or a visitor without scripts), so it's read as code too
            $more = read_tags(substr($h, $i, ($e === false ? $n : $e) - $i), $deep + 1, $from + $i); $live = array_merge($live, $more['live']); if ($title === null) $title = $more['title'];
            if (!isset(READ_QUIET[$name])) $text .= $more['text'];
        }
        $i = $e === false ? $n : $e;
    }
    return ['title' => $title, 'live' => $live, 'text' => $text . ($i < $n ? substr($h, $i) : '')];
}
function decode($s) { // what a browser makes of &colon; &#58; &#x3a and the like
    return preg_replace_callback('~&(?:#x0*([0-9a-f]{1,8})|#0*(\d{1,9})|([a-z][a-z0-9]{1,31}));?~i', static function ($m) {
        if (!empty($m[3])) {
            $k = strtolower($m[3]); $end = substr($m[0], -1) === ';'; $own = ['amp' => '&', 'quot' => '"', 'apos' => "'", 'lt' => '<', 'gt' => '>', 'nbsp' => ' ', 'colon' => ':', 'tab' => "\t", 'newline' => "\n", 'sol' => '/', 'period' => '.'];
            return isset($own[$k]) && ($end || in_array($k, ['amp', 'quot', 'lt', 'gt', 'nbsp'], true)) ? $own[$k] : ($end ? unent($m[0]) : $m[0]);
        }
        $c = ($m[1] ?? '') !== '' ? hexdec($m[1]) : (int) $m[2]; if ($c < 1 || $c > 0x10FFFF || ($c >= 0xD800 && $c < 0xE000)) return $m[0];
        if ($c < 0x80) return chr($c); if ($c < 0x800) return chr(0xC0 | $c >> 6) . chr(0x80 | $c & 63);
        return ($c < 0x10000 ? chr(0xE0 | $c >> 12) : chr(0xF0 | $c >> 18) . chr(0x80 | $c >> 12 & 63)) . chr(0x80 | $c >> 6 & 63) . chr(0x80 | $c & 63);
    }, (string) $s);
}
function tidy($s, &$odd = false) { $t = decode($s); if ($t !== null) $t = preg_replace('~\s+~', ' ', $t); if ($t === null) $odd = true; return trim((string) $t); }

const TANGLED = 'The page is too big or too tangled to check for hidden code';
const WIDE = 'The page is saved in a letter format the tool can\'t read (like UTF-16 or ISO-2022-JP), and that can hide code, so look at it yourself';
const GOES = ['href' => 1, 'xlink:href' => 1, 'src' => 1, 'action' => 1, 'formaction' => 1, 'data' => 1, 'to' => 1, 'from' => 1, 'by' => 1, 'values' => 1]; // attributes that hold an address
const SIG = 3; // goes up when signature() reads pages differently, so older records are read again
function signature($html, $domain) {
    $own = static function ($u) use ($domain) { $h = host_of($u); return $h === '' || $h === $domain; };
    $bare = static function ($u) use ($own) { return $own($u) ? preg_replace(['~^(?:https?:)?//[^/]+~i', '~\?v=[\w.-]++$~'], '', (string) $u) ?? (string) $u : $u; };
    $scripts = $frames = $forms = $sites = $events = $robots = $canon = $refresh = $base = $charset = []; $id = static function ($x) { return substr(sha1($x), 0, 32); };
    // robots, canonical, refresh and base are lists: browsers and Google differ in which one they follow, so all of them count
    $page = read_tags($html); $odd = false; $text = tidy($page['text'], $odd); $title = '';
    if ($page['title'] !== null && ($e = strpos($html, '</', $page['title'])) !== false) $title = tidy(substr($html, $page['title'], $e - $page['title']));
    // drawings and other XML can give a script a longer name, build code out of their own signs, or load a style sheet that writes code
    if (stripos($html, '<!ENTITY') !== false && preg_match('~<!ENTITY[^>"\']*(?:"[^"]*[&<]|\'[^\']*[&<])~i', $html) !== 0) $odd = true;
    if (stripos($html, '<?xml-stylesheet') !== false) if (preg_match_all('~<\?xml-stylesheet\b[^>]*~i', $html, $m) === false) $odd = true; else foreach ($m[0] as $x) $events[] = 'xml style ' . $id($x);
    foreach (all_tags($html) as $tag) {
        if ($tag === null) { $odd = true; break; } [$n, $has, $body, $open] = $tag; if (($e = strrpos($n, ':')) !== false) $n = substr($n, $e + 1);
        $get = static function ($k) use ($has, &$odd) { $v = decode($has[$k] ?? ''); if ($v === null) $odd = true; return trim((string) $v); }; $refs = isset($has['href']) ? ['href'] : [];
        foreach ($has as $k => $v) {
            if (substr((string) $k, -5) === ':href') { $refs[] = $k; $goes = true; } else $goes = isset(GOES[$k]); // drawings may give xlink:href any other first name
            if ($v !== '' && preg_match('~^on[a-z]+$~', (string) $k)) $events[] = $k . ' ' . $id($v);
            elseif ($goes && (stripos($v, 'script') !== false || strpbrk($v, "&\t\n\r") !== false)) { $u = decode($v); $u = $u === null ? null : preg_replace('~[\x00-\x20]~', '', $u); if ($u === null) $odd = true; elseif (preg_match('~(^|;)(java|vb)script:~i', $u) !== 0) $events[] = 'link runs code ' . $id($u); }
        }
        if ($n === 'script') {
            $code = trim($body);
            if ($open) $scripts[] = 'unclosed script';
            foreach (array_merge(['src'], $refs) as $k) if ($get($k) !== '') $scripts[] = 'src ' . $bare($get($k));
            if ($code !== '' && stripos($get('type'), 'json') === false) $scripts[] = 'inline ' . $id($code) . (preg_match('~^(|module|(text|application)/(x-)?(java|ecma)script)$~i', $get('type')) ? '' : ' as ' . $get('type')); // a data script that is switched on counts as new code
        }
        elseif ($n === 'a' || $n === 'area' || $n === 'link') {
            if ($n === 'link' && $get('href') !== '' && preg_match('~\bcanonical\b~i', $get('rel')) !== 0) $canon[] = $get('href');
            foreach ($refs as $k) {
                $h = $get($k); if (($x = other_site($h, $domain)) !== '') $sites[] = $x;
                if ($n === 'link' ? preg_match('~^data:~i', $h) && !preg_match('~\bicon\b~i', $get('rel')) : stripos($x = (string) preg_replace('~[\x00-\x20]~', '', $h), 'data:') === 0 && preg_match('~html|svg|xml~i', substr($x, 0, strcspn($x, ','))) !== 0) $events[] = 'link runs code ' . $id($h);
            }
        } elseif ($n === 'style') { if (preg_match_all('~@import\s*+(?:url\(\s*+)?["\']?([^"\')\s;]++)~i', $body, $m) === false) $odd = true; else foreach ($m[1] as $x) if (($x = other_site($x, $domain)) !== '') $sites[] = $x; }
        elseif ($n === 'form') $forms[] = $bare($get('action'));
        elseif ($n === 'base') { if ($get('href') !== '') $base[] = $get('href'); }
        elseif ($n === 'meta') {
            if (isset($has['charset'])) $charset[] = strtolower($get('charset'));
            if (preg_match('~^content-type$~i', $get('http-equiv')) && ($x = preg_match('~charset\s*+=\s*+["\']?([^"\'\s;]++)~i', $get('content'), $m)) !== 0) $charset[] = $x ? strtolower($m[1]) : LONG;
            if (preg_match('~^(robots|googlebot)$~i', $get('name'))) $robots[] = strtolower($get('content')); if (preg_match('~^refresh$~i', $get('http-equiv')) && $get('content') !== '') $refresh[] = $get('content');
        }
        elseif ($n === 'iframe' || $n === 'frame' || $n === 'embed' || $n === 'object') { $frames[] = $bare($get($n === 'object' ? 'data' : 'src')); if (($has['srcdoc'] ?? '') !== '') $events[] = 'page inside a frame ' . $id($has['srcdoc']); }
        if (isset($has['formaction'])) $forms[] = $bare($get('formaction'));
    }
    if (preg_match_all(SPAM, $text, $sp) === false) $odd = true;
    $u = static function ($a) { $a = array_values(array_unique($a)); sort($a); return $a; };
    return ['v' => SIG, 'title' => $title, 'canonical' => implode(' ', array_unique($canon)), 'robots' => implode('; ', $robots), 'live' => implode('; ', $page['live']), 'refresh' => implode(' ', $refresh), 'base' => implode(' ', $base), 'charset' => implode(' ', array_diff($u($charset), ['utf-8', 'utf8', ''])), 'scripts' => $u($scripts), 'frames' => $u($frames), 'forms' => $u($forms), 'sites' => $u($sites), 'events' => $u($events), 'spam' => $u(array_map('strtolower', $sp[0] ?? [])), 'len' => strlen($text), 'end' => stripos($html, '</html') !== false ? 1 : 0, 'wide' => strpbrk($html, "\0\x1b") !== false ? 1 : 0] + ($odd ? ['odd' => 1] : []);
}
// Why a changed page has to wait for a yes. Empty = an ordinary update on a page that updates itself.
function judge($old, $new, $feed) {
    $r = []; $add = static function ($u, $m) use (&$r) { $r[] = ['u' => $u, 'm' => $m]; }; $more = static function ($k) use ($old, $new) { return array_values(array_diff($new[$k], $old[$k])); };
    if (!empty($new['odd'])) $add(true, TANGLED);
    if (!empty($new['wide'])) $add(true, WIDE);
    if (($new['charset'] ?? '') !== '' && $new['charset'] !== ($old['charset'] ?? '')) $add(true, 'The page now says its letters are in ' . substr(preg_replace('~[^!-\~ ]~', '?', $new['charset']), 0, 60) . ', and that can hide code, so look at it yourself');
    foreach ($more('scripts') as $x) $add(true, strpos($x, 'src ') === 0 ? 'New script loads from ' . substr($x, 4) : 'New or changed code inside the page');
    foreach ($more('frames') as $x) $add(true, 'New embedded frame: ' . ($x ?: '(no address)'));
    foreach ($more('forms') as $x) $add(true, 'A form now sends to ' . ($x ?: '(this page)'));
    if ($more('events')) $add(true, 'New code attached to a link or button');
    if ($new['refresh'] !== $old['refresh'] && $new['refresh'] !== '') $add(true, 'The page now sends visitors on by itself: ' . $new['refresh']);
    if ($new['base'] !== $old['base']) $add(true, 'The base address of its links changed to ' . ($new['base'] ?: 'nothing'));
    if ((blocks_index($new['robots']) && !blocks_index($old['robots'])) || (isset($old['live']) && blocks_index($new['live']) && !blocks_index($old['live']))) $add(true, 'It now tells Google not to list it (noindex)'); elseif ($new['robots'] !== $old['robots']) $add(false, 'Its robots tag changed to ' . ($new['robots'] ?: 'nothing'));
    if ($new['canonical'] !== $old['canonical']) $add(true, 'Its canonical address changed from ' . ($old['canonical'] ?: 'nothing') . ' to ' . ($new['canonical'] ?: 'nothing'));
    if ($x = $more('spam')) $add(true, 'Spam words appeared: ' . implode(', ', $x));
    if ($x = $more('sites')) $add(count($x) > 3, 'New links to ' . implode(', ', array_slice($x, 0, 5)) . (count($x) > 5 ? ' and ' . (count($x) - 5) . ' more' : ''));
    if ($new['title'] !== $old['title']) $add(false, 'Title changed to "' . $new['title'] . '"');
    if ($old['len'] > 400 && $new['len'] < $old['len'] * 0.6) $add(true, 'It lost ' . round(100 - $new['len'] / $old['len'] * 100) . '% of its text');
    if (!empty($old['end']) && !$new['end']) $add(false, 'The page is cut off: its closing </html> is gone');
    if (!$r && !$feed) $add(false, 'The page changed');
    return $r;
}
function robots_blocks_all($t) {
    $who = []; $in = false; $hit = false;
    foreach (preg_split('~\r?\n~', $t) as $l) {
        $m = explode(':', substr($l, 0, strcspn($l, '#')), 2); if (!isset($m[1])) continue; $k = strtolower(trim($m[0])); $v = trim($m[1]);
        if ($k === 'user-agent') { if ($in) { $who = []; $in = false; } $who[] = strtolower($v); }
        elseif ($k === 'allow' || $k === 'disallow') { $in = true; if ($k === 'disallow' && in_array($v, ['/', '/*'], true) && array_intersect($who, ['*', 'googlebot'])) $hit = true; }
    }
    return $hit;
}
function judge_file($rel, $old, $new) {
    if ($rel === 'robots.txt') return robots_blocks_all($new) && !robots_blocks_all($old) ? [['u' => true, 'm' => 'robots.txt now blocks Google from the whole site']] : [['u' => false, 'm' => 'robots.txt changed']];
    if (preg_match('~sitemap[^/]*\.xml$~', $rel)) { $a = substr_count($old, '<loc>'); $b = substr_count($new, '<loc>'); return [$b < $a ? ['u' => true, 'm' => 'The sitemap lost ' . ($a - $b) . " of $a entries"] : ['u' => false, 'm' => 'The sitemap changed']]; }
    if (ext($rel) === 'htaccess') return [['u' => true, 'm' => 'The server rules file changed']];
    if (is_code($rel)) return [['u' => true, 'm' => 'A program file on the server changed']];
    if (in_array(ext($rel), ['js', 'mjs'], true)) return [['u' => true, 'm' => 'A script file changed']];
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
// cPanel rewrites its own block whenever it likes, so that part doesn't count as a change, as long as every line in it is one cPanel writes
// and it closes what it opens. Two fake ones could switch off the rules between them otherwise
const CPANEL = '~^(#.*|</?IfModule\b[^<>]*>|Add(Handler|Type)\s+application/x-httpd-[\w.-]+(\s+\.?(php\d*|phtml))*|php_(value|flag)\s+(?!auto_(prepend|append)_file\b)[\w.]+\s.*|suPHP_ConfigPath\s.*)?$~i';
function norm_ht($t) {
    $t = preg_replace_callback('~^[ \t]*# BEGIN cPanel-generated.*?^[ \t]*# END cPanel-generated[^\n]*~ms', static function ($m) { $in = 0; foreach (explode("\n", $m[0]) as $l) { if (substr(rtrim($l), -1) === '\\' || !preg_match(CPANEL, trim($l))) return $m[0]; if (preg_match('~^<(/?)IfModule~i', trim($l), $x)) $in += $x[1] === '' ? 1 : -1; if ($in < 0) return $m[0]; } return $in ? $m[0] : ''; }, (string) $t) ?? (string) $t;
    return trim(implode("\n", array_map(static function ($l) { return rtrim($l, " \t"); }, explode("\n", str_replace("\r", '', $t)))));
}
function cut_block($t, $a, $b) { // takes out what stands between two marked lines, and the lines
    for ($i = 0; ($i = strpos($t, $a, $i)) !== false;) {
        if ($i > 0 && $t[$i - 1] !== "\n") { $i++; continue; } if (($e = strpos($t, $b, $i)) === false) break;
        $e += strlen($b); if (($t[$e] ?? '') === "\r") $e++; if (($t[$e] ?? '') === "\n") $e++; $t = substr($t, 0, $i) . substr($t, $e);
    }
    return $t;
}
function redirects($ht) {
    $i = strpos((string) $ht, R0); $e = $i === false ? false : strpos($ht, R1, $i); if ($e === false) return [];
    if (preg_match_all('~^RewriteRule "\^(.+)/\?\$" "https?://[^/"]+(/[^"]*)" \[R=301,L\]\r?$~m', substr($ht, $i, $e - $i), $r, PREG_SET_ORDER) === false) throw new Trouble('The redirects in your server rules can\'t be read, so nothing was changed.');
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
    for ($i = 0; ($i = stripos($html, '<link', $i)) !== false;) {
        $has = []; $i += 5; if (strpos("\t\n\f\r /", $html[$i] ?? 'x') === false) continue; $i = read_parts($html, $i, $has); if (stripos($has['rel'] ?? '', 'canonical') === false) continue;
        $c = trim(unent($has['href'] ?? '')); $p = rawurldecode(parse_url($c, PHP_URL_PATH) ?: '/');
        if ($c !== '' && (host_of($c) === '' || host_of($c) === site_host($s)) && in_array($p, $dir ? [$plain, rtrim($plain, '/')] : [$plain, $bare, "$bare/"], true) && $p !== '') return $p;
        break;
    }
    return $plain;
}
