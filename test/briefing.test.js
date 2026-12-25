// Tests for briefing.js: reading and writing the briefing's notes, reading habits, events and the weather leniently.
// Run with `npm test` (Node 22 or later, nothing to install).

const { test } = require("node:test");
const assert = require("node:assert/strict");
const B = require("../briefing.js");

test("today is the date in the time zone given", () => {
  const late = new Date("2026-12-17T23:30:00Z");
  assert.equal(B.today("Europe/London", late), "2026-12-17");
  assert.equal(B.today("Asia/Tokyo", late), "2026-12-18");
  assert.equal(B.today("Not/AZone", late).length, 10);
});

test("the morning line: shown only from a note dated today", () => {
  const day = "2026-12-25";
  const note = (date, body = "Dentist at 10, then a free afternoon: a good day for the long walk.\n") =>
    `---\ntitle: "Today"\ndate: ${date}\n---\n${body}`;
  assert.equal(B.LINE_PATH, "briefing/today");

  // Today's note: its line, the first in the body that isn't a heading, its spaces tidied.
  assert.equal(B.lineFrom(note(day), day), "Dentist at 10, then a free afternoon: a good day for the long walk.");
  assert.equal(B.lineFrom(note(`"${day}"`, "# Today\n\n  A   quiet   day.  \nMore.\n"), day), "A quiet day.");
  assert.equal(B.lineFrom(note(day).replace(/\n/g, "\r\n"), day), "Dentist at 10, then a free afternoon: a good day for the long walk.");

  // Yesterday's note shows nothing, and so does one dated tomorrow.
  assert.equal(B.lineFrom(note("2026-12-24"), day), null);
  assert.equal(B.lineFrom(note("2026-12-26"), day), null);

  // No note.
  assert.equal(B.lineFrom(null, day), null);
  assert.equal(B.lineFrom("", day), null);

  // A broken one: no front matter, no date, a date that isn't one, no line, or not text at all.
  for (const broken of [
    "Dentist at 10.\n",
    `date: ${day}\nDentist at 10.\n`,
    "---\ntitle: Today\n---\nDentist at 10.\n",
    "---\ndate: 2026-13-45\n---\nDentist at 10.\n",
    "---\ndate: 25 December\n---\nDentist at 10.\n",
    `---\ndate: ${day}\n---\n`,
    `---\ndate: ${day}\n---\n# Today\n\n`,
    `---\ndate: ${day}\nDentist at 10.\n`,
    42,
    { date: day },
  ]) {
    assert.equal(B.lineFrom(broken, day), null, JSON.stringify(broken));
  }
  // Nor is a line shown for a day that isn't one.
  assert.equal(B.lineFrom(note("nonsense"), "nonsense"), null);
});

