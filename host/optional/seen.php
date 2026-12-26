<?php
// Takes the visit note a page sends when it leaves the screen. The work is in the private folder; without it this does nothing.
http_response_code(204);
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');
@include '{PRIVATE}/seen.php';
