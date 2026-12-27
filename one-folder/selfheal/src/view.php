<?php
// Every screen. No scripts: the board is plain pages and buttons, so it works in any browser.
if (!defined('SH')) { http_response_code(404); exit; }

function e($s) { return htmlspecialchars((string) $s, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }
function ago($t) { $d = time() - $t; if ($d < 90) return 'a minute ago'; if ($d < 5400) return round($d / 60) . ' minutes ago'; if ($d < 129600) return count_of((int) max(2, round($d / 3600)), 'hour') . ' ago'; return count_of((int) round($d / 86400), 'day') . ' ago'; }
function csrf() { return '<input type="hidden" name="csrf" value="' . e($_SESSION['csrf']) . '">'; }
function button($do, $label, $in = [], $class = '') { $h = ''; foreach ($in as $k => $v) $h .= '<input type="hidden" name="' . e($k) . '" value="' . e($v) . '">'; return '<form method="post" class="b">' . csrf() . $h . '<button name="do" value="' . e($do) . '"' . ($class ? " class=\"$class\"" : '') . '>' . e($label) . '</button></form>'; }
function say($m) { return $m ? '<p class="say' . ($m[0] ? '' : ' bad') . '" role="status">' . e($m[1]) . '</p>' : ''; }

function page($title, $body, $tab = null) {
    $nav = '';
    if ($tab !== null) { foreach (['' => 'Overview', 'dead' => 'Dead addresses', 'map' => 'Sitemap', 'links' => 'Backlinks', 'history' => 'History', 'settings' => 'Settings'] as $k => $v) $nav .= '<a href="./' . ($k ? "?p=$k" : '') . '"' . ($k === $tab ? ' aria-current="page"' : '') . ">$v</a>"; $nav = "<nav aria-label=\"Board\">$nav</nav>" . button('logout', 'Sign out', [], 'plain'); }
    $by = brand('maker') !== '' ? ' by ' . (brand('url') !== '' ? '<a href="' . e(brand('url')) . '">' . e(brand('maker')) . '</a>' : e(brand('maker'))) : '';
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>' . e($title) . '</title><link rel="stylesheet" href="style.css?v=' . e(brand('version')) . '"></head><body><header><b>' . e($tab === null ? brand('name') : site_host(settings())) . "</b>$nav</header><main>$body</main><footer>" . e(brand('name')) . ' ' . e(brand('version')) . "$by</footer></body></html>";
}
function field($name, $label, $val = '', $help = '', $type = 'text', $more = '') { return "<label for=\"f-$name\">" . e($label) . "</label><input id=\"f-$name\" name=\"$name\" type=\"$type\" value=\"" . e($val) . "\" $more" . ($help ? " aria-describedby=\"h-$name\"><small id=\"h-$name\">" . e($help) . '</small>' : '>'); }
function area($name, $label, $val, $help) { return "<label for=\"f-$name\">" . e($label) . "</label><textarea id=\"f-$name\" name=\"$name\" rows=\"4\" aria-describedby=\"h-$name\">" . e(implode("\n", $val)) . "</textarea><small id=\"h-$name\">" . e($help) . '</small>'; }
function tick($name, $label, $on) { return "<label class=\"tick\"><input type=\"checkbox\" name=\"$name\" value=\"1\"" . ($on ? ' checked' : '') . '> <span>' . e($label) . '</span></label>'; }

// ---- setup and sign-in ----
function view_setup($msg, $new, $in) {
    $code = '<p>Prove the site is yours: open your hosting\'s file manager, go to <code>' . e(basename(tool_dir())) . '</code> and view the file <code>setup-code.php</code>. The code is inside.</p>';
    $form = csrf() . field('code', 'Setup code', '', '', 'text', 'required autocomplete="off" spellcheck="false"') . field('pass', $new ? 'Choose a password for this board' : 'New password', '', 'At least 10 characters.', 'password', 'required minlength="10" autocomplete="new-password"');
    if ($new) $form .= field('base', 'Your site\'s address', $in['base'], '', 'url', 'required') . field('root', 'The folder your site is in', $in['root'], 'Found by itself. Change it only if it\'s wrong.', 'text', 'required spellcheck="false"') . field('email', 'Email for alerts', $in['email'], 'Leave it empty for no emails.', 'email', 'autocomplete="email"');
    page('Set up', '<h1>' . ($new ? 'Keep a good copy of every page, and put it back when something breaks' : 'Choose a new password') . '</h1>' . say($msg) . $code . "<form method=\"post\" class=\"fields\">$form<button name=\"do\" value=\"" . ($new ? 'setup' : 'reset') . '">' . ($new ? 'Look at my site' : 'Save the password') . '</button></form>');
}
function view_login($msg) { page('Sign in', '<h1>Sign in</h1>' . say($msg) . '<form method="post" class="fields">' . csrf() . field('pass', 'Password', '', '', 'password', 'required autofocus autocomplete="current-password"') . '<button name="do" value="login">Sign in</button></form><details><summary>Forgot it?</summary><p>Delete the file <code>pass.json</code> in the tool\'s data folder with your hosting\'s file manager. The folder\'s address is in <code>place.php</code>. Then reload this page.</p></details>'); }
function view_damaged($m) { page('Something needs fixing', '<h1>The tool can\'t read its own records</h1>' . say([false, $m]) . '<p>Your website itself is not touched by this. If you have no backup, write to whoever set this up for you before you delete anything.</p>'); }
function view_approve($msg, $s, $cur, $can = true) {
    $n = ['pages' => 0, 'pictures and fonts' => 0, 'other files' => 0]; $php = [];
    foreach ($cur as $rel => $_) { $n[is_page($rel) ? 'pages' : (in_array(ext($rel), SH_MEDIA, true) ? 'pictures and fonts' : 'other files')]++; if (is_code($rel)) $php[] = $rel; }
    $l = ''; foreach ($n as $k => $v) $l .= "<li><b>$v</b> " . ($v === 1 ? str_replace(['pages', 'pictures and fonts', 'files'], ['page', 'picture or font', 'file'], $k) : $k) . '</li>';
    $skip = '<h2>Leave something out</h2><form method="post" class="fields">' . csrf() . area('skip', 'Folders and files to ignore', $s['skip'], 'One per line, like stats or uploads/*.') . '<button name="do" value="skip" class="second">Leave these out</button></form>';
    if (!$can) { page('Approve your site', '<h1>Your site can\'t be copied yet</h1>' . say($msg) . $skip . button('unset', 'Start over', [], 'plain'), null); return; }
    $off = function_exists('simplexml_load_string') ? '' : '<p>PHP\'s SimpleXML is switched off on this hosting, so the sitemap can\'t be kept right. Everything else works.</p>';
    page('Approve your site', '<h1>Is your site right as it is now?</h1>' . say($msg) . '<p>Open <a href="' . e($s['base']) . '/" target="_blank" rel="noopener">' . e(site_host($s)) . '</a> and look around. When you approve, these become the good copies:</p><ul class="count">' . $l . '</ul>' . ($php ? '<details' . (count($php) < 13 ? ' open' : '') . '><summary>' . count_of(count($php), 'program file') . ' to recognize before you approve</summary><ul class="files"><li>' . implode('</li><li>', array_map('e', $php)) . '</li></ul></details>' : '') . $off . button('approve', 'Yes, approve these copies') . $skip . button('unset', 'Start over', [], 'plain'), null);
}

// ---- the board ----
function cron_line() { return '/usr/local/bin/php -q ' . tool_dir() . '/cron.php >/dev/null 2>&1'; }
function cron_help() { return '<section class="step"><h2>One step left: the 5-minute check</h2><p>In your hosting panel open <b>Cron Jobs</b>, pick <b>Once per five minutes</b>, and paste this command:</p><pre>' . e(cron_line()) . '</pre><p>Then reload this page after five minutes. If your hosting shows a different path to PHP, use that one.</p></section>'; }
function held_item($rel, $h, $man) {
    $verb = ['changed' => ['Keep this change', 'Put the old one back'], 'new' => ['Keep it', 'Remove it'], 'gone' => ['Leave it gone', 'Put it back']][$h['type']]; $why = '';
    foreach ($h['why'] as $w) $why .= '<li>' . e($w['m']) . '</li>';
    $d = !empty($h['diff']) ? '<dl><div><dt>Was</dt><dd>' . (e($h['diff']['was']) ?: '<i>nothing</i>') . '</dd></div><div><dt>Now</dt><dd>' . (e($h['diff']['now']) ?: '<i>nothing</i>') . '</dd></div></dl>' : '';
    $first = $h['u'] ? 'back' : 'keep'; $b = ['keep' => button('keep', $verb[0], ['rel' => $rel, 'seen' => seen_of($h)], $first === 'keep' ? '' : 'second'), 'back' => button('back', $verb[1], ['rel' => $rel, 'seen' => seen_of($h)], $first === 'back' ? '' : 'second')];
    return '<li class="' . ($h['u'] ? 'urgent' : 'calm') . '"><h3>' . e($man[$rel]['at'] ?? $rel) . '</h3><ul>' . $why . '</ul>' . $d . '<p class="when">Seen ' . ago($h['t']) . (isset($man[$rel]['at']) ? ' in ' . e($rel) : '') . '</p><div class="do">' . ($first === 'back' ? $b['back'] . $b['keep'] : $b['keep'] . $b['back']) . '</div></li>';
}
function view_home($msg, $s, $st, $man) {
    $held = $st['held']; uasort($held, static function ($a, $b) { return [$b['u'], $b['t']] <=> [$a['u'], $a['t']]; }); $down = array_filter($st['bad'], static function ($b) { return !empty($b['told']) && empty($b['moved']); }); $gone = array_filter($st['bad'], static function ($b) { return !empty($b['told']) && ($b['moved'] ?? 0) === 1; }); $off = array_filter($st['bad'], static function ($b) { return !empty($b['told']) && ($b['moved'] ?? 0) === 2; }); $hot = $off && !empty($st['astray']) ? 1 : 0; // $off = pages that open something that isn't approved. When most do, that is one thing to look at
    $urgent = count(array_filter($held, static function ($h) { return $h['u']; })); $stale = $st['beat'] < time() - 1200; $n = count($held) + count($down) + count($gone) + count($off); $red = $urgent + count($down) + $hot; $stop = stopped(); $over = !empty($st['over']);
    $h = $stop !== '' ? 'The checks have stopped' : ($st['pause'] > time() ? 'Update time: nothing is put back right now' : ($n ? ($red ? count_of($red, 'thing needs', 'things need') . ' you now' : count_of($n, 'change is', 'changes are') . ' waiting for your OK') : ($over ? 'Too many files to look at' : 'Every file matches its good copy')));
    $o = "<h1>$h</h1>" . say($msg) . '<p class="lead">' . ($st['beat'] ? 'Checked ' . ago($st['beat']) . '.' : 'Not checked yet.') . ' ' . count_of(count($man), 'file') . ' protected.' . ($red && ($q = count($held) + count($gone) + ($hot ? 0 : count($off)) - $urgent) ? ' ' . count_of($q, 'other change', 'other changes') . ' can wait.' : '') . ($st['web'] === 'no' ? ' Your hosting doesn\'t let the site open itself, so only the files are checked.' : '') . '</p>';
    if ($stop !== '') $o .= '<p class="say bad">' . e($stop) . '</p>';
    if ($over) $o .= '<p class="say bad">' . e(OVER) . '.</p>';
    if ($st['pause'] > time()) $o .= '<p>Upload what you need. You have until ' . date('g:i A', $st['pause']) . ' (server time), or press the button when you\'re finished.</p>' . button('resume', 'I\'m finished');
    if (!$st['beat']) $o .= cron_help(); elseif ($stale && $stop === '') $o .= '<section class="step"><h2>The checks have stopped</h2><p>They should run every five minutes. Look in <b>Cron Jobs</b> in your hosting panel for this command:</p><pre>' . e(cron_line()) . '</pre></section>';
    if ($lost = count(links_bad(load('links')))) $o .= '<p class="say bad">' . count_of($lost, 'backlink needs', 'backlinks need') . ' a look. <a href="./?p=links">Open Backlinks</a></p>';
    if ($down) { $o .= '<h2>Broken pages</h2><ul class="held">'; foreach ($down as $rel => $b) $o .= '<li class="urgent"><h3>' . e($man[$rel]['at'] ?? $rel) . '</h3><p>To a visitor, ' . e($b['why']) . '. ' . (!empty($b['rules']) && isset($held['.htaccess']) ? RULES_FIRST : 'The file itself matches its good copy, so ask your hosting what changed') . '.</p>' . (can_be_meant($b) ? '<div class="do">' . button('asis', 'It\'s meant to be like this', ['rel' => $rel, 'seen' => $b['why']], 'second') . '</div>' : '') . '</li>'; $o .= '</ul>'; }
    if ($off) {
        $o .= '<h2>Pages that open something else</h2><p>These pages now open something on your site that isn\'t one of your approved pages. If you didn\'t do this, ask your hosting what changed.</p>' . (count($off) > 2 ? '<div class="do">' . button('movedok', 'All ' . count($off) . ' are meant to be like this', ['kind' => 2, 'seen' => seen_moved($st['bad'], 2)], 'second') . '</div>' : '') . '<ul class="held">';
        foreach ($off as $rel => $b) $o .= '<li class="' . ($hot ? 'urgent' : 'calm') . '"><h3>' . e($man[$rel]['at'] ?? $rel) . '</h3><p>To a visitor, ' . e($b['why']) . '.</p><div class="do">' . button('asis', 'It\'s meant to be like this', ['rel' => $rel, 'seen' => $b['why']], 'second') . '</div></li>'; $o .= '</ul>';
    }
    if ($gone) {
        $o .= '<h2>Pages that send visitors on</h2><p>These pages now open another page of your site, and that one works. The change in your server rules does it.</p>' . (count($gone) > 2 ? '<div class="do">' . button('movedok', 'All ' . count($gone) . ' are fine', ['kind' => 1, 'seen' => seen_moved($st['bad'], 1)], 'second') . '</div>' : '') . '<ul class="adds">';
        foreach ($gone as $rel => $b) $o .= '<li><span>' . e($man[$rel]['at'] ?? $rel) . '<small>Now ' . e($b['why']) . '.</small></span>' . button('asis', 'That\'s fine', ['rel' => $rel, 'seen' => $b['why']], 'second') . '</li>'; $o .= '</ul>';
    }
    if ($held) {
        $by = []; foreach ($held as $x) $by[$x['type']] = ($by[$x['type']] ?? 0) + 1; $o .= '<h2>Waiting for you</h2>'; $all = '';
        $w = ['changed' => ['Keep all %d changes', 'Put all %d old ones back'], 'new' => ['Keep all %d new files', 'Remove all %d new files'], 'gone' => ['Leave all %d gone', 'Put all %d back']];
        foreach ($by as $t => $c) if ($c > 2) $all .= '<div class="do">' . button('keepall', sprintf($w[$t][0], $c), ['type' => $t, 'seen' => seen_all($held, $t)], 'second') . button('backall', sprintf($w[$t][1], $c), ['type' => $t, 'seen' => seen_all($held, $t)], 'second') . '</div>';
        $o .= $all . '<ul class="held">'; foreach (array_slice($held, 0, 60, true) as $rel => $x) $o .= held_item($rel, $x, $man); $o .= '</ul>' . (count($held) > 60 ? '<details><summary>And ' . (count($held) - 60) . ' more</summary><ul class="files">' . implode('', array_map(static function ($rel, $x) { return '<li>' . e($rel) . ': ' . e(implode('. ', array_column($x['why'], 'm'))) . '</li>'; }, array_map('strval', array_keys(array_slice($held, 60, null, true))), array_slice($held, 60))) . '</ul></details>' : '');
    }
    $pages = array_filter($man, static function ($m) { return isset($m['at']); }); uasort($pages, static function ($a, $b) { return strcmp($a['at'], $b['at']); });
    foreach ($held as $rel => $x) if ($x['type'] === 'new' && is_page($rel)) $pages[$rel] = ['at' => "/$rel", 'sig' => ['title' => 'New page']];
    $c = ['good' => 0, 'wait' => 0, 'red' => 0]; $wall = ''; $few = count($pages) <= 48;
    foreach ($pages as $rel => $m) { $k = isset($down[$rel]) || !empty($held[$rel]['u']) || ($hot && isset($off[$rel])) ? 'red' : (isset($held[$rel]) || isset($gone[$rel]) || isset($off[$rel]) ? 'wait' : 'good'); $c[$k]++; $t = ['good' => 'matches its good copy', 'wait' => 'waiting for your OK', 'red' => 'needs you now'][$k]; $wall .= '<li><a class="' . $k . '" href="' . e($s['base'] . at_url($m['at'])) . '" target="_blank" rel="noopener" title="' . e("$m[at]: $t") . '"><i></i><span' . ($few ? '' : ' class="off"') . '>' . preg_replace('~[/-]~', '$0<wbr>', e($m['at'] === '/' ? 'Home' : trim($m['at'], '/'))) . ($k === 'good' ? '' : '<em>, ' . $t . '</em>') . '</span></a></li>'; }
    $o .= '<h2>' . count_of(count($pages), 'page') . '</h2><ul class="wall' . ($few ? ' named' : '') . '">' . $wall . '</ul>';
    $k = array_filter([$c['good'] ? "<span class=\"good\"><i></i>$c[good] good</span>" : '', $c['wait'] ? "<span class=\"wait\"><i></i>$c[wait] waiting for your OK</span>" : '', $c['red'] ? "<span class=\"red\"><i></i>$c[red] " . ($c['red'] === 1 ? 'needs' : 'need') . ' you now</span>' : '']); $o .= '<p class="key">' . implode('', $k) . '</p>';
    if ($st['pause'] <= time() && $st['beat']) $o .= '<section class="step"><h2>Changing your site?</h2><p>Press this first and nothing is put back for an hour. Afterward the board lists what changed and you keep it all with one button.</p>' . button('pause', 'I\'m updating my site', [], 'second') . '</section>';
    if ($st['log']) { $o .= '<h2>Lately</h2><ul class="log">'; foreach (array_slice($st['log'], 0, 5) as $l) $o .= '<li><time>' . ago($l['t']) . '</time> ' . e($l['m']) . '</li>'; $o .= '</ul>'; }
    page(($n ? "($n) " : '') . site_host($s) . ' board', $o, '');
}
function pages_menu($pages, $pick, $id) { $o = '<option value="">Pick a page</option>'; foreach ($pages as $at => $t) $o .= '<option value="' . e($at) . '"' . ($at === $pick ? ' selected' : '') . '>' . e($at . ($t !== '' ? "  ($t)" : '')) . '</option>'; return "<select name=\"to\" id=\"$id\" required>$o</select>"; }
function view_dead($msg, $s, $st, $man) {
    $ht = (string) site_read($s, '.htaccess'); $list = redirects($ht); $dead = dead_list($st, $list); $pages = pages_of($man); ksort($pages); $on = dead_on($s);
    $o = '<h1>' . ($on ? ($dead ? count_of(count($dead), 'dead address', 'dead addresses') . ' visitors still try' : 'No dead addresses to deal with') : 'See which missing pages visitors ask for') . '</h1>' . say($msg);
    if (!$on) $o .= '<p>When someone opens an address that doesn\'t exist, the tool notes the address and still shows your usual "not found" page. It never keeps who the visitor was. This adds one rule to your <code>.htaccess</code>, tries it out, and takes it back if anything breaks.</p>' . button('deadon', 'Start noting dead addresses');
    else $o .= '<p>An address shows up here after 3 visits, or once when another page links to it.</p>';
    if ($dead) { $o .= '<ul class="held">'; $i = 0; foreach (array_slice($dead, 0, 60, true) as $p => $d) { $i++; $o .= '<li class="calm"><h3>' . e($p) . '</h3><p>' . count_of($d['n'], 'visit') . ', last on ' . date('M j', strtotime($d['last'])) . ($d['from'] ? '. Linked from ' . e(implode(', ', $d['from'])) : '') . '</p><form method="post" class="row">' . csrf() . '<input type="hidden" name="from" value="' . e($p) . "\"><label for=\"d$i\">Send visitors to</label>" . pages_menu($pages, suggest($p, $pages), "d$i") . '<button name="do" value="redirect">Redirect</button><button name="do" value="hide" class="second" formnovalidate>Leave it missing</button></form></li>'; } $o .= '</ul>'; }
    $o .= '<h2>Add a redirect yourself</h2><form method="post" class="row">' . csrf() . '<label for="from">Old address</label><input id="from" name="from" placeholder="/old-page" required pattern="/.+"><label for="to">Send visitors to</label>' . pages_menu($pages, '', 'to') . '<button name="do" value="redirect" class="second">Redirect</button></form>';
    if ($list) { $o .= '<h2>Working redirects</h2><table><thead><tr><th>Old address</th><th>Goes to</th></tr></thead><tbody>'; foreach ($list as $r) $o .= '<tr><td>' . e($r['from']) . '</td><td>' . e($r['to']) . '</td></tr>'; $o .= '</tbody></table>'; }
    if ($on) $o .= '<p>' . button('deadoff', 'Stop noting dead addresses', [], 'plain') . '</p>';
    page('Dead addresses', $o, 'dead');
}
function view_map($msg, $s, $st, $man) {
    [$files, $main, $list] = map_read($s); $m = $st['map']; $left = array_filter(array_keys($m['left'] ?? []), static function ($a) use ($man) { return isset(pages_of($man)[$a]); }); $left = array_filter($left, static function ($a) use ($list) { return !isset($list[rtrim($a, '/') ?: '/']); });
    $o = '<h1>' . ($files ? count_of(count($list), 'page') . ' in your sitemap' : (map_can() ? 'Your site has no sitemap' : 'The sitemap can\'t be read')) . '</h1>' . say($msg);
    if (!map_can()) $o .= '<p>' . e(MAP_NO) . '. You can switch it on in your hosting panel, under PHP extensions.</p>';
    elseif (!$files) $o .= '<p>A sitemap tells Google which pages you have. The tool can make one from your approved pages and keep it right.</p>' . button('mapmake', 'Make my sitemap');
    else $o .= '<p>' . ($s['map'] ? 'Once an hour, new pages you approve go in, dead and hidden pages come out, and a page\'s date moves when its content changes.' : 'Upkeep is switched off in Settings.') . ' <a href="' . e("$s[base]/$main") . '" target="_blank" rel="noopener">Open ' . e($main) . '</a></p>' . (!empty($m['why']) ? '<p class="say bad">On hold: ' . e($m['why']) . '.</p>' : '');
    if ($files && $left) { $o .= '<h2>Pages it leaves out</h2><p>These weren\'t in your sitemap when you set this up. Add the ones Google should know about.</p><ul class="adds">'; foreach ($left as $a) $o .= '<li><span>' . e($a) . '</span>' . button('mapadd', 'Add', ['at' => $a], 'second') . '</li>'; $o .= '</ul>'; }
    if (!empty($m['log'])) { $o .= '<h2>What changed</h2><ul class="log">'; foreach ($m['log'] as $l) $o .= '<li><time>' . ago($l['t']) . '</time> ' . e($l['m']) . '</li>'; $o .= '</ul>'; }
    page('Sitemap', $o, 'map');
}
function view_history($msg, $s, $st) {
    $o = '<h1>History</h1>' . say($msg); if ($st['undo']) { $o .= '<h2>Your last decisions</h2><ul class="adds">'; foreach ($st['undo'] as $u) $o .= '<li><span>' . e($u['what'] === 'redirect' ? "Redirect from $u[from] to $u[to]" : "$u[rel]: $u[what]") . ' <time>' . ago($u['t']) . '</time></span>' . button('undo', 'Undo', ['id' => $u['id']], 'second') . '</li>'; $o .= '</ul>'; }
    $o .= '<h2>Everything that happened</h2>'; if (!$st['log']) $o .= '<p>Nothing yet.</p>'; $day = ''; $o .= '<ul class="log">'; foreach ($st['log'] as $l) { $d = date('F j', $l['t']); if ($d !== $day) { $o .= "<li class=\"day\">$d</li>"; $day = $d; } $o .= '<li><time>' . date('g:i A', $l['t']) . '</time> ' . e($l['m']) . '</li>'; } page('History', "$o</ul>", 'history');
}
function view_settings($msg, $s, $st) {
    $o = '<h1>Settings</h1>' . say($msg) . '<form method="post" class="fields">' . csrf() . field('email', 'Email for alerts', $s['email'], 'Urgent things at once, everything else once a day.', 'email') . field('base', 'Your site\'s address', $s['base'], '', 'url', 'required')
        . '<fieldset><legend>What it does by itself</legend>' . tick('heal', 'Put missing files back', $s['heal']) . tick('webcheck', 'Open the pages like a visitor would', $s['webcheck']) . tick('map', 'Keep the sitemap right', $s['map']) . tick('media', 'Protect pictures and fonts too', $s['media']) . '</fieldset>'
        . area('feed', 'Pages that update themselves', $s['feed'], 'One per line, like news.html or blog/*. Ordinary updates on these go through without asking. Risky ones still wait.') . area('skip', 'Folders and files to ignore', $s['skip'], 'One per line, like stats or uploads/*.') . '<button name="do" value="settings">Save</button></form>'
        . '<h2>Emails</h2><p>' . ($s['email'] === '' ? 'No address set, so nothing is sent.' : (($st['mail'] ?? '') === 'no' ? 'The last email could not be sent. Your hosting may block the PHP mail function.' : 'Send one to see that it arrives. Look in the spam folder too.')) . '</p>' . ($s['email'] === '' ? '' : button('testmail', 'Send a test email', [], 'second'))
        . '<h2>Watch the watcher</h2><p>Point any free uptime checker at this address. It answers with an error when the 5-minute checks stop.</p><pre>' . e(board_url($s) . 'health.php') . '</pre><h2>The 5-minute check</h2><pre>' . e(cron_line()) . '</pre>'
        . '<h2>Change the password</h2><form method="post" class="fields">' . csrf() . field('old', 'Password now', '', '', 'password', 'required autocomplete="current-password"') . field('pass', 'New password', '', 'At least 10 characters.', 'password', 'required minlength="10" autocomplete="new-password"') . '<button name="do" value="password" class="second">Change it</button></form>';
    page('Settings', $o, 'settings');
}
