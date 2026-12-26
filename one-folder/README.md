# Self-Healing Site

Keeps a good copy of every page on your website and puts it back when something breaks.

It's one folder of PHP files. You upload it, choose a password, approve your site as it is, and add one cron job. There's no database, no account anywhere else, and no service to pay for.

**[Download it](https://github.com/High-Salience/self-healing-site/releases/latest/download/self-healing-site-one-folder.zip)** (free, MIT license)

![The demo page: a pretend bakery site beside the board, which shows a lost backlink and a hacked page](https://raw.githubusercontent.com/High-Salience/self-healing-site/main/one-folder/demo/demo.jpg)

## What it does every 5 minutes

- **Puts missing files back.** A page has to be missing on two checks in a row, so an upload in progress is left alone. If many files vanish at once, it asks you first.
- **Holds changed pages for your OK.** New scripts, spam words, noindex tags, changed canonicals and lost text are marked urgent. You press Keep or Put back.
- **Spots files that appeared on the server.** New program files and new server rules are urgent. You can remove them with one button and undo it later.
- **Opens your pages the way a visitor would.** When your `.htaccess` breaks the site or hides it from Google, the approved rules go back in.
- **Notes the dead addresses visitors still try**, guesses which page they meant, and makes the redirect when you press the button. Every new rule is tested, and taken back if it fails.
- **Keeps your sitemap right.** Approved pages go in, dead and hidden pages come out, and a page's date moves when its content changes.
- **Watches your backlinks.** Paste the pages that link to you. Each is opened once a day, and you hear about it when your link is gone, goes somewhere else or turns nofollow, and when the page is down or set to noindex.
- **Emails you.** Urgent things at once, everything else once a day.

What you keep, put back, redirect or stop watching can be undone from the History screen.

## What you need

- A website made of HTML files. WordPress and other sites that keep their pages in a database are not covered, and the setup says so.
- Hosting with PHP 7.4 or newer and cron jobs. Backlinks on https pages need PHP's curl or openssl, which nearly every host has on. Ordinary cPanel hosting has both.
- Apache or LiteSpeed for the redirects and the dead address list. The rest works on any server.

This is the first release. It passes its tests on a pretend site with PHP 8.3, but it has not run on live Apache or LiteSpeed hosting yet. Try it on a small site first and keep your own backup.

## Install

1. [Download the zip](https://github.com/High-Salience/self-healing-site/releases/latest/download/self-healing-site-one-folder.zip), unzip it and upload the `selfheal` folder into your site's folder, usually `public_html`.
2. Open `https://your-site.com/selfheal/` in your browser.
3. In your hosting's file manager, view `selfheal/setup-code.php`. Copy the code from it into the page and choose a password.
4. Look at your site. If it's right, press **Yes, approve these copies**.
5. Copy the command the board shows into **Cron Jobs** in your hosting panel, set to every five minutes.

You can rename the `selfheal` folder before step 2.

## Updating your site

Press **I'm updating my site** on the board, upload your changes, then press **I'm finished**. The next check lists what changed, and one button keeps it all.

If some pages update themselves, list them in Settings under **Pages that update themselves**. Their ordinary updates go through without asking. Risky changes still wait.

## Watching your backlinks

Open **Backlinks** and paste the addresses of the pages your links are on, one per line, up to 500. The first look records how each link is now: where it goes, its words, and whether it's nofollow. After that:

- A problem has to show up on three looks, about an hour apart, before you get an email. A page that doesn't open gets half a day.
- **Check now** opens the page right away.
- **It's fine like this** accepts a link that moved, turned nofollow or sits on a page that's now noindex.
- Some sites turn automatic visitors away. Those are listed as "Can't be checked" and never raise a lost link alarm.
- Links that only appear through JavaScript can't be seen.

It watches the pages you list. It doesn't search the web for new links.

## Upgrading

Upload the new `selfheal` folder over the old one. Your password, settings and copies stay, because they live elsewhere.

## Removing it

1. On the Dead addresses screen, press **Stop noting dead addresses**.
2. Delete the cron job.
3. Delete the `selfheal` folder and the data folder. The data folder's address is in `selfheal/place.php`.

Redirects you made stay in your `.htaccess`, between two marked lines.

## Where things are kept

Copies, settings and history go in a folder named `selfheal-data-` plus random letters, next to your public folder. If the hosting doesn't allow that, it goes inside the tool's folder with web access switched off. Copies nothing uses any more are deleted after 30 days.

Nothing is sent anywhere except the emails you ask for. If you list backlinks, your server opens those pages once a day like any visitor would, calling itself SelfHealingSite, without naming your site. The dead address list keeps the address, the day and the page that linked to it. It keeps no IP addresses and nothing after the question mark.

## Tests

`node tests/run.mjs` installs the tool on a pretend site and goes through setup, repairs, hacks, redirects, sitemap, backlinks and sign-in. It needs Node 20 and PHP.

`demo/index.html` in the [repository](https://github.com/High-Salience/self-healing-site/tree/main/one-folder) is a stand-alone page where people can break a pretend site and watch it heal.

## Who made it

[High Salience](https://highsalience.com/), an AI search and SEO agency. MIT license: use it, change it, share it.
