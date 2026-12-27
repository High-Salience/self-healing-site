# Self-Healing Site

Keeps a good copy of every page on your website and puts it back when something breaks.

It's one folder of PHP files. You upload it, choose a password, approve your site as it is, and add one cron job. There's no database, no account anywhere else, and no service to pay for.

**[Download it](https://github.com/High-Salience/self-healing-site/releases/latest/download/self-healing-site-one-folder.zip)** (free, MIT license)

![The demo page: a pretend bakery site beside the board, which shows a lost backlink and a hacked page](https://raw.githubusercontent.com/High-Salience/self-healing-site/main/one-folder/demo/demo.jpg)

## What it does every 5 minutes

- **Puts missing files back.** A page has to be missing on two checks in a row, so an upload in progress is left alone. If many files vanish at once, it asks you first. A file that is still there but changed is never replaced until you press a button. The one exception is `.htaccess`, two points down.
- **Holds changed pages for your OK.** New scripts, spam words, noindex tags, changed canonicals and lost text are marked urgent. You press Keep or Put back.
- **Spots files that appeared on the server.** New program files and new server rules are urgent, also in hidden folders, `cgi-bin` and the tool's own folder. You can remove them with one button and undo it later.
- **Opens your pages the way a visitor would.** When your `.htaccess` breaks the site or hides it from Google, the approved rules go back in by themselves. The tool first tries both versions, so an outage at your host doesn't cost you your own edit. Each repair can be undone on the History screen, and then your version stays. Redirects to another page of your own site wait for your OK. If your pages open something you never approved, like your host's default page, or another website, you hear about it and nothing is taken as normal until you say so.
- **Tells you when something keeps coming back.** If the approved rules had to go back in three times in a day, you get one email about it, at most once a day. The tool goes on putting them back.
- **Notes the dead addresses visitors still try**, guesses which page they meant, and makes the redirect when you press the button. Every new rule is tested, and taken back if it fails.
- **Keeps your sitemap right.** Approved pages go in, dead and hidden pages and pages that send visitors on come out, and a page's date moves when its content changes.
- **Watches your backlinks.** Paste the pages that link to you. Each is opened once a day, and you hear about it when your link is gone, goes somewhere else or turns nofollow, and when the page is down or set to noindex.
- **Emails you.** Urgent things at once, everything else once a day. If the whole site is down, you get one email, and one more when it's back. If the checks can't go on, you get one email and the board says why.

What you keep, put back, redirect or stop watching can be undone from the History screen.

## What you need

- A website made of HTML files. WordPress and other sites that keep their pages in a database are not covered, and the setup says so.
- Hosting with PHP 7.4 or newer and cron jobs. PHP needs zlib for the saved copies and SimpleXML for the sitemap. Backlinks on https pages need PHP's curl or openssl, which nearly every host has on. Ordinary cPanel hosting has both.
- Apache or LiteSpeed for the redirects and the dead address list. The rest works on any server.

It passes its tests on a pretend site with PHP 8.3, but it has not run on live Apache or LiteSpeed hosting yet. Try it on a small site first and keep your own backup.

## Install

1. [Download the zip](https://github.com/High-Salience/self-healing-site/releases/latest/download/self-healing-site-one-folder.zip), unzip it and upload the `selfheal` folder into your site's folder, usually `public_html`.
2. Open `https://your-site.com/selfheal/` in your browser.
3. In your hosting's file manager, view `selfheal/setup-code.php`. Copy the code from it into the page and choose a password.
4. Look at your site. If it's right, press **Yes, approve these copies**.
5. Copy the command the board shows into **Cron Jobs** in your hosting panel, set to every five minutes.

You can rename the `selfheal` folder before step 2.

## Updating your site

Press **I'm updating my site** on the board, upload your changes, then press **I'm finished**. The next check lists what changed, and one button keeps it all.

If some pages update themselves, list them in Settings under **Pages that update themselves**. Their ordinary updates go through without asking. Risky changes still wait. To find them, the tool reads a page's code the way a browser does, so odd quotes, comments and code numbers don't hide a script. It looks inside comments too, so risky code there also waits for your OK.

## Watching your backlinks

Open **Backlinks** and paste the addresses of the pages your links are on, one per line, up to 500. The first look records how each link is now: where it goes, its words, and whether it's nofollow. After that:

- A problem has to show up on three looks, about an hour apart, before you get an email. A page that doesn't open gets half a day.
- **Check now** opens the page right away.
- **It's fine like this** accepts a link that moved, turned nofollow or sits on a page that's now noindex.
- Some sites turn automatic visitors away. Those are listed as "Can't be checked" and never raise a lost link alarm.
- Links that only appear through JavaScript can't be seen.

It watches the pages you list. It doesn't search the web for new links.

## Upgrading

Upload the new `selfheal` folder over the old one. Your password, settings and copies stay, because they live elsewhere. Coming from 1.0.0, you may be asked once about program files the tool didn't watch before, and about pages that send visitors to another website.

## Limits

- New files over 5 MB are only watched when they can run as a program. An approved file that grows past 5 MB is held as urgent, and its approved copy is kept.
- Files over 50 MB can't be put back or removed with a button.
- Over 20,000 files, the approved ones stay protected and new program files are still reported, but other new files are not looked at. You get an urgent email about it.
- Pages saved as UTF-16 or ISO-2022-JP can't be read, so a change to one is always urgent. A page that starts to use any other letter format than UTF-8 is urgent once. Save pages as UTF-8.
- A file whose name uses an old, non-UTF-8 encoding is reported, but the tool can't protect it. Pictures with such names are not watched.

## Removing it

1. On the Dead addresses screen, press **Stop noting dead addresses**.
2. Delete the cron job.
3. Delete the `selfheal` folder and the data folder. The data folder's address is in `selfheal/place.php`.

Redirects you made stay in your `.htaccess`, between two marked lines.

## Where things are kept

Copies, settings and history go in a folder named `selfheal-data-` plus random letters, next to your public folder. If the hosting doesn't allow that, it goes inside the tool's folder. Apache and LiteSpeed then block web access to it. Other servers, like nginx, ignore that rule, so there only the random name protects it. Copies nothing uses any more are deleted after 30 days. When a file changes again while it waits for your OK, the version in between is deleted right away. The tool keeps a spare of its own records, ending in `.bak`, and uses it when a record gets damaged.

Nothing is sent anywhere except the emails you ask for. If you list backlinks, your server opens those pages once a day like any visitor would, calling itself SelfHealingSite, without naming your site. The dead address list keeps the address, the day and the page that linked to it. It keeps no IP addresses and nothing after the question mark.

## Tests

`node tests/all.mjs` runs everything in under a minute. It needs Node 20 and PHP. `run.mjs` installs the tool on a pretend site and goes through setup, repairs, hacks, redirects, sitemap, backlinks and sign-in. `fixes.mjs`, `review.mjs`, `outage.mjs` and `hijack.mjs` check the problems fixed in 1.1.0.

`demo/index.html` in the [repository](https://github.com/High-Salience/self-healing-site) is a stand-alone page where people can break a pretend site and watch it heal.

## Who made it

[High Salience](https://highsalience.com/), an AI search and SEO agency. MIT license: use it, change it, share it.
