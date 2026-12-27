<?php
// Self-Healing Site: notes one page visit (time on screen, depth, next click). Included by /seen.php on the site.
// Keeps no IP address: visits by one person on one day share a short code made with a secret that is thrown away the next day.
(static function () {
    try {
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || isset($_SERVER['HTTP_X_SELF_HEALING'])) return;
        $ua = (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
        if (strlen($ua) < 25 || preg_match('~bot|crawl|spider|slurp|curl|wget|python|java/|go-http|okhttp|axios|node|headless|scan|monitor|preview|facebookexternal|checker|lighthouse|libwww|perl|ruby|php~i', $ua)) return;
        $host = strtolower(preg_replace('~^www\.~i', '', (string) ($_SERVER['HTTP_HOST'] ?? '')));
        if (!preg_match('~^[a-z0-9.-]{4,80}$~', $host)) return;
        $o = parse_url((string) ($_SERVER['HTTP_ORIGIN'] ?? $_SERVER['HTTP_REFERER'] ?? ''), PHP_URL_HOST);
        if (!is_string($o) || strtolower(preg_replace('~^www\.~i', '', $o)) !== $host) return;
        $raw = (string) file_get_contents('php://input', false, null, 0, 2100);
        if (strlen($raw) > 2000 || !is_array($b = json_decode($raw, true))) return;
        $s = static fn($k) => is_string($b[$k] ?? null) ? $b[$k] : '';
        $n = static fn($k, $max) => max(0, min($max, is_numeric($b[$k] ?? null) ? (int) $b[$k] : 0));
        if (!preg_match('~^[a-z0-9]{8,12}$~', $s('i')) || !preg_match('~^/[A-Za-z0-9._\~/-]{0,300}$~', $s('p'))) return;
        $src = strtolower(preg_replace('~^www\.|:\d+$~i', '', $s('r')));
        if (!preg_match('~^[a-z0-9.-]{2,90}$~', $src)) $src = '';
        $utm = strtolower(preg_replace('~^www\.~i', '', $s('u')));
        if ($src === '' && preg_match('~^[a-z0-9.-]{2,60}$~', $utm)) $src = $utm;
        $next = preg_match('~^(/[A-Za-z0-9._\~/-]{0,300}|[A-Za-z0-9.-]{3,90})$~', $s('n')) ? $s('n') : '';
        $dir = __DIR__ . '/visits'; $day = gmdate('Y-m-d');
        if (!is_dir($dir) && !@mkdir($dir, 0700)) return;
        $sf = "$dir/secret.txt"; $sec = (string) @file_get_contents($sf);
        if (strpos($sec, $day) !== 0) { $sec = $day . ' ' . bin2hex(random_bytes(16)); @file_put_contents($sf, $sec, LOCK_EX); @chmod($sf, 0600);
            foreach (glob("$dir/*.log") ?: [] as $x) if (substr($x, -14, 10) < gmdate('Y-m-d', time() - 60 * 86400)) @unlink($x); } // once a day
        $who = substr(hash('sha256', $sec . '|' . ($_SERVER['HTTP_CF_CONNECTING_IP'] ?? $_SERVER['REMOTE_ADDR'] ?? '') . '|' . $ua), 0, 10);
        $f = "$dir/$host-$day.log";
        if (@filesize($f) > 1000000) return; // a flood stops here, it never fills the disk
        @file_put_contents($f, implode("\t", [time(), $s('i'), $who, $s('p'), $src, $n('b', 1), $n('t', 7200), $n('s', 100), $n('m', 1), $n('a', 1), $next]) . "\n", FILE_APPEND | LOCK_EX);
    } catch (\Throwable $e) {
    }
})();
