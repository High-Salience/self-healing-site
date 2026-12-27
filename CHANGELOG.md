# Changes

## 2.1.0

A full review of the code, with a test for every fix that matters. To update, see "Updating from an older version" in `SETUP-WITH-AI.md`.

- **Repairs only put back what is missing.** A page file that is there but changed is never replaced without you: it waits on the board with a button to put the old one back. Hijacked server rules are still put back by themselves.
- Pages are read the way a browser reads them, and every tag is looked at, so code, redirects and noindex tags can no longer be hidden from the check with odd HTML.
- "Keep it" approves only the version you were shown.
- "Put the old one back" and "Undo" replace only the version you were shown, never something uploaded after it.
- An outage at your host no longer undoes your own `.htaccess` edit, and it sends two emails, not one per page.
- Pages you put behind a password, or redirect inside your own site, wait for you. The server rules are not undone. `add --drop` takes a page off the board.
- A new `.htaccess` file, or a new line in it that leads to another site, is never approved in bulk, only by name. `check` shows the lines that changed.
- With repairs off, the server rules are still watched, and you hear about it when the helper stops.
- `add` names every new page it approves, and says when one has code no older page has.
- A copy you keep on the board is only used for repairs once the helper has seen the same file on the server.
- Odd characters in a page title can no longer stop the alert emails.
- `approve` refuses server rules while pages don't open, and pages that are empty or cut off. The older rules are kept in the `my` folder.
- Page addresses from the site are never read by a shell on your computer.
- `heal-on` keeps pages protected that are missing or changed at that moment.
- A page whose code differs on every visit is one alert, not one per check.
- One site going down no longer delays the checks of the others.
- A server rules file that appears out of nowhere is an urgent change.
- If the helper is stopped while testing new server rules, it puts the old ones back on its next run.
- The board no longer says "Everything is working" when checks or emails have stopped.
- Many broken pages come back much faster, up to 10 per check.
- `add` keeps protecting pages that fail for a moment, and `init` never replaces another Worker.
- Fewer false alarms and no repeated emails when Cloudflare's storage answers late.

## 2.0.0

The main version now runs on Cloudflare with a small helper on the site's server, and comes with a setup guide an AI coding tool can follow. The first version, which runs on the hosting alone, is in `one-folder`.

## 1.0.0

First version.
