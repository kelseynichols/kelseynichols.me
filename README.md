hi 👋 i'm kelsey, this is my site.

→ [kelseynichols.me](https://kelseynichols.me)

## How it works

A hand-built static site: `index.html`, `style.css` and `script.js`, no
framework. It's hosted on GitHub Pages.

| Part | Where it lives | Details |
|------|----------------|---------|
| Photos, series and writing | A Google Drive folder (the **content folder**) | [docs/content-folder.md](docs/content-folder.md) |
| Web-sized photos | `media/photos/`, built from the content folder | [docs/photo-pipeline.md](docs/photo-pipeline.md) |
| What's on the roll, in order | `content.js`, generated (don't edit) | [docs/content-model.md](docs/content-model.md) |
| About and Contact text | `index.html` | |
| Contact form | A small function on Vercel that sends mail through Resend | [contact-api/README.md](contact-api/README.md) |
| Link preview, favicon | `og-image.jpg`, `favicon.svg`, `apple-touch-icon.png` | Bump the `?v=` in `index.html` after changing one |

### The roll

The Work page is a roll of film: **36 numbered frames in color order**, reds
first and neutrals last. A loose photo or a whole series is one frame. The
**More** card after frame 36 (a contact sheet of every photo) is marked "S"
and isn't counted. Photos that aren't on the roll can still show on More via
the content folder's `contact-sheet/` folder. See
[The roll](docs/content-folder.md#the-roll-36-frames-in-color-order).

The header icons filter the roll by kind. An icon only shows when the roll has
that kind. Today that's photos and writing (the "hi" card). A web icon appears
once a web project is added.

### Adding, editing or removing photos

1. Change the content folder: add, edit in place, rename to reorder, or move
   into `contact-sheet/` or `_removed/`.
2. `npm run content` (once per machine: `npm install`).
3. Preview: `node scripts/generate-routes.mjs && python3 -m http.server 8123`,
   then open `http://<this Mac's IP>:8123` on a phone.
4. Commit and push.

### Deploying

Pushing to `main` deploys. `.github/workflows/pages.yml` builds the clean
routes (`/about/`, `/contact/`, `/more/`, `/series/<name>/`) with
`scripts/generate-routes.mjs`, which also adds a version to the CSS, JS and
content files so browsers pick up changes. The live site updates in about a minute.

### Good to know

- **Secrets.** The Resend API key lives only in Vercel's environment
  variables, never in this repo.
- **Local files that stay out of git:** `photos.config.json` (where the
  content folder is), `NOTES.md` and `ROADMAP.md`.
- **First load.** The page stays hidden until the script starts, and waits up
  to 1.5s for the opening photo, so nothing jumps in.
