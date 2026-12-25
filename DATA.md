# The morning briefing's data

The morning briefing keeps its settings, and the morning line it shows at the top, in one brain branch, `briefing`, and reads the habit tracker's notes in `habits`, which it never writes. Today's events come from the `calendar` connector and the weather from Open-Meteo; neither is kept anywhere.

## `briefing`

Three notes, all optional. The briefing makes each settings note the first time you change the setting in it, and when there is none it uses its defaults. The morning line is written by a scheduled task, never by the briefing.

### `briefing/location`

Where to show the weather for, when the AIOE doesn't give the briefing your location (the browser's, when the app is granted it and you allow it, comes first).

```markdown
---
title: "Location"
name: "Manchester"
latitude: 53.48
longitude: -2.24
---
# Location

Where the morning briefing shows the weather for, when the AIOE doesn't give it your location.
```

| Part | Meaning | The briefing writes it |
|------|---------|------------------------|
| `latitude`, `longitude` in the front matter | The place, in decimal degrees: latitude from -90 to 90, longitude from -180 to 180 (west and south negative). Both must be there and be numbers, else the note gives no location. | Yes, when you set the location. |
| `name` in the front matter | What to call the place on screen, as a JSON-style double-quoted string when the briefing writes it (plain or single-quoted values read too). Empty or missing: the briefing shows the numbers. | Yes, when you set the location. |
| Anything else | Not the briefing's: other front-matter fields, the heading and any text. | Never changed: kept as it is when the briefing rewrites the note. It writes the `title`, heading and sentence above only when it makes the note. |

### `briefing/calendars`

Which calendars to show today's events from.

```markdown
---
title: "Calendars"
---
# Calendars

The calendars the morning briefing shows today's events from.

## Show

- primary Personal
- family Family
```

| Part | Meaning | The briefing writes it |
|------|---------|------------------------|
| The `## Show` section | One list item per calendar, `- <id> <name>`: the calendar's id as the `calendar` connector's `list_calendars` gives it (no spaces), then, optionally, its name, for a person reading the note. The section runs to the next `# ` or `## ` heading, or the end of the note. An id listed twice counts once. | Yes: picking or hiding a calendar rewrites the list where it was, in the order picked. |
| No `## Show` section, or no items in it | Show the calendar connector's own default calendar (for Google Calendar, your main one). | When you hide the last calendar picked, the list is left empty. |
| Anything else | Not the briefing's: other sections, text in `## Show` that isn't a list item, and front-matter fields. | Never changed. |

### `briefing/today`

The morning line: one line about the day, which the briefing shows at the top, under the date. A scheduled task writes it early each morning ([`examples/library/`](examples/library/) holds one, the **Morning** persona and its task, for you to add to your library). The briefing only reads it.

```markdown
---
title: "Today"
date: 2026-12-25
---
Dentist at 10, then a free afternoon: a good day for the long walk.
```

| Part | Meaning |
|------|---------|
| `date` in the front matter | The day the line is for, `YYYY-MM-DD`, in the user's own time zone (plain or quoted). The briefing shows the line only on that day. |
| The line | The body's first line that isn't empty and isn't a `#` heading: one line, of under 20 words, in plain words (it is shown as text, not Markdown). |
| Anything else | Ignored: other front-matter fields, headings, and lines after the first. |

No note, a note dated another day, or one it can't read (no front matter, no `date`, a `date` that isn't a real day, or no line) shows nothing: no line and no error.

## `habits` (read only)

The habit tracker's notes, one per habit, read as the habit tracker's own [`DATA.md`](https://github.com/Peatti/aioe-habit-tracker/blob/main/DATA.md) says. The briefing uses only:

- the habit's name: `title` in the front matter, else the first `# ` heading, else the last part of the path;
- `removed: true` (in any case) in the front matter: the habit isn't shown;
- the `## Done` section's list items, `- YYYY-MM-DD`, each a day the habit was done, in the user's own time zone. A habit is still to do today when today's date isn't listed there.

Everything else in a habit note is ignored, and notes it can't read are left out, saying how many. The briefing never writes in `habits`: ticking a habit off is the habit tracker's job.

## What isn't kept

- **Today's events** come from the `calendar` connector's `list_events`, asked for today (`startTime` the day's midnight and `endTime` the next, as local times with no `Z`, and `calendarId` an id from `briefing/calendars`, once for each), each time the briefing opens or is refreshed. The calendars to pick from come from its `list_calendars`.
- **The weather** comes from `https://api.open-meteo.com/v1/forecast`, asked for the location's latitude and longitude, through the AIOE's engine, which logs each request. It is asked again each half hour while the briefing is open.
