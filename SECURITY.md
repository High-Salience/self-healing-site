# Security

- The board never holds a password or key to your hosting. The helper calls the board, never the other way around.
- Each site's helper has its own key, which works for that site only. The email and report scripts share one smaller key across your sites. It can read alerts and send in counts and reports, and it can't change a page.
- The helper writes only inside the site's public folder, only html, css, js, txt and xml files and `.htaccess`, never PHP. It saves a copy before it replaces a file.
- The helper's folder sits outside the public folder, so visitors can't open it.
- The board is private and asks for a password. It tells search engines to stay away.
- `my/` on your computer holds the keys and the password. Never commit or share it.

Whoever controls your Cloudflare account can change what the helper puts on your site. Turn on two-step sign-in there.

## Reporting a problem

Please report security problems by email to hello@highsalience.com, not in a public issue.
