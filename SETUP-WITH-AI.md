# Setup guide for your AI

**If you own the site:** open this folder in Claude Code, Codex, Cursor or another AI coding tool and say:

> Read SETUP-WITH-AI.md and set this up for my site, example.com.

**If you are the AI:** follow the steps in order. Do the work yourself and stop only for the parts marked **OWNER**. Say in plain words what you are doing. Never print, paste or commit anything from `my/`: it holds the keys and the board password.

## What you are installing

- **The board:** a Cloudflare Worker on the owner's account. It opens the site's pages from outside, keeps the approved copies and shows a private web page.
- **The helper:** a few small PHP scripts on the site's own server, in a folder visitors can't reach. Every 5 minutes it asks the board for work and puts approved copies back. The board never holds a key to the hosting.

## Before you start

Check these, and stop with a clear reason if one fails:

1. Node 20 or newer (`node -v`).
2. The site is made of HTML files. It must not be WordPress, Shopify, Wix, Squarespace or another system that builds pages on every visit. A site exported by a static site generator is fine.
3. The site's server runs PHP 7.4 or newer from cron. Normal cPanel hosting does. GitHub Pages, Cloudflare Pages, Netlify and Vercel do not.
4. Apache or LiteSpeed is needed for redirects and server rules. On nginx, page repairs still work.
5. You can reach the server: SSH, or a control panel file manager the owner is signed in to.
6. **Make a full backup of the site first**, and tell the owner where it is.

Then ask the owner, in one message:

- The address alerts should go to.
- An email address on their own domain to send from, like `alerts@example.com`.
- Whether they also want urgent alerts in Slack or Discord, which can show them on a phone. That needs a webhook (step 1). Recommend it: it is the only alert that still works when the site's own server is down.

## 1. Make the board

**OWNER:** sign in to Cloudflare. Run `npx wrangler login` and let them approve it in the browser. A free account is enough.

```
node tools/board.mjs init --name my-sites-board --email owner@example.com --from alerts@example.com --timezone America/New_York --webhook https://hooks.slack.com/...
```

- `--webhook` is optional. It takes a Slack or Discord webhook address, or any https address that accepts a plain text POST. Free ntfy.sh topics are not reliable here: ntfy counts messages by sender address, and everyone on Cloudflare shares those, so its daily limit is often used up.
- If their Cloudflare login has more than one account, set `CLOUDFLARE_ACCOUNT_ID` to the right one first. `init` saves it for later commands.
- If it says a Worker with that name already exists and it is the owner's own board from before, follow [Updating from an older version](#updating-from-an-older-version) instead. If not, pick another `--name`. `init` never replaces a Worker it didn't make.
- If it says there is no workers.dev address: **OWNER** opens Workers in the Cloudflare dashboard once and picks a name. Then run `init` again.
- A new address takes a few minutes to start answering. With a webhook, then run `node tools/board.mjs test-alert`. **OWNER:** check that the test arrived.
- Tell the owner the board's address, and that the password is `BOARD_PASSWORD` in `my/secrets.json`. They open that file themselves.

On Windows with Git Bash, put `MSYS_NO_PATHCONV=1` in front of commands that contain server paths.

## 2. Add the site

Find these on the server first:

- `--home`: the account's home folder, such as `/home/owner`.
- `--docroot`: the folder that holds the site's `index.html`, such as `/home/owner/public_html`.
- `--php`: the command line PHP. The default is `/usr/local/bin/php`. Check it with `which php`.

```
node tools/board.mjs add example.com --home /home/owner --docroot /home/owner/public_html --php /usr/local/bin/php
```

Optional:

- `--watch-links shop.example.com` checks that links to that domain stay on the pages.
- `--sitemap https://example.com/my-sitemap.xml` is needed when the sitemap is not in `robots.txt` and not at `/sitemap.xml`. Zipped sitemaps work too. Only a `sitemap*.xml` file in the main folder is also watched for changes.
- `--feed "/news,/blog*"` lists pages that update themselves, so ordinary updates don't wait for an OK.
- `--drop "/members.html"` leaves pages off the board, for example pages behind a password. A new list replaces the old one, and `--drop "/"` empties it.

