<?php
// Self-Healing Site: notes one real visitor's 404. Included by a site's 404 page with @include, so if this file is
// missing or anything in it fails, the 404 page works exactly as before. Keeps no IP address and no query string.
(static function () {
    try {
        if (isset($_SERVER['HTTP_X_SELF_HEALING']) || !in_array($_SERVER['REQUEST_METHOD'] ?? '', ['GET', 'HEAD'], true)) return;
        $ua = (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
        if (strlen($ua) < 25 || preg_match('~bot|crawl|spider|slurp|curl|wget|python|java/|go-http|okhttp|axios|node|headless|scan|monitor|preview|facebookexternal|checker|http-?client|libwww|perl|ruby|php~i', $ua)) return;
        $path = parse_url((string) ($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
        if (!is_string($path) || !preg_match('~^/[A-Za-z0-9._\~/-]{1,300}$~', $path)) return;
        if (preg_match('~\.(php\d?|aspx?|jsp|env|git|sql|bak|zip|rar|gz|ini|ya?ml|log|cgi|sh|map|png|jpe?g|gif|webp|svg|ico|css|js|woff2?|txt|xml|json)$|^/(wp-|\.|cgi-bin|vendor|admin)~i', $path)) return;
        $host = strtolower(preg_replace('~^www\.~i', '', (string) ($_SERVER['HTTP_HOST'] ?? '')));
        if (!preg_match('~^[a-z0-9.-]{4,80}$~', $host)) return;
        $ref = '';
        $r = parse_url((string) ($_SERVER['HTTP_REFERER'] ?? ''));
        if (is_array($r) && !empty($r['host'])) {
            $ref = strtolower(preg_replace('~^www\.~i', '', $r['host'])) . ($r['path'] ?? '');
            if (!preg_match('~^[a-z0-9.-]{3,100}(/[A-Za-z0-9._\~/%-]{0,200})?$~i', $ref)) $ref = '';
        }
        $f = __DIR__ . '/404/' . $host . '.log';
        if (@filesize($f) > 1000000) return; // a flood stops here, it never fills the disk
        @file_put_contents($f, gmdate('Y-m-d') . "\t" . $path . "\t" . $ref . "\n", FILE_APPEND | LOCK_EX);
    } catch (\Throwable $e) {
    }
})();
