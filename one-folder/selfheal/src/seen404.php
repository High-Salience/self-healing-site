<?php
// Notes one real visitor's dead address. Keeps no IP address and no query string. If anything here fails, the 404 page works as before.
(static function () {
    try {
        if (isset($_SERVER['HTTP_X_SELF_HEAL']) || !in_array($_SERVER['REQUEST_METHOD'] ?? '', ['GET', 'HEAD'], true)) return;
        $ua = (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
        if (strlen($ua) < 25 || preg_match('~bot|crawl|spider|slurp|curl|wget|python|java/|go-http|okhttp|axios|node|headless|scan|monitor|preview|facebookexternal|checker|http-?client|libwww|perl|ruby|php~i', $ua)) return;
        $p = parse_url((string) ($_SERVER['REQUEST_URI'] ?? ''), PHP_URL_PATH);
        if (!is_string($p) || !preg_match('~^/[A-Za-z0-9._\~/-]{1,300}$~', $p)) return;
        if (preg_match('~\.(php\d?|aspx?|jsp|env|git|sql|bak|zip|rar|gz|ini|ya?ml|log|cgi|sh|map|png|jpe?g|gif|webp|svg|ico|css|js|woff2?|txt|xml|json)$|^/(wp-|\.|cgi-bin|vendor|admin)~i', $p)) return;
        $r = parse_url((string) ($_SERVER['HTTP_REFERER'] ?? '')); $ref = is_array($r) && !empty($r['host']) ? strtolower(preg_replace('~^www\.~i', '', $r['host'])) . ($r['path'] ?? '') : '';
        if (!preg_match('~^[a-z0-9.-]{3,100}(/[A-Za-z0-9._\~/%-]{0,200})?$~i', $ref)) $ref = '';
        $f = getenv('SELFHEAL_PLACE') ?: dirname(__DIR__) . '/place.php'; $d = is_file($f) ? require $f : ''; if (!is_string($d) || !is_dir($d)) return;
        if (@filesize("$d/dead.log") > 1000000) return; // a flood stops here, it never fills the disk
        @file_put_contents("$d/dead.log", date('Y-m-d') . "\t$p\t$ref\n", FILE_APPEND | LOCK_EX);
    } catch (\Throwable $e) {
    }
})();
