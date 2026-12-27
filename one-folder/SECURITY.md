# Security

The tool can write to your website, so its board is locked down:

- Setup needs a one-time code that only someone with access to your files can read.
- The password is stored as a hash. Eight wrong tries lock that visitor out for 15 minutes, also when they come all at once.
- Every button carries a one-time form key, and the session cookie can't be read by scripts or sent from other sites.
- The board runs no scripts and loads nothing from other sites.
- It only writes inside your site's folder, never through links, and saves a copy before it changes a file.
- The backlink check opens only public web addresses, never ones inside the hosting's own network. It connects to the exact address it checked.
- A button acts only on the exact version of the file you were shown. If it changed since you opened the board, nothing happens and you're asked to look again.
- Only missing files, and server rules that break or hide your pages, are put back without asking.

Use the board over https.

The tool runs with the same rights as your website. Someone who already controls your hosting account can switch it off. It notices new program files in its own folder, but not changes inside its own files. Point an outside uptime checker at `selfheal/health.php`, which answers with an error when the checks stop.

## Reporting a problem

Please report security problems by email to hello@highsalience.com, not in a public issue.
