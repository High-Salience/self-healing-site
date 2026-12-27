<?php
// The board: setup, sign-in and every button.
const SH = 1;
foreach (['core', 'rules', 'check', 'actions', 'map', 'links', 'view'] as $f) require __DIR__ . "/src/$f.php";
$https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
header("Content-Security-Policy: default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
header('X-Content-Type-Options: nosniff'); header('Referrer-Policy: same-origin'); header('X-Robots-Tag: noindex, nofollow'); header('Cache-Control: no-store'); header('Content-Type: text/html; charset=UTF-8');
session_name('selfheal');
session_set_cookie_params(['lifetime' => 0, 'path' => rtrim(dirname($_SERVER['SCRIPT_NAME'] ?? '/'), '/\\') . '/', 'secure' => $https, 'httponly' => true, 'samesite' => 'Strict']);
ini_set('session.use_strict_mode', '1'); session_start();
if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(20));
$do = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' ? (string) ($_POST['do'] ?? '') : ''; $msg = $_SESSION['msg'] ?? null; unset($_SESSION['msg']);
if ($do !== '' && (!is_string($_POST['csrf'] ?? null) || !hash_equals($_SESSION['csrf'], $_POST['csrf']))) { $do = ''; $msg = [false, 'This page was open too long. Please try again.']; }
$post = static function ($k) { return isset($_POST[$k]) && is_string($_POST[$k]) ? trim($_POST[$k]) : ''; };

function code_file() { return dirname(place_file()) . '/setup-code.php'; }
function setup_code($make = true) {
    $f = code_file(); if (is_file($f) && preg_match('~code: ([a-z0-9]{12})~', (string) file_get_contents($f), $m)) return $m[1];
    if (!$make) return ''; $c = ''; for ($i = 0; $i < 12; $i++) $c .= 'abcdefghjkmnpqrstuvwxyz23456789'[random_int(0, 30)];
    if (!put_file($f, "<?php http_response_code(404); exit; ?>\nYour setup code: $c\n", 0600)) throw new Trouble('The tool can\'t write to its own folder. Give the folder write permission (755) and reload.');
    return $c;
}
function check_code($c) { usleep(700000); $r = setup_code(false); if ($r === '' || !hash_equals($r, strtolower($c))) throw new Trouble('That code doesn\'t match the one in setup-code.php.'); }
function check_pass($p) { if (strlen($p) < 10) throw new Trouble('The password needs at least 10 characters.'); return ['hash' => password_hash($p, PASSWORD_DEFAULT)]; }
function check_site($base, $root) {
    if (!preg_match('~^https?://[a-z0-9.-]+(:\d+)?/?$~i', $base)) throw new Trouble('The address should look like https://example.com');
    $r = realpath($root); $r = $r ? rtrim(str_replace('\\', '/', $r), '/') : '';
    if ($r === '' || !is_dir($r)) throw new Trouble('That folder doesn\'t exist.');
    if (strpos(tool_dir() . '/', "$r/") !== 0) throw new Trouble('The tool has to sit inside your site\'s folder, for example ' . $r . '/selfheal.');
    if (is_file("$r/wp-config.php") || is_dir("$r/wp-content")) throw new Trouble('This is a WordPress site. WordPress keeps its pages in a database, which this tool doesn\'t watch, so it would not protect you.');
    return [rtrim($base, '/'), $r];
}
function tries($by) { // counts a try before the password is looked at, so many at once can't slip past. False = too many. A right password takes its own try off again. Forgotten after 15 minutes
    $h = fopen(data_dir() . '/tries.lock', 'c'); if (!$h || !flock($h, LOCK_EX)) throw new Trouble('The data folder can\'t be written to. Is the disk full?');
    $k = substr(hash('sha256', data_dir() . ($_SERVER['REMOTE_ADDR'] ?? '')), 0, 16); $t = array_filter(load('tries'), static function ($x) { return $x[1] > time() - 900; });
    $n = $t[$k][0] ?? 0; $ok = $by < 0 || $n < 8;
    try { if ($ok) { $t[$k] = [max(0, $n + $by), time()]; save('tries', array_slice($t, -500, null, true)); } } finally { flock($h, LOCK_UN); fclose($h); }
    return $ok;
}
$lines = static function ($t) { return array_values(array_unique(array_filter(array_map(static function ($l) { return ltrim(trim($l), '/'); }, preg_split('~\r?\n~', $t)), 'strlen'))); };
function go($msg = null, $p = '') { if ($msg) $_SESSION['msg'] = $msg; header('Location: ./' . ($p ? "?p=$p" : ''), true, 303); exit; }
function enter() { session_regenerate_id(true); $_SESSION['in'] = substr(hash('sha256', load('pass')['hash']), 0, 24); $_SESSION['csrf'] = bin2hex(random_bytes(20)); }

