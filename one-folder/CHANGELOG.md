# Changes

## 1.1.0

Fixes from a full review. Copy the new `selfheal` folder over the old one. There is no new setup.

- A damaged saved copy is never written to your site, and it's replaced as soon as the good file is back.
- The tool keeps a spare of its own records. If both are damaged, it stops, emails you once and never asks you to approve the site again.
- One file with an impossible name, rules that can't be written, or a missing SimpleXML no longer stop the checks.
- New program files are now noticed in hidden folders, `cgi-bin`, `node_modules` and the tool's own folder, and `.phtml`, `.phar` and `.user.ini` files count too. After the update you may be asked once about ones that were already there.
- Hidden code without quotes, and pages too big to search, are marked urgent.
- Redirect buttons refuse when the server rules changed and you haven't seen it yet.
- "Keep all" and "Remove all" can be undone in one go.
- Pages that are hidden or closed on purpose can be marked as fine. A page that was broken from the start is reported.
- Files waiting for your answer no longer stop other missing files from being put back.
- A file that keeps changing is one email per reason, and its replaced versions don't pile up.
- Very big sites can leave folders out during setup.
- Many sign-in guesses at the same moment are counted properly.
- Pages with spaces or accents in their names are opened and listed in the sitemap.
- The backlink check connects only to the address it checked.
- A button only works on the version you were shown. If the file changed after you opened the board, you're asked to look once more.
- A hack that comes after your own update is told, even when you haven't pressed Keep yet.
- Every error that stops the checks is one email and is shown on the board. Before, some stopped them without a word.
- Past 20,000 files, approved files stay protected and you get an urgent email.
- A page or program padded past 5 MB is held as urgent, and the approved copy is kept.
- A file that is rewritten all the time is reported after one more check.
- Rules hidden inside a fake cPanel block, or in a folder named like the tool's data folder, are reported.
- Files on the ignore list are never put back or overwritten.
- The spare of a record is always the newest version, so a page you deleted can't come back.
- File names in old encodings are reported once and never written down wrong.
- CGI, Perl, Python and shell programs, everything in `cgi-bin`, and names like `x.php.jpg` count as program files.
- A repair that failed is tried again at every check.
- Every place in a page where code could start is looked at, so tricks with quotes, comments, drawings, frames and code numbers no longer hide it. Older records are read again from their saved copies.
- Changes that were already waiting in 1.0.0 are judged again.
- A short outage no longer costs you your own `.htaccess` edit. The rules are only put back when they really are the cause, and you can undo that on the History screen.
- Redirects to another page of your own site wait for your OK. They are no longer taken for a broken page.
- When the whole site is down you get one email, and one more when it's back.
- The sitemap job never touches a sitemap that changed and wasn't approved yet.
- Files you uploaded in the last seconds of an update no longer raise an alarm.
- SVG pictures with code in them, UTF-16 pages, `.mjs` and `.xhtml` files are checked too.
- If the list of approved files is lost, the tool says so. It no longer asks you to approve the site again.
- A site icon written into the page is no longer taken for code.
- A redirect is only accepted by itself when it ends on one of your approved pages. When your hosting shows its own page in place of your site, you get one urgent email.
- The tool remembers where a redirect goes. If it goes somewhere else later, that counts as a change. Another website always waits for you.
- Rules pushed far to the right with spaces, and other text made to wear out a search, no longer pass as "nothing changed".
- Pages in letter formats that can hide code, like ISO-2022-JP, are urgent.
- Scripts and links in SVG pictures are found under any name they can have there.
- When something keeps rewriting your `.htaccess`, you get one email a day about it. The undo list keeps each version once, and no more than five of them.
- Undo of an automatic `.htaccess` repair lasts: your version becomes the approved one.
- A site that turns every visitor away, like with a password, is one email, and one press of a button if you meant it.
- Sites with clean addresses (/bread for bread.html) get their new pages and dates in the sitemap.
- When you switch clean addresses on or off, the pages and the sitemap follow.
- If the address in Settings is http and your site forces https, the tool says so when a redirect can't be tested.
- Pages you accepted as hidden or redirected come out of the sitemap.
- One email when the site is down now also works on a site without its own home page file.
- A "noindex" meant for another search engine is no longer taken for one that hides you from Google.
- After the update, pages that were broken when 1.0.0 first saw them are reported.

## 1.0.0

First version.
