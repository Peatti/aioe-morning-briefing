---
name: morning-briefing-setup
description: Sets up the morning briefing by asking the user where they are, for the weather, and which calendars to show, and keeping both as notes in the briefing branch.
---

# Set up the morning briefing

The morning briefing shows today's events, the weather and the habits still to do. It keeps two settings as notes in the `briefing` branch of the user's brain; `DATA.md` in the app's folder says how each looks. Read it first.

1. **Location.** Ask the user which town or place the weather should be for. Work out its latitude and longitude in decimal degrees (west and south negative), say what you worked out, and check it with them. Then write `briefing/location` with `brain_write`: `create` when there is no such note, else `replace`, keeping anything in the note that isn't `name`, `latitude` or `longitude` as it is. The briefing uses the browser's location instead when the AIOE gives it, so this is the place used when it can't.
2. **Calendars.** If you have the `calendar__list_calendars` tool, call it and show the user their calendars by name; otherwise ask them for the calendar ids they want (for Google Calendar, a calendar's id is in its settings, and `primary` is their main one). Ask which to show today's events from. Write their choice to `briefing/calendars` under `## Show`, one `- <id> <name>` line each, as `DATA.md` shows. If they want only their main calendar, they can leave the list empty, or have no note at all.
3. Don't touch the `habits` branch: the briefing only reads it. If the user has no habits yet, tell them the habit tracker is where to add them.
4. Tell the user what you wrote, and that each write's outcome is what the brain reported: a staged or declined write is not a setting yet. Then tell them to open the morning briefing. They can change the location and calendars in the briefing's own Settings too.