try {
    // ---- first visit ----
    if (!data_dir()) {
        $dr = realpath((string) ($_SERVER['DOCUMENT_ROOT'] ?? '')); $dr = $dr ? str_replace('\\', '/', $dr) : ''; if ($dr === '' || strpos(tool_dir() . '/', "$dr/") !== 0) $dr = dirname(tool_dir());
        $in = ['base' => $post('base') ?: ($https ? 'https' : 'http') . '://' . preg_replace('~[^a-z0-9.:-]~i', '', $_SERVER['HTTP_HOST'] ?? ''), 'root' => $post('root') ?: $dr, 'email' => $post('email')];
        try {
            if (!function_exists('gzencode')) throw new Trouble('This hosting has PHP\'s zlib switched off, and the saved copies need it. Switch it on in your hosting panel, under PHP extensions, then reload.');
            setup_code();
            if ($do === 'setup') {
                check_code($post('code')); $pass = check_pass((string) $_POST['pass']); [$base, $root] = check_site($in['base'], $in['root']);
                if ($in['email'] !== '' && !filter_var($in['email'], FILTER_VALIDATE_EMAIL)) throw new Trouble('That email address isn\'t right.');
                $name = 'selfheal-data-' . bin2hex(random_bytes(9)); $d = '';
                foreach ([dirname($root), tool_dir()] as $up) if (@is_writable($up) && @mkdir("$up/$name", 0700)) { $d = "$up/$name"; break; }
                if ($d === '') throw new Trouble('No folder for the saved copies could be made. Check the permissions.');
                copy(__DIR__ . '/src/.htaccess', "$d/.htaccess"); file_put_contents("$d/index.html", '');
                if (!put_file(place_file(), '<?php return ' . var_export($d, true) . ";\n", 0600)) { throw new Trouble('The tool can\'t write to its own folder.'); }
                if (function_exists('opcache_invalidate')) @opcache_invalidate(place_file(), true);
                save('settings', ['root' => $root, 'base' => $base, 'email' => $in['email']]); save('pass', $pass); @unlink(code_file()); enter(); go();
            }
        } catch (Trouble $e) { $msg = [false, $e->getMessage()]; }
        view_setup($msg, true, $in); exit;
    }
    $hash = load('pass')['hash'] ?? '';
    if ($hash === '') {
        try { setup_code(); if ($do === 'reset') { check_code($post('code')); save('pass', check_pass((string) $_POST['pass'])); @unlink(code_file()); enter(); go([true, 'Your new password is set.']); } } catch (Trouble $e) { $msg = [false, $e->getMessage()]; }
        view_setup($msg, false, []); exit;
    }
    // ---- sign-in ----
    if (($_SESSION['in'] ?? '') !== substr(hash('sha256', $hash), 0, 24)) {
        if ($do === 'login') {
            if (!tries(1)) $msg = [false, 'Too many wrong tries. Wait 15 minutes.'];
            elseif (password_verify((string) ($_POST['pass'] ?? ''), $hash)) { tries(-1); enter(); go(); }
            else { usleep(500000); $msg = [false, 'That password isn\'t right.']; }
        }
        view_login($msg); exit;
    }
    if ($do === 'logout') { $_SESSION = []; session_destroy(); go(); }

    // ---- the first good copies ----
    if (!load('approved')) {
        $cur = []; $can = false;
        try {
            if ($do === 'skip') { save('settings', ['skip' => $lines($post('skip'))] + settings()); go(); }
            if ($do === 'approve') { @set_time_limit(240); approve_everything(); go([true, 'Your good copies are saved.']); }
            if ($do === 'unset') { @unlink(place_file()); $_SESSION = []; session_destroy(); go(); }
            $cur = scan(settings(), [], true); $can = true; $pages = count(array_filter(array_keys($cur), 'is_page'));
            if (!$pages) $msg = [false, 'No HTML pages were found in ' . settings()['root'] . '. This tool protects sites made of HTML files. Start over if the folder is wrong.'];
        } catch (Damaged $e) { throw $e; } catch (Trouble $e) { $msg = [false, $e->getMessage()]; }
        view_approve($msg, settings(), $cur, $can); exit;
    }

    // ---- buttons ----
    $p = (string) (is_string($_GET['p'] ?? null) ? $_GET['p'] : '');
    if ($do === 'settings') {
        [$base] = check_site($post('base'), settings()['root']); if ($post('email') !== '' && !filter_var($post('email'), FILTER_VALIDATE_EMAIL)) throw new Trouble('That email address isn\'t right.');
        locked(12, static function () use ($post, $base, $lines) {
            $s = ['base' => $base, 'email' => $post('email'), 'heal' => $post('heal') === '1', 'webcheck' => $post('webcheck') === '1', 'map' => $post('map') === '1', 'media' => $post('media') === '1', 'feed' => $lines($post('feed')), 'skip' => $lines($post('skip'))] + settings(); save('settings', $s);
            // files that are no longer watched must not look like missing ones
            $out = static function ($rel) use ($s) { return unwatched($s, $rel); }; $man = load('approved'); $st = state();
            foreach (array_keys($man) as $rel) if ($out($rel)) unset($man[$rel]); foreach (array_keys($st['held']) as $rel) if ($out($rel)) unset($st['held'][$rel]); save('approved', $man); save('state', $st);
        }); go([true, 'Saved.'], 'settings');
    }
    if ($do === 'testmail') { $ok = mail_out(settings(), site_host(settings()) . ' test email', "This is a test. Your alerts will look like this.\n\n" . board_url(settings()) . "\n"); go($ok ? [true, 'Sent. Look in your inbox, and in the spam folder.'] : [false, 'Your hosting refused to send it.'], 'settings'); }
    if ($do === 'password') { if (!tries(1)) throw new Trouble('Too many wrong tries. Wait 15 minutes.'); if (!password_verify((string) ($_POST['old'] ?? ''), $hash)) { usleep(500000); throw new Trouble('The password you have now isn\'t right.'); } tries(-1); save('pass', check_pass((string) $_POST['pass'])); enter(); go([true, 'Your password is changed.'], 'settings'); }
    if ($do !== '') { @set_time_limit(180); go([true, act($do, array_filter($_POST, 'is_string'))], in_array($p, ['dead', 'map', 'links', 'history', 'settings'], true) ? $p : ''); }
    $s = settings(); $st = state(); $man = load('approved'); load('links');
} catch (Damaged $e) { view_damaged($e->getMessage()); exit;
} catch (Trouble $e) { if ($do !== '' && data_dir() && load('approved')) go([false, $e->getMessage()], is_string($_GET['p'] ?? null) && preg_match('~^[a-z]+$~', $_GET['p']) ? $_GET['p'] : ''); $msg = [false, $e->getMessage()];
    if (empty($hash) || ($_SESSION['in'] ?? '') !== substr(hash('sha256', $hash), 0, 24)) { view_login($msg); exit; } // never the board for a visitor who isn't signed in
    $s = settings(); $st = state(); $man = load('approved');
}
switch ($p ?? '') {
    case 'dead': view_dead($msg, $s, $st, $man); break;
    case 'map': view_map($msg, $s, $st, $man); break;
    case 'links': view_links($msg, $s); break;
    case 'history': view_history($msg, $s, $st); break;
    case 'settings': view_settings($msg, $s, $st); break;
    default: view_home($msg, $s, $st, $man);
}
