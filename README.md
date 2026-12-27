# Morning briefing

An app for the [AIOE](https://github.com/Peatti/aioe): your day at a glance. Today's events from your calendar, the weather now and for the day, and the habits from the [habit tracker](https://github.com/Peatti/aioe-habit-tracker) you haven't ticked off yet. A plain view: no model runs in it, and it keeps nothing but two small settings notes. At the top it shows the morning line, one line about your day, when a scheduled task has written today's (see [Your morning line](#your-morning-line)).

It follows the AIOE's apps spec 0.2. [`DATA.md`](DATA.md) says what it keeps and what it reads.

## What it asks for

| | What | Why |
|-|------|-----|
| Brain branch, read and write | `briefing` | Its settings: where you are, for the weather, and which calendars to show. |
| Brain branch, read only | `habits` | The habit tracker's notes, to show the habits not yet ticked today. It never writes there. |
| Connector tools | `calendar/list_events`, `calendar/list_calendars` | Today's events, and the calendars to pick from. Both only read. |
| Web domain | `https://api.open-meteo.com` | The weather, from [Open-Meteo](https://open-meteo.com/) (free, no account). Each request goes through the AIOE's engine, which logs it. Only the location's latitude and longitude are sent. |
| Permission | location | To show the weather where you are. Until the AIOE can give apps your location, or if you say no, the place set in the briefing is used. |

Every part copes on its own: with no connector gateway, a calendar that needs signing in, the weather unreachable or no habits, the rest still shows, and the part that can't says why.

## Install

In the AIOE's shell, open **Apps**, give this repository's URL, `https://github.com/Peatti/aioe-morning-briefing`, check what it asks for and install. The AIOE clones it into `~/aioe/apps/morning-briefing/`; that clone is yours. After installing, the AIOE offers to set it up: an app session using the `morning-briefing-setup` skill asks where you are and which calendars to show. You can also set both in the briefing's own Settings.

## Your morning line

The AIOE can write a line about your day each morning, for the briefing to show at the top. [`examples/library/`](examples/library/) holds what it takes, for you to add to your AIOE library:

- `personas/morning.md`, the **Morning** persona: Sonnet; only the calendar's `list_events` and `list_calendars`; reads `briefing` and `habits` in your brain and writes only `briefing`; no other tools; tool approval `harness`.
- `schedules/morning-line.yaml`, its scheduled task: every day at 6:00, writing `briefing/today` ([`DATA.md`](DATA.md) says what it holds).

Copy both into the same folders of your library (`~/aioe/library/`), then confirm the task on the Schedule page: a task the AIOE didn't write itself never runs until you do. Set the briefing's location or calendars first, if you haven't: a run can't start until your brain holds the `briefing` branch, which the first settings note makes. Without them, the briefing simply shows no line.

## What's here

| File | What it is |
|------|------------|
| `app.yaml` | The manifest. |
| `index.html`, `app.js`, `style.css` | The app. `app.js` speaks the host protocol, asks the calendar, Open-Meteo and the brain, and draws the screen. It follows the AIOE's light or dark theme and colours. |
| `briefing.js` | Reading and writing the notes (and reading the morning line), and reading the calendar's and Open-Meteo's answers, leniently. No protocol or screen, so it can be tested on its own. |
| `fonts/` | Figtree, the AIOE's font, shipped with the app since it can load nothing from elsewhere ([SIL Open Font License](fonts/OFL.txt)). |
| `DATA.md` | What the notes in `briefing` mean, and what it reads in `habits`. |
| `morning-briefing-setup/` | The setup skill. |
| `examples/` | Sample notes, laid out by brain path, for the apps test kit; and in `examples/library/`, the Morning persona and its scheduled task, laid out as in an AIOE library. |
| `test/` | Tests for `briefing.js`, and the app checks, the page in the AIOE apps test kit's fake host and the example library (`page.test.js`): `npm test` (Node 22 or later, nothing to install). The page's tests need Node 24 and a local AIOE checkout, `AIOE_HOME` or else `../AIOE` beside this folder, with its packages and Chromium installed ([the test kit's README](https://github.com/Peatti/aioe/blob/main/spec/apps/test-kit/README.md#5-from-an-apps-own-repository)), and are skipped without one, or on an older Node, saying why. |

## Checking it against the spec

From a clone of the AIOE repository, after `npm install`:

```
npm run app-check -- <path to this folder>
```

It passes every check, K8 included: the app checks answer every connector call `unavailable` and every web request with HTTP 503, and it still shows the rest.

## Licence

MIT. See [`LICENSE`](LICENSE).