test("the location note: read leniently, numbers checked, written keeping the rest", () => {
  const note = '---\ntitle: "Location"\nname: "Manchester"\nlatitude: 53.48\nlongitude: -2.24\nmine: yes\n---\n# Location\n\nMy words.\n';
  assert.deepEqual(B.locationFrom(note), { name: "Manchester", latitude: 53.48, longitude: -2.24 });
  assert.deepEqual(B.locationFrom("---\nlatitude: '10'\nlongitude: 20\n---\n"), { name: null, latitude: 10, longitude: 20 });
  for (const bad of ["", "no front matter", "---\nlatitude: 91\nlongitude: 0\n---\n", "---\nlatitude: x\nlongitude: 0\n---\n", "---\nlatitude: 1\n---\n", null]) {
    assert.equal(B.locationFrom(bad), null, String(bad));
  }
  const changed = B.withLocation(note, { name: 'Leeds "city"', latitude: 53.8, longitude: -1.55 });
  assert.deepEqual(B.locationFrom(changed), { name: 'Leeds "city"', latitude: 53.8, longitude: -1.55 });
  assert.match(changed, /mine: yes/);
  assert.match(changed, /My words\./);
  const made = B.withLocation(null, { name: "", latitude: 1, longitude: 2 });
  assert.deepEqual(B.locationFrom(made), { name: null, latitude: 1, longitude: 2 });
  assert.match(made, /^# Location$/m);
});

test("coordinates are checked in words", () => {
  assert.equal(B.coordinatesProblem(1, 2), null);
  assert.match(B.coordinatesProblem(null, 2), /latitude and a longitude/);
  assert.match(B.coordinatesProblem(-91, 2), /-90/);
  assert.match(B.coordinatesProblem(0, 181), /-180/);
});

test("the calendars note: the Show list read, and rewritten in place keeping everything else", () => {
  const note = "---\ntitle: Calendars\n---\n# Calendars\n\n## Show\n\nThe ones I use.\n\n- primary Personal\n- family Family\n- primary again\n\n## Mine\n\n- keep me\n";
  assert.deepEqual(B.calendarsFrom(note), [
    { id: "primary", name: "Personal" },
    { id: "family", name: "Family" },
  ]);
  assert.deepEqual(B.calendarsFrom("# Calendars\n\nNo list.\n"), []);
  assert.deepEqual(B.calendarsFrom(undefined), []);
  const changed = B.withCalendars(note, [{ id: "work", name: "Work" }]);
  assert.deepEqual(B.calendarsFrom(changed), [{ id: "work", name: "Work" }]);
  assert.match(changed, /The ones I use\./);
  assert.match(changed, /## Mine\n\n- keep me\n/);
  assert.match(changed, /^title: Calendars$/m);
  assert.deepEqual(B.calendarsFrom(B.withCalendars(changed, [])), []);
  const added = B.withCalendars("---\ntitle: C\n---\n# C\n\nWords.\n", [{ id: "a", name: null }]);
  assert.deepEqual(B.calendarsFrom(added), [{ id: "a", name: null }]);
  assert.match(added, /Words\.\n\n## Show\n\n- a\n$/);
  assert.deepEqual(B.calendarsFrom(B.withCalendars(null, [{ id: "primary", name: "Personal" }])), [{ id: "primary", name: "Personal" }]);
});

test("habits, as the habit tracker's DATA.md lays them out: those not ticked today and not removed", () => {
  const day = "2026-12-17";
  const habits = [
    B.habitFrom("habits/read", '---\ntitle: "Read 20 pages"\n---\n# Read\n\n## Done\n\n- 2026-12-16\n', day),
    B.habitFrom("habits/walk", "# Walk\n\n## Done\n\n- 2026-12-17 round the park\n", day),
    B.habitFrom("habits/stretch", "---\nremoved: TRUE\n---\n# Stretch\n", day),
    B.habitFrom("habits/no-phone", "Just words, no heading.\n\n## Notes\n\n- 2026-12-17\n", day),
    B.habitFrom("habits/broken", 42, day),
  ];
  assert.deepEqual(
    habits.map((h) => [h.title, h.removed, h.doneToday]),
    [
      ["Read 20 pages", false, false],
      ["Walk", false, true],
      ["Stretch", true, false],
      ["no-phone", false, false],
      ["broken", false, false],
    ],
  );
  assert.deepEqual(
    B.habitsToDo(habits).map((h) => h.title),
    ["broken", "no-phone", "Read 20 pages"],
  );
});

test("events: from structuredContent or text, Google's shapes too (an empty day has no list), unplaceable ones left out, merged once each", () => {
  const fake = { structuredContent: { events: [{ id: "evt-1", title: "Kiln firing", start: "2026-12-18T09:00:00Z", end: "2026-12-18T11:00:00Z" }] } };
  assert.deepEqual(B.eventsFrom(fake), [
    { key: "evt-1|2026-12-18T09:00:00Z", title: "Kiln firing", start: "2026-12-18T09:00:00Z", end: "2026-12-18T11:00:00Z", allDay: false, location: null },
  ]);
  const google = {
    content: [
      { type: "text", text: "Here are your events" },
      {
        type: "text",
        text: JSON.stringify({
          items: [
            { id: "g1", summary: "Standup", start: { dateTime: "2026-12-18T09:30:00+01:00" }, end: { dateTime: "2026-12-18T09:45:00+01:00" }, location: "Room 2" },
            { id: "g2", summary: "Holiday", start: { date: "2026-12-18" }, end: { date: "2026-12-19" } },
            { id: "g3", summary: "No time" },
            "nonsense",
          ],
        }),
      },
    ],
  };
  const events = B.eventsFrom(google);
  assert.deepEqual(
    events.map((e) => [e.title, e.allDay, e.location]),
    [
      ["Standup", false, "Room 2"],
      ["Holiday", true, null],
    ],
  );
  assert.equal(B.eventsFrom({ content: [{ type: "text", text: "Not JSON" }] }), null);
  assert.equal(B.eventsFrom({ structuredContent: { what: 1 } }), null);
  const googleEmpty = { structuredContent: { accessRole: "owner", summary: "me@example.com", timeZone: "Europe/London", updated: "2026-12-19T04:47:13Z" } };
  assert.deepEqual(B.eventsFrom(googleEmpty), []);
  assert.deepEqual(B.eventsFrom({ structuredContent: { events: [{ start: "2026-12-18T10:00:00Z" }] } })[0].title, "(no title)");
  const merged = B.mergeEvents([events, B.eventsFrom(fake), events]);
  assert.deepEqual(
    merged.map((e) => e.title),
    ["Holiday", "Standup", "Kiln firing"],
  );
});

test("list_events is asked for the whole day in Google's argument names, no Z, the end the next midnight", () => {
  assert.deepEqual(B.eventsAsk("2026-12-20"), { startTime: "2026-12-20T00:00:00", endTime: "2026-12-21T00:00:00" });
  assert.deepEqual(B.eventsAsk("2026-12-31", "me@example.com"), {
    startTime: "2026-12-31T00:00:00",
    endTime: "2027-01-01T00:00:00",
    calendarId: "me@example.com",
  });
  assert.equal(B.eventsAsk("2028-02-28").endTime, "2028-02-29T00:00:00");
});

test("calendars from list_calendars", () => {
  assert.deepEqual(
    B.calendarListFrom({
      structuredContent: { calendars: [{ id: "primary", title: "Personal", primary: true }, { id: "family", summary: "Family" }, { id: "has space" }, { title: "No id" }, { id: "family" }] },
    }),
    [
      { id: "primary", name: "Personal", primary: true },
      { id: "family", name: "Family", primary: false },
    ],
  );
  assert.equal(B.calendarListFrom({ content: [] }), null);
});

test("the weather: Open-Meteo's answer read, the hours ahead every third one, words for codes", () => {
  const url = new URL(B.weatherUrl({ latitude: 53.48, longitude: -2.24 }));
  assert.equal(url.origin, "https://api.open-meteo.com");
  assert.equal(url.searchParams.get("latitude"), "53.48");
  assert.equal(url.searchParams.get("timezone"), "auto");

  const hours = Array.from({ length: 48 }, (_, i) => `2026-12-17T${String(i % 24).padStart(2, "0")}:00`).map((t, i) => (i < 24 ? t : t.replace("12-17", "12-18")));
  const answer = {
    utc_offset_seconds: 0,
    current_units: { temperature_2m: "°C", wind_speed_10m: "km/h" },
    current: { temperature_2m: 6.4, apparent_temperature: 3.1, weather_code: 2, wind_speed_10m: 14.2 },
    hourly: { time: hours, temperature_2m: hours.map((_, i) => i), weather_code: hours.map(() => 61), precipitation_probability: hours.map(() => 40) },
    daily: { weather_code: [61], temperature_2m_max: [9.2], temperature_2m_min: [2.1], precipitation_probability_max: [70] },
  };
  const weather = B.weatherFrom(answer, new Date("2026-12-17T08:20:00Z"));
  assert.deepEqual(weather.now, { temperature: 6.4, feelsLike: 3.1, code: 2, words: "Partly cloudy", wind: 14.2 });
  assert.deepEqual(weather.day, { high: 9.2, low: 2.1, rain: 70, code: 61, words: "Rain" });
  assert.deepEqual(
    weather.hours.map((h) => h.time),
    ["2026-12-17T08:00", "2026-12-17T11:00", "2026-12-17T14:00", "2026-12-17T17:00", "2026-12-17T20:00"],
  );
  assert.equal(B.weatherFrom({ current: {} }), null);
  assert.equal(B.weatherFrom("nope"), null);
  assert.deepEqual(B.weatherFrom({ daily: { temperature_2m_max: [5] } }).day, { high: 5, low: null, rain: null, code: null, words: null });
  assert.equal(B.weatherWords(999), null);
});

test("a failed calendar call is said in words, naming the service that needs the user (A10)", () => {
  const said = (code) => B.connectorProblem({ code, message: "from the host" }, "today's events");
  assert.match(said("needs_sign_in").problem, /^Sign in to Google Calendar to see today's events/);
  assert.equal(said("needs_sign_in").detail, "from the host");
  assert.match(said("needs_attention").problem, /^Google Calendar is waiting on you in your connector gateway/);
  assert.match(said("not_granted").problem, /Apps page/);
  assert.match(said("unavailable").problem, /no connector gateway/);
  assert.match(said("not_found").problem, /no calendar/);
  assert.match(said("odd").problem, /\(odd\)/);
  assert.match(B.connectorProblem(undefined, "x").problem, /\(error\)/);
});