**Stop and read the output.** It lists scripts from other sites, frames and spam words. Show the owner anything they may not know. Also read the site's `.htaccess` yourself, and run `curl -sI -A Googlebot https://example.com/`. If either has a `noindex`, ask the owner whether it is on purpose. These copies are already saved as the approved ones. If the site is hacked, clean it. If the helper is on the server already, wait 5 minutes so it sees the clean `.htaccess`. Then run `check` and `approve` before you go on.

## 3. Put the helper on the server

```
node tools/board.mjs helper example.com
```

It makes `my/out/selfheal-example.com.tar.gz` and prints the cron lines.

- **With SSH:** copy the archive to the home folder, unpack it with `tar -xzf`, delete the archive, then put the cron lines in a file and add them with `(crontab -l 2>/dev/null; cat new-lines.txt) | crontab -`, which keeps the jobs already there.
- **With cPanel:** upload the archive to the home folder in File Manager, extract it, delete the archive, then add each line under Cron Jobs.

The folder must sit beside the public folder, never inside it. Run the `chmod` line the command printed, or set the same permissions in File Manager (700 for the folder, 600 for `config.php` and `agent-config.php`), because those files hold keys. Then run the email test the command printed. Without SSH or a Terminal in the panel, do this before you add the mailer's own cron line: add `*/5 * * * * <the test command> >> <helper folder>/mailer-test.log 2>&1`, wait until that log has a line with `sent` (`FAILED` means the server refused it), then delete the job and the log. **OWNER:** check that it arrived, spam folder included. Wait for their answer before step 4. If it didn't, the `--from` address must be a real one on a domain this server sends mail for. Fix it with `init`, run `helper` again and replace `config.php`.

For the first 10 minutes or so, `status` may say that checks have stopped or that the mailer has not checked in. That is normal on a new board.

## 4. Turn repairs on

Wait 5 minutes for the helper to check in, then:

```
node tools/board.mjs heal-on example.com
```

It compares every approved copy with the real file. The first time, it also saves the site's `.htaccess` as the approved one. It never does that again: a file that appears later has to be approved by name. Pages listed as WATCH ONLY are watched but never written to. If many pages are listed, look for something that changes pages on the way to visitors, such as Cloudflare's Email Address Obfuscation, and turn it off, then run `approve` and `heal-on` again. If `heal-on` says the helper's report is too old, wait as long as it says and run it again.

## 5. Prove it works

Don't skip this. Use a quiet page that `heal-on` did not list as WATCH ONLY, and tell the owner first that this page will be missing for up to about 15 minutes. The examples use `/about.html`. A page that was put back and an ordinary edit go in the 8 AM email. Only risky changes and pages that stay broken send an email right away.

1. On the server, rename the page's file, for example `about.html` to `about.html.test`.
2. Wait 6 minutes, so the helper has seen that the file is gone. Then run `node tools/board.mjs run example.com /about.html` twice, a minute apart. The second time it should say the page failed 2 times in a row.
3. Within about 5 minutes the helper puts the file back. Check that the page opens and that its contents equal the `.test` file. Without SSH, download both and compare them. If it isn't back yet, run the command once more and wait another 5 minutes.
4. Delete the `.test` file.
5. Edit one word on the same page. Run the same command once, wait a minute, and `status` must list the page as waiting for an OK. **OWNER:** open the board and press **Put the old one back**. Check the page 5 minutes later.
6. Run `node tools/board.mjs status`. It must say `all good`, `repairs on`, and `none` for pages that are broken or waiting. The board checks a site by itself about every 15 minutes, so `last run` can look old.

Tell the owner what you tested and what happened.

## 6. Dead addresses (optional)

This counts the missing pages real visitors ask for and suggests a redirect for each. Nothing is redirected until the owner presses the button.

1. Copy `optional/404.php` from the helper folder into the public folder.
2. Add `ErrorDocument 404 /404.php` to `.htaccess`, in place of any `ErrorDocument 404` line already there. If the site already has a PHP 404 page, add only the `@include` line from `optional/404.php` to the top of it.
3. Open a made-up address in a normal browser. It must show the 404 page and answer with code 404, and a line must appear in the `404` folder of the helper. Tools like curl are not counted.
4. For redirects from the board, `.htaccess` needs a line that says `RewriteEngine On`.
5. Wait 5 minutes, then run `check` and `approve` for the site. If the site had no `.htaccess` before, `approve example.com` leaves it alone on purpose. Read the file, then run `approve example.com .htaccess`. Until then the board shows it as an urgent change.

