# Krillion

A free daily word game where the rarest right answer wins. Seven prompts a day,
25 seconds each. Every answer lands in a rarity tier worth 10 to 100 points, and
every point sinks you 10 metres. A perfect dive is 700 points, or 7,000 m.

This is a standalone, dependency-free web version inspired by the Krillion
daily dive, with its own wording and prompt bank. It keeps the original's
pixel-CRT deep-sea look: VT323 pixel type, scanlines, a pixel krill, a sky that
sinks into the abyss, and the cyan/pink palette.

Play it on GitHub Pages:
https://dajinbuuuu-alt.github.io/Krillion/

## Features

- **Daily dive** — the same seven prompts for everyone, seeded by the UTC date.
  One attempt per day, saved in the browser.
- **Archive** — play any of the last 14 daily dives once.
- **Unlimited** — free play with random prompts; does not affect your streak.
- **Rarity tiers** — Plankton (10), Too clever (15), Schooler (30), Rare (60),
  Deep cut (85), One in a krillion (100).
- Typo hints ("did you mean …?"), a depth gauge with ocean zones, and a result
  card you can copy.
- Streak, best dive and per-day results are kept in `localStorage`. No accounts
  and no backend.

## Run it

It is plain HTML, CSS and JavaScript. Open `index.html`, or serve the folder:

```sh
python3 -m http.server 3000
```

Then open http://localhost:3000.

## Deploy

Pushing to `main` runs `.github/workflows/pages.yml` and publishes the site to
GitHub Pages. The workflow uses `actions/configure-pages` with
`enablement: true`, so the first run turns Pages on.

## Files

- `index.html` — screens: home, dive, result, archive, and the depth gauge.
- `styles.css` — pixel-CRT deep-sea theme, layout and animations.
- `data.js` — the six tiers and the prompt bank with tiered answers.
- `app.js` — game logic: daily seeding, answer matching, timer, storage.
- `.github/workflows/pages.yml` — GitHub Pages deploy workflow.
