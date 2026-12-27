# Self-Healing Site

Watches your website from outside, puts missing pages back, and holds unexpected changes until you say they're fine.

**It is for static sites:** plain HTML files, not WordPress. Repairs need regular web hosting with PHP and cron jobs, such as cPanel. A site hosted on Cloudflare Pages, Netlify, Vercel or GitHub Pages can't use them.

It has two parts. A **board** runs on your own free Cloudflare account and opens your pages the way a visitor would. A small **helper** on your site's server puts the approved copy back when a page goes missing or its server rules are hijacked. The board has no key to your hosting.

## Set it up with your AI

1. [Download the zip](https://github.com/High-Salience/self-healing-site/releases/latest/download/self-healing-site.zip) and unzip it.
2. Open the folder in Claude Code, Codex, Cursor or another AI coding tool.
3. Say: **Read SETUP-WITH-AI.md and set this up for my site, example.com.**

It does the work and stops when it needs you: signing in to Cloudflare, uploading the helper if it can't reach your server, and checking that the test email arrived. You can also follow [SETUP-WITH-AI.md](SETUP-WITH-AI.md) by hand.

## What it does

- **Puts missing pages and hijacked server rules back.** A page has to fail on two checks in a row, so an upload in progress is left alone. A page that is still there but changed is never replaced without you.
- **Holds changed pages for your OK.** New scripts, spam words, noindex tags, changed canonicals and lost text are marked urgent. You keep the change or put the old page back.
- **Watches more than pages:** the main sitemap, robots.txt, server rules, the first 6 style and script files your home page uses, the date your domain runs out, and links to other sites you choose.
- **Lists dead addresses visitors still try**, suggests the page they meant, and makes the redirect when you press the button.
- **Watches your backlinks.** You list the pages that link to you. Each is opened about once a day, and you hear when your link is gone, moved or turned nofollow.
- **Updates your sitemap**, if you turn that on. Dead pages come out and dates move when a page changes.
- **Emails you.** Urgent things right away, everything else in one morning email. It can also send urgent alerts to Slack or Discord straight from Cloudflare, which still works when your server is down.

Repairs start switched off. You turn them on after the approved copies have been compared with your real files.

## What you need

- A website made of HTML files. WordPress, Shopify, Wix and other sites that build pages on every visit are not covered.
- Hosting with PHP 7.4 or newer and cron jobs, such as ordinary cPanel hosting. Redirects need Apache or LiteSpeed.
- A free Cloudflare account. Your site does not have to be on Cloudflare.
- Node 20 or newer on your computer, for the setup.

The board looks at one site every 5 minutes, so up to 3 sites are each checked about every 15 minutes. When a page fails, it looks again 5 minutes later. Cloudflare's free plan is enough for 4 sites, or 3 if they have several pages that update themselves every hour.

## Don't want Cloudflare?

There is a [one-folder version](one-folder/) that runs on your hosting alone: upload it, choose a password, add one cron job. [Download it here](https://github.com/High-Salience/self-healing-site/releases/latest/download/self-healing-site-one-folder.zip). It is a separate program. Because it lives on the same server as your site, it can't tell you when the whole server is down. It passes its tests on a pretend site, and it has not been tested on a live host yet.

## Updating your site

Added, removed or renamed pages? Run `node tools/board.mjs add example.com` right after the upload, or the board puts pages you deleted back.

After each update, wait 5 minutes so the helper has read the new files, then tell the board they are yours:

```
node tools/board.mjs check example.com
node tools/board.mjs approve example.com
```

Or tell your AI "I updated the site, approve it".

## Where things are kept

The approved copies and the history are in your own Cloudflare storage. Keys and the board password are in the `my` folder on your computer, which git ignores. Backups of every file the helper replaces are on your server, outside the public folder. Nothing is sent to us.

## Tests

Before this release, a fresh AI session set it up on ordinary cPanel hosting (LiteSpeed) with only this download and the guide. A deleted page came back, a planted script was reported by email and undone with one button, and a hijacked `.htaccess` that sent every visitor elsewhere was put back in 8 minutes with nobody touching it.

`node tests/run.mjs` runs the board and the helper against a pretend site: breaks, repairs, hacks, redirects, sitemap dates, backlinks and emails. It needs Node 20 and PHP.

## Who made it

[High Salience](https://highsalience.com/), an AI search and SEO agency. MIT license: use it, change it, share it.