## 7. Links from other sites (optional)

```
node tools/board.mjs links example.com add https://blog.example/post press
```

The groups are `paid`, `press`, `own`, `profile` and `redirect` (an old domain that sends visitors here). Each page is opened about once a day. A lost, moved or nofollowed link goes in the morning email.

## 8. The hourly report (optional)

Add `--report` to the `add` command, then fill in the site's `report` part in `my/board.json`, run `add` and `helper` again, replace `sites.json` on the server and add the third cron line it prints. Every field can stay empty.

| Field | What it does |
|---|---|
| `edit` | Sitemap files it may update, such as `["sitemap.xml"]`. Dead pages come out and dates move when a page changes |
| `tag` | The Google tag id every page should have, such as `G-XXXXXXX` |
| `logs` | The server's gzipped visit logs, such as `/home/owner/logs/example.com-ssl_log-*.gz`, to show which sites send visitors |
| `skip` | Folders inside the public folder to leave out |

It writes new pages to `sitemap-new.xml` in the public folder, so add that file to `robots.txt`, then run `check` and `approve`.

**Time on page:** put `optional/seen.php` in the public folder and add `optional/visit.js` to a script every page loads. It uses no cookies and saves no IP addresses, but it does measure visits, so the site's privacy page should say so. It stops counting at about 1 MB of visits a day.

The report leaves out pages inside linked folders. If the site really shrinks to one page, delete `report-state.json` in the helper folder once, or the report stops to be safe.

## Every day after that

**After every update to the site**, or the board treats the new pages as unwanted changes. Wait 5 minutes after the upload first, so the helper has read the new files and `.htaccess`:

```
node tools/board.mjs check example.com
node tools/board.mjs approve example.com
```

If `approve` lists pages as NOT REPAIRED, wait 5 minutes and run `heal-on example.com`. A PROBLEM line is never saved in bulk. If it is right, approve that page by name. If a tool of yours leaves out the closing `</html>` on every page, add `--no-end-tags`.

After adding, removing or renaming pages, run `add example.com` right after the upload, or the board puts pages you deleted back. Then wait 5 minutes and run `heal-on example.com`. A page leaves the board only when its address answers 404, 410 or a redirect.

If a command says storage does not show your last change yet, wait a minute and run it again. Never remove the `self-healing redirects` block from `.htaccess` when you upload a new one.

## Updating from an older version

1. Copy the `my` folder from the old download into this one. It holds the keys and the list of sites.
2. Run `node tools/board.mjs init`. It keeps the same address, password and approved copies.
3. For each site, run `helper example.com`, unpack the new archive over the old helper folder and run the `chmod` line it prints. The cron jobs stay as they are.
4. If you use `optional/seen.php`, `optional/404.php` or `optional/visit.js`, leave the copies in the public folder as they are.
5. Run `add example.com`, wait 5 minutes, then run `heal-on example.com` if repairs were on.

If the board is open in a browser tab, reload it once.

## When something is wrong

| What you see | What to do |
|---|---|
| The helper has not checked in | Look at `agent.log` in its folder. An empty log is normal when nothing went wrong. The usual cause is the wrong PHP path in cron |
| `board not reached` in `agent.log` | The board address is new, the server blocks outgoing requests, or PHP has `allow_url_fopen` or openssl switched off |
| No email | Run the email test in step 3 and look at `mailer.log`. A full disk also stops emails, and the log says so |
| Repairs say `could not write the file` | The cron job runs as another user than the one that owns the site's files |
| Many pages waiting at once | The site was updated without `approve` |

## To remove it

`node tools/board.mjs remove example.com`, then delete its cron jobs and its `selfheal-example.com` folder on the server. To delete the board too, run `npx wrangler delete` in the `my` folder and delete its KV storage in the Cloudflare dashboard.
