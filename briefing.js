// The morning briefing's reading and writing, as DATA.md lays it out: its own notes in `briefing` (the location, the
// calendars to show and the morning line), the habit tracker's notes in `habits` (read only), today's events from the
// calendar connector and the weather from Open-Meteo. Every reader is lenient: it never throws, and what it can't read has a default.
// No host protocol and no screen here, so Node can test it (test/briefing.test.js). A classic script, not a module:
// the app's frame has an origin of its own, and module scripts would need CORS from the host.

(function (root) {
  const FRONT = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
  const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const DAY_LINE = /^\s*[-*]\s+(\d{4}-\d{2}-\d{2})(?=\s|$)/;
  const ITEM = /^\s*[-*]\s+(\S+)(?:\s+(.*?))?\s*$/;
  const SECTION_END = /^#{1,2}\s/;

  const LOCATION_PATH = "briefing/location";
  const CALENDARS_PATH = "briefing/calendars";
  const LINE_PATH = "briefing/today";
  const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";

  // ---- Notes in general.

  /** A front-matter value with its quotes taken off: JSON-style for double quotes, as the briefing writes them. */
  function unquote(value) {
    if (/^".*"$/.test(value)) {
      try {
        return JSON.parse(value);
      } catch {
        return value.slice(1, -1);
      }
    }
    return value.replace(/^'(.*)'$/, "$1");
  }

  /** A note's front matter as `key: value` lines (in order, raw lines kept) and its body. */
  function parseNote(content) {
    const text = typeof content === "string" ? content : "";
    const match = FRONT.exec(text);
    if (!match) return { lines: [], fields: {}, body: text, hasFront: false };
    const lines = match[1].split(/\r?\n/);
    const fields = {};
    for (const line of lines) {
      const pair = /^([\w-]+):\s*(.*)$/.exec(line);
      if (pair) fields[pair[1]] = unquote(pair[2].trim());
    }
    return { lines, fields, body: text.slice(match[0].length), hasFront: true };
  }

  /** The note with `changes` set in its front matter (each value written as given), every other line and the body kept. */
  function withFields(content, changes) {
    const note = parseNote(content);
    const eol = String(content).includes("\r\n") ? "\r\n" : "\n";
    const lines = [...note.lines];
    for (const [key, value] of Object.entries(changes)) {
      const at = lines.findIndex((line) => line.startsWith(`${key}:`));
      if (at >= 0) lines[at] = `${key}: ${value}`;
      else lines.push(`${key}: ${value}`);
    }
    return `---${eol}${lines.join(eol)}${eol}---${eol}${note.body}`;
  }

  /** The section headed `## <name>` (any case): the heading's index and the end (exclusive), or null. */
  function section(lines, name) {
    const heading = new RegExp(`^##\\s+${name}\\s*#*\\s*$`, "i");
    const start = lines.findIndex((line) => heading.test(line));
    if (start < 0) return null;
    let end = start + 1;
    while (end < lines.length && !SECTION_END.test(lines[end])) end++;
    return { start, end };
  }

  // ---- Days.

  /** Whether `text` is a real calendar date written `YYYY-MM-DD`. */
  function isDate(text) {
    const match = DATE.exec(text);
    if (!match) return false;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return date.toISOString().slice(0, 10) === text;
  }

  /** Today's date, `YYYY-MM-DD`, in the time zone given (the user's, from the host), else the browser's. */
  function today(timeZone, now = new Date()) {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || undefined, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    } catch {
      return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    }
  }

  // ---- `briefing/location`.

  /** A number from a front-matter value, or null. */
  function number(value) {
    if (typeof value !== "string" || value.trim() === "") return null;
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }

  /** Why a latitude and longitude can't be used, or null when they can. */
  function coordinatesProblem(latitude, longitude) {
    if (latitude === null || longitude === null) return "Give a latitude and a longitude, as numbers, such as 53.48 and -2.24.";
    if (latitude < -90 || latitude > 90) return "A latitude runs from -90 (the South Pole) to 90 (the North Pole).";
    if (longitude < -180 || longitude > 180) return "A longitude runs from -180 to 180.";
    return null;
  }

  /**
   * The location a `briefing/location` note gives: `{ name, latitude, longitude }`, or null when it gives none it can
   * use. `name` is the place's name, else null.
   */
  function locationFrom(content) {
    const { fields } = parseNote(content);
    const latitude = number(fields.latitude);
    const longitude = number(fields.longitude);
    if (coordinatesProblem(latitude, longitude)) return null;
    const name = typeof fields.name === "string" && fields.name.trim() ? fields.name.trim() : null;
    return { name, latitude, longitude };
  }

  /** The location note, new or with its location changed, everything else in it kept. */
  function withLocation(content, { name, latitude, longitude }) {
    const changes = { name: JSON.stringify(name || ""), latitude: String(latitude), longitude: String(longitude) };
    if (typeof content === "string" && content.length > 0) return withFields(content, changes);
    return [
      "---",
      'title: "Location"',
      `name: ${changes.name}`,
      `latitude: ${changes.latitude}`,
      `longitude: ${changes.longitude}`,
      "---",
      "# Location",
      "",
      "Where the morning briefing shows the weather for, when the AIOE doesn't give it your location.",
      "",
    ].join("\n");
  }

  // ---- `briefing/calendars`.

  /** The calendars a `briefing/calendars` note lists under `## Show`: `[{ id, name }]`, in order, each id once. */
  function calendarsFrom(content) {
    const { body } = parseNote(content);
    const lines = body.split(/\r?\n/);
    const shown = section(lines, "show");
    const calendars = [];
    if (!shown) return calendars;
    for (let i = shown.start + 1; i < shown.end; i++) {
      const item = ITEM.exec(lines[i]);
      if (!item || calendars.some((c) => c.id === item[1])) continue;
      calendars.push({ id: item[1], name: item[2] || null });
    }
    return calendars;
  }

  /** The calendars note with its `## Show` list set to `calendars` (`[{ id, name }]`), everything else in it kept. */
  function withCalendars(content, calendars) {
    const items = calendars.map((c) => `- ${c.id}${c.name ? ` ${c.name}` : ""}`);
    const text = typeof content === "string" ? content : "";
    if (text.length === 0) {
      return ['---', 'title: "Calendars"', "---", "# Calendars", "", "The calendars the morning briefing shows today's events from.", "", "## Show", "", ...items, ""].join("\n");
    }
    const note = parseNote(text);
    const eol = note.body.includes("\r\n") ? "\r\n" : "\n";
    const lines = note.body.split(/\r?\n/);
    const shown = section(lines, "show");
    let body;
    if (!shown) {
      const trimmed = note.body.replace(/\s*$/, "");
      body = `${trimmed}${trimmed ? eol + eol : ""}## Show${eol}${eol}${items.map((item) => item + eol).join("")}`;
    } else {
      // Lines in the section that aren't list items (a sentence, say) stay; the list goes where it began.
      const inside = lines.slice(shown.start + 1, shown.end);
      const firstItem = inside.findIndex((line) => ITEM.test(line));
      let replaced;
      if (firstItem >= 0) replaced = [...inside.slice(0, firstItem), ...items, ...inside.slice(firstItem).filter((line) => !ITEM.test(line))];
      else {
        const kept = [...inside];
        while (kept.length && kept[kept.length - 1] === "") kept.pop();
        replaced = [...kept, "", ...items, ""];
      }
      lines.splice(shown.start + 1, inside.length, ...replaced);
      body = lines.join(eol);
    }
    return note.hasFront ? `${text.slice(0, text.length - note.body.length)}${body}` : body;
  }

  // ---- `briefing/today`, the morning line a scheduled task writes.

  /**
   * The morning line a `briefing/today` note gives for `day` (YYYY-MM-DD): the first line of its body that isn't empty
   * or a heading, its spaces tidied. Null when the note isn't dated `day` in its front matter, has no line, or can't be
   * read: an old line, or a broken note, shows nothing.
   */
  function lineFrom(content, day) {
    if (typeof content !== "string" || !isDate(day)) return null;
    const { fields, body, hasFront } = parseNote(content);
    if (!hasFront || fields.date !== day) return null;
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trim();
      if (line && !line.startsWith("#")) return line.replace(/\s+/g, " ");
    }
    return null;
  }

  // ---- `habits`, as the habit tracker's DATA.md lays them out.

  /** A habit from a note in `habits`: `{ path, title, removed, doneToday }`. Never throws. */
  function habitFrom(path, content, day) {
    const { fields, body } = parseNote(content);
    const heading = /^# (.+)$/m.exec(body)?.[1]?.trim();
    const title = (typeof fields.title === "string" && fields.title.trim()) || heading || String(path).split("/").at(-1);
    const lines = body.split("\n");
    const done = section(lines, "done");
    let doneToday = false;
    if (done) {
      for (let i = done.start + 1; i < done.end; i++) {
        const listed = DAY_LINE.exec(lines[i])?.[1];
        if (listed && isDate(listed) && listed === day) doneToday = true;
      }
    }
    return { path, title, removed: /^true$/i.test(String(fields.removed ?? "")), doneToday };
  }

  /** The habits still to do, by title: those not removed and not ticked on the day `habitFrom` was given. */
  function habitsToDo(habits) {
    return habits.filter((h) => !h.removed && !h.doneToday).sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));
  }

  // ---- The calendar connector's answers.

  /** The JSON a connector's `CallToolResult` holds: its `structuredContent`, else its first text that parses. */
  function resultJson(result) {
    if (result && typeof result.structuredContent === "object" && result.structuredContent !== null) return result.structuredContent;
    for (const part of Array.isArray(result?.content) ? result.content : []) {
      if (part?.type !== "text" || typeof part.text !== "string") continue;
      try {
        return JSON.parse(part.text);
      } catch {
        // Not JSON: try the next.
      }
    }
    return null;
  }

  /** The text a connector's own failure (`isError`) gives, for the user. */
  function resultText(result) {
    const texts = (Array.isArray(result?.content) ? result.content : []).filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => p.text);
    return texts.join(" ").trim();
  }

  const text = (value) => (typeof value === "string" && value.trim() ? value.trim() : null);

  /** A time from an event's `start` or `end`: a string, or `{ dateTime }` or `{ date }` as Google Calendar gives them. */
  function when(value) {
    if (typeof value === "string") return isDate(value) ? { date: value } : Number.isNaN(Date.parse(value)) ? null : { at: value };
    if (value && typeof value === "object") {
      if (typeof value.dateTime === "string" && !Number.isNaN(Date.parse(value.dateTime))) return { at: value.dateTime };
      if (typeof value.date === "string" && isDate(value.date)) return { date: value.date };
    }
    return null;
  }

  /**
   * Events from a `list_events` result: `[{ key, title, start, end, allDay, location }]`, where `start` and `end` are
   * ISO strings (a day for an all-day event). Events it can't place in time are left out. Null when the answer holds no
   * list of events at all, except Google's calendar answer for an empty range, which leaves the list out (it has the
   * calendar's `timeZone` and `accessRole` instead): that is no events.
   */
  function eventsFrom(result) {
    const json = resultJson(result);
    const list = Array.isArray(json) ? json : Array.isArray(json?.events) ? json.events : Array.isArray(json?.items) ? json.items : null;
    if (!list) return typeof json?.timeZone === "string" && typeof json?.accessRole === "string" ? [] : null;
    const events = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const start = when(raw.start);
      if (!start) continue;
      const end = when(raw.end);
      events.push({
        key: `${text(raw.id) ?? ""}|${start.at ?? start.date}`,
        title: text(raw.title) ?? text(raw.summary) ?? text(raw.name) ?? "(no title)",
        start: start.at ?? start.date,
        end: end ? (end.at ?? end.date) : null,
        allDay: !start.at,
        location: text(raw.location),
      });
    }
    return events;
  }

  /**
   * The arguments for `list_events` asking for the whole of `day` (YYYY-MM-DD), on calendar `calendarId` or the
   * connector's default calendar. Google's tool takes `startTime` and `endTime` as local ISO timestamps with no UTC
   * offset and no trailing `Z`, read in the calendar's own time zone; the end is the next midnight.
   */
  function eventsAsk(day, calendarId) {
    const [y, m, d] = day.split("-").map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    const ask = { startTime: `${day}T00:00:00`, endTime: `${next}T00:00:00` };
    if (calendarId) ask.calendarId = calendarId;
    return ask;
  }

  /** Events from several calendars as one list: each once, all-day ones first, then by start. */
  function mergeEvents(lists) {
    const seen = new Set();
    const events = [];
    for (const event of lists.flat()) {
      if (seen.has(event.key)) continue;
      seen.add(event.key);
      events.push(event);
    }
    return events.sort((a, b) => Number(b.allDay) - Number(a.allDay) || Date.parse(a.start) - Date.parse(b.start) || a.title.localeCompare(b.title));
  }

  /** Calendars from a `list_calendars` result: `[{ id, name, primary }]`, or null when it holds no list of them. */
  function calendarListFrom(result) {
    const json = resultJson(result);
    const list = Array.isArray(json) ? json : Array.isArray(json?.calendars) ? json.calendars : Array.isArray(json?.items) ? json.items : null;
    if (!list) return null;
    const calendars = [];
    for (const raw of list) {
      const id = text(raw?.id);
      if (!id || /\s/.test(id) || calendars.some((c) => c.id === id)) continue;
      calendars.push({ id, name: text(raw.title) ?? text(raw.summary) ?? text(raw.name) ?? id, primary: raw.primary === true });
    }
    return calendars;
  }

  /**
   * What to say for a connector call that failed (A10): `{ problem, detail? }`, `problem` in words saying which service
   * needs the user, `detail` the host's message. `what` is what can't be shown, such as "today's events".
   */
  function connectorProblem(error, what) {
    const detail = typeof error?.message === "string" && error.message ? error.message : undefined;
    switch (error?.code) {
      case "needs_sign_in":
        return { problem: `Sign in to Google Calendar to see ${what}: your connector gateway is waiting for you to sign in.`, detail };
      case "needs_attention":
        return { problem: `Google Calendar is waiting on you in your connector gateway, so ${what} can't be shown.`, detail };
      case "not_granted":
        return { problem: `The briefing isn't allowed to read your calendar, so ${what} can't be shown. You can grant it on the Apps page.` };
      case "unavailable":
        return { problem: `Can't reach your calendar just now, so ${what} can't be shown. There may be no connector gateway, or it isn't answering.`, detail };
      case "not_found":
        return { problem: `Your connector gateway has no calendar the briefing knows, so ${what} can't be shown.`, detail };
      default:
        return { problem: `Couldn't get ${what} from your calendar (${error?.code ?? "error"}).`, detail };
    }
  }

  // ---- The weather, from Open-Meteo.

  /** The Open-Meteo request for a place: the weather now, the day's high, low and rain, and the hours ahead. */
  function weatherUrl({ latitude, longitude }) {
    const query = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
      hourly: "temperature_2m,weather_code,precipitation_probability",
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
      timezone: "auto",
      forecast_days: "2",
    });
    return `${WEATHER_URL}?${query}`;
  }

  /** WMO weather codes, as Open-Meteo gives them, in words. */
  const WEATHER_WORDS = [
    [[0], "Clear"],
    [[1], "Mostly clear"],
    [[2], "Partly cloudy"],
    [[3], "Overcast"],
    [[45, 48], "Fog"],
    [[51, 53, 55], "Drizzle"],
    [[56, 57], "Freezing drizzle"],
    [[61, 63], "Rain"],
    [[65], "Heavy rain"],
    [[66, 67], "Freezing rain"],
    [[71, 73], "Snow"],
    [[75], "Heavy snow"],
    [[77], "Snow grains"],
    [[80, 81], "Showers"],
    [[82], "Heavy showers"],
    [[85, 86], "Snow showers"],
    [[95], "Thunderstorm"],
    [[96, 99], "Thunderstorm with hail"],
  ];

  function weatherWords(code) {
    return WEATHER_WORDS.find(([codes]) => codes.includes(code))?.[1] ?? null;
  }

  const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const at = (list, i) => (Array.isArray(list) ? num(list[i]) : null);

  /**
   * The weather from an Open-Meteo answer: `{ now: { temperature, feelsLike, code, words, wind }, day: { high, low,
   * rain, code, words }, hours: [{ time, temperature, code, words, rain }], units }`, the hours being five, three
   * hours apart, from the current one. Null when it holds neither the weather now nor the day's.
   */
  function weatherFrom(json, now = new Date()) {
    if (!json || typeof json !== "object") return null;
    const current = json.current && typeof json.current === "object" ? json.current : null;
    const daily = json.daily && typeof json.daily === "object" ? json.daily : null;
    const nowTemp = num(current?.temperature_2m);
    const high = at(daily?.temperature_2m_max, 0);
    if (nowTemp === null && high === null) return null;
    const nowCode = num(current?.weather_code);
    const dayCode = at(daily?.weather_code, 0);
    const hours = [];
    const hourly = json.hourly && typeof json.hourly === "object" ? json.hourly : null;
    // Open-Meteo gives local times without an offset, in the place's own zone; `utc_offset_seconds` places them.
    const offset = num(json.utc_offset_seconds) ?? 0;
    const times = Array.isArray(hourly?.time) ? hourly.time : [];
    for (let i = 0; i < times.length && hours.length < 5; i++) {
      const local = Date.parse(`${times[i]}Z`);
      if (Number.isNaN(local) || local - offset * 1000 < now.getTime() - 3600_000) continue;
      if (hours.length > 0 && (local - Date.parse(`${hours[hours.length - 1].time}Z`)) / 3600_000 < 3) continue;
      const temperature = at(hourly.temperature_2m, i);
      if (temperature === null) continue;
      const code = at(hourly.weather_code, i);
      hours.push({ time: times[i], temperature, code, words: weatherWords(code), rain: at(hourly.precipitation_probability, i) });
    }
    return {
      now: nowTemp === null ? null : { temperature: nowTemp, feelsLike: num(current?.apparent_temperature), code: nowCode, words: weatherWords(nowCode), wind: num(current?.wind_speed_10m) },
      day: high === null ? null : { high, low: at(daily?.temperature_2m_min, 0), rain: at(daily?.precipitation_probability_max, 0), code: dayCode, words: weatherWords(dayCode) },
      hours,
      units: {
        temperature: text(json.current_units?.temperature_2m) ?? text(json.daily_units?.temperature_2m_max) ?? "°C",
        wind: text(json.current_units?.wind_speed_10m) ?? "km/h",
      },
    };
  }

  const exported = {
    LOCATION_PATH,
    CALENDARS_PATH,
    LINE_PATH,
    WEATHER_URL,
    parseNote,
    withFields,
    today,
    isDate,
    coordinatesProblem,
    locationFrom,
    withLocation,
    calendarsFrom,
    withCalendars,
    lineFrom,
    habitFrom,
    habitsToDo,
    resultJson,
    resultText,
    eventsFrom,
    eventsAsk,
    mergeEvents,
    calendarListFrom,
    connectorProblem,
    weatherUrl,
    weatherWords,
    weatherFrom,
  };
  if (typeof module === "object" && module.exports) module.exports = exported;
  else root.Briefing = exported;
})(typeof globalThis === "object" ? globalThis : this);
