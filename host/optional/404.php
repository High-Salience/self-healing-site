<?php
// Your "page not found" page, with a visit counter in front of it. Put this in your public folder and add this line to .htaccess:
//   ErrorDocument 404 /404.php
// It shows your own 404.html when you have one. If the counter is missing or fails, visitors see no difference.
@include '{PRIVATE}/log404.php';
http_response_code(404);
header('X-Robots-Tag: noindex');
if (is_file(__DIR__ . '/404.html')) readfile(__DIR__ . '/404.html');
else echo '<!doctype html><html lang="en"><meta charset="utf-8"><title>Page not found</title><h1>Page not found</h1><p><a href="/">Go to the home page</a></p></html>';
