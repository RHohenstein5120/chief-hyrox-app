# Chief's HYROX

Installable phone app for Randy's 15-week HYROX Men's Open plan, from Monday, December 21, 2026 through Race Day on Saturday, April 3, 2027.

Live site: https://rhohenstein5120.github.io/chief-hyrox-app/

## What's inside

- **Plan** — all 15 dated weeks, session checkmarks, workout logs, CrossFit pairing notes, and traffic-light recovery rules
- **Timer** — stopwatch with laps/splits, plus rest, EMOM, and custom work/rest intervals
- **Strategy** — 2026/27 Men's Open standards and station-by-station race tactics
- **Pacer** — 1 km pace and station effort estimator for every run, station, Roxzone, and projected finish
- **Gear** — persistent race-day checklist

Progress, logs, and checklists save in the browser on the phone. Use Settings to export or import a JSON backup.

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:5173/chief-hyrox-app/`.

## Production build

```bash
npm run build
npm run preview
```

The production build writes `dist/` with GitHub Pages paths under `/chief-hyrox-app/`. Pushes to `main` deploy that folder with the GitHub Pages workflow.

## Install on a phone

- iPhone Safari: Share → Add to Home Screen
- Android Chrome: Install App or Add to Home Screen
