# blog

The paperhurts dev blog, headed for **paperhurts.com**: a post for each project, why it happened, and tips picked up along the way.

It's built on Daybook, a blog with a living sky. Posts are markdown files; the home page is a single day, and each post sits at the hour it was written. Scroll from sunrise to stars. Weather rolls through on its own.

## Run it

Needs Node 20 or newer.

```sh
npm install
npm run dev      # http://localhost:4321, shows drafts, reloads when you save
npm run build    # writes the finished site to dist/
```

## Write a post

Add a markdown file to `posts/`. The filename becomes the URL, so `posts/2026-09-09-after-the-storm.md` lives at `/posts/after-the-storm/`.

```md
---
title: The ten minutes after a storm
date: 2026-09-09 19:24
---

The best air of the day comes right after the rain quits.
```

The time in `date` decides where the post sits in the day. Write it the way your clock showed it, without a timezone. Everything else is optional:

| Field | What it does |
| --- | --- |
| `title` | Falls back to the first `# Heading` in the file, then to the filename. |
| `date` | `YYYY-MM-DD HH:MM`. Also accepts `7:24 pm`. If it's missing, the date in the filename is used. |
| `hour` | Places the post at a different time of day than `date` says. Use `19.4` or `"7:24 pm"` (quote it). |
| `slug` | Changes the URL. |
| `excerpt` | Replaces the first paragraph on the home page. |
| `draft: true` | Shows up in `npm run dev`, stays out of the published site. |

Posts written between midnight and 4 am stay at the end of the night before, instead of jumping to the top of the next morning.

### From your phone

https://paperhurts.com/write/ is a composer you save to the home screen. It posts straight to this repo with a fine-grained GitHub token (this repo only, Contents read and write) that stays on the phone. Drafts stay on the phone as well. Each post, photos included, is a single commit authored with the account's no-reply address. Photos land in `public/images/`: shrunk to JPEG, except that anything with transparency stays PNG, and small PNGs and GIFs go up untouched. **Preview** renders the post with the site's own markdown rules (`src/markdown.js`), shows photos that haven't been posted yet, and flags any `[[link]]` that doesn't match a post. **Edit a post** opens any published post in the composer. Saving changes only the title or time line it has to, leaves the rest of the front matter alone, keeps the post's address, and asks first if the file changed on GitHub since it was opened.

### Linking between posts

`[[How to draw rain with a for-loop]]` or `[[rain-with-a-for-loop]]` links by title or slug. `[[rain-with-a-for-loop|the rain post]]` sets the link text. Every post shows the posts that link to it under "Linked from". A link to a post that doesn't exist yet builds fine, shows as dotted text, and gets a warning in the terminal.

### Images and files

Put them in `public/` and link from the site root: `![Porch at dusk](/images/porch.jpg)` for `public/images/porch.jpg`. Everything in `public/` is copied into the site as-is.

### Demos

A little project that's a single HTML page can run inside a post. Put the page in `public/demos/` and embed it with image syntax on a line by itself:

```md
![Plasma, 320×240, 256 colors](/demos/plasma.html)
```

It renders as a live frame across the full width of the pane, sized to fit the page, with the alt text as its caption and a link to open it on its own. The demo page doesn't need any changes. It just has to live on the same site, which is what lets the frame measure it. Everything in `public/demos/` publishes even when the post that embeds it is still a draft.

## Configure

`site.config.json`:

- `title`, `tagline`, `description`: the name and the lines under it.
- `url`: the site's address (used by the feed and link previews).
- `basePath`: leave empty for your own domain. Use `"/blog"` if the site lives at a subpath.
- `homeLimit`: how many of the newest posts appear on the home page. The rest are in the archive. `0` shows all of them.
- `interludes`: the parts of the day set in large type between posts. Change, add, or remove them.
- `dawn`, `night`: where the home page's day begins and ends.
- `closing`: the goodnight at the bottom.

## Publish

Every push to `main` builds the site and publishes it to GitHub Pages at https://paperhurts.com (`.github/workflows/deploy.yml`). The repo variable `PAGES_LIVE` turns publishing on; set it to anything but `true` to keep building without publishing.

## Domains

The blog took over paperhurts.com on 2026-09-25. The reader's landing page, which used to live there, moved to its own subdomain:

| Address | Serves | Source |
|---|---|---|
| paperhurts.com | this blog | `paperhurts/blog` (GitHub Pages; DNS on Cloudflare, DNS only) |
| reader.paperhurts.dev | reader landing page | `paperhurts/paperhurts-site` (GitHub Pages) |
| paperhurts.dev | studio homepage | `paperhurts/paperhurts.github.io` |

paperhurts.com's DNS lives in Cloudflare. Its four A records point at GitHub Pages and must stay **DNS only**; if they're proxied, GitHub can't renew the certificate.

## The sky in three dimensions

Where WebGL is available, the sky and the sea aren't painted: `src/world.js` works them out, the way Aloft and Ambiance's Storm at Sea do. For every pixel a ray leaves a point on the dune and is followed until it meets the sea or the weather. It is one fragment shader, with no models and no textures but a 256 × 256 table of random numbers.

- **The sea is a sum of nine wave trains**, each moving at the speed a wave of that length really moves at. It gets rougher with the wind, shows sand through the shallows, and carries the sun or the moon across it.
- **Clouds have depth.** They're lit from where the sun or moon stands, bright where they're thin and dark where they're thick. Lightning is a light inside the cloud some distance off, and a near strike shows the stroke.
- **The colours are still the blog's.** `sky.js` hands over the palette it paints with (and sets the page's ink by), run backwards through the shader's tone curve, so text on the sky reads the same either way. It also decides where the sun and moon sit on the screen; the world turns those into directions.
- **The beach stays painted.** Sand, dune, palms, pelicans, the sailboat and the fireflies are drawn on the 2D canvas, over the world.
- **It is drawn small and enlarged.** How small depends on the device: the size is steered to keep the graphics chip working about a fifth of the time, 30 frames a second at most. Because the eye never moves, the sky is built up over several frames, which is what makes the clouds smooth. Stars, the sun and moon, lightning and rain are drawn at full size.
- **The painting is still there.** Until the shaders are built, and wherever WebGL is missing or the device can't keep up, the page shows the painted sky it always had. A device that couldn't keep up isn't asked again for three days.

Add `?gl=off` to any address to see the painting, or `?gl=on` to try the world on a device that gave up on it.

## What's where

- `build.mjs`: the generator and dev server. Reads posts, renders markdown, writes pages, archive, feed, and 404.
- `src/sky.js`: the sky. Maps scroll position to time of day, runs the weather, sets the page's colors from the light, and paints the day on a 2D canvas.
- `src/world.js`: the same day in three dimensions, where the graphics chip is up to it (see below).
- `src/style.css`: all styles.
- `src/markdown.js`: the markdown rules (wikilinks, demo embeds, headings shifted down a level), shared by the build and the composer's preview. The build publishes it to `/assets/` along with marked's browser build and `posts.json`.
- The weather picker is `stepWeather()` in `src/sky.js`. Swap its random choice for real conditions and the sky follows the actual weather.
