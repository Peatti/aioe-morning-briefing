// The morning briefing: today's events from the calendar connector, the weather now and for the day from Open-Meteo,
// and the habits from the habit tracker's notes not yet ticked today. Its settings (the location and the calendars to
// show) are notes in the `briefing` branch; DATA.md says how. It speaks the host protocol of the apps spec 0.2:
// ui/initialize first, ui/notifications/initialized once answered, then aioe/brain.* and aioe/connectors.call, and
// fetch to the one domain app.yaml declares, which the host sends through the engine. Each part copes on its own with
// failing: the rest still shows.

const VERSION = "0.1.0";
const SETTINGS_BRANCH = "briefing";
const HABITS_BRANCH = "habits";
const {
  LOCATION_PATH,
  CALENDARS_PATH,
  today,
  coordinatesProblem,
  locationFrom,
  withLocation,
  calendarsFrom,
  withCalendars,
  habitFrom,
  habitsToDo,
  resultText,
  eventsFrom,
  mergeEvents,
  calendarListFrom,
  weatherUrl,
  weatherFrom,
} = Briefing;

// ---- The host protocol: JSON-RPC 2.0 over postMessage with the parent frame.

let nextId = 1;
const pending = new Map();

function request(method, params) {
  const id = nextId++;
  window.parent.postMessage({ jsonrpc: "2.0", id, method, params }, "*");
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

function notify(method, params) {
  window.parent.postMessage({ jsonrpc: "2.0", method, params }, "*");
}

/** A failed call: its JSON-RPC error, with the brain's or the connector's code from `data` when there is one. */
class CallError extends Error {
  constructor(error) {
    super(error?.message ?? "unknown error");
    this.code = error?.data?.code ?? String(error?.code ?? "error");
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== window.parent) return;
  const message = event.data;
  if (!message || message.jsonrpc !== "2.0") return;
  if (message.method === undefined && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new CallError(message.error));
    else resolve(message.result);
    return;
  }
  if ((message.method === "ui/resource-teardown" || message.method === "ping") && message.id !== undefined) {
    window.parent.postMessage({ jsonrpc: "2.0", id: message.id, result: {} }, "*");
    return;
  }
  if (message.method === "ui/notifications/host-context-changed") applyContext(message.params ?? {});
});

// ---- State.

const state = {
  context: { timeZone: undefined, locale: undefined },
  /** What the host lets the briefing use: `{ branches, reads, geolocation }`. */
  allowed: { branches: [], reads: [], geolocation: false },
  /** The day shown, so a new day loads again. */
  shownToday: null,
  /** The location note's content and what it gives, or null when there is none. */
  locationNote: null,
  location: null,
  /** Where the browser says the user is, when the host lets the briefing ask, or null. */
  position: null,
  /** The calendars note's content and the calendars it lists. */
  calendarsNote: null,
  chosen: [],
  /** Why the settings couldn't be read, if they couldn't. */
  settingsProblem: null,
  /** Each card: `{ loading, problem?, detail?, ... }`. */
  events: { loading: true },
  weather: { loading: true },
  habits: { loading: true },
  /** The calendars `list_calendars` gave, or null with why. */
  calendarList: { loading: true },
};
const $ = (id) => document.getElementById(id);

function applyContext(context) {
  if (typeof context.timeZone === "string") state.context.timeZone = context.timeZone;
  if (typeof context.locale === "string") state.context.locale = context.locale;
  const variables = context.styles?.variables;
  if (variables && typeof variables === "object") {
    for (const [name, value] of Object.entries(variables)) {
      if (name.startsWith("--") && typeof value === "string") document.documentElement.style.setProperty(name, value);
    }
  }
  if (context.theme === "dark" || context.theme === "light") document.documentElement.style.colorScheme = context.theme;
  render();
}

// ---- Words.

function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function format(options, value) {
  const zone = { timeZone: state.context.timeZone || undefined };
  try {
    return new Intl.DateTimeFormat(state.context.locale || undefined, { ...options, ...zone }).format(value);
  } catch {
    return new Intl.DateTimeFormat("en", options).format(value);
  }
}

function greeting() {
  const hour = Number(format({ hour: "numeric", hourCycle: "h23" }, new Date()));
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

const time = (iso) => format({ hour: "numeric", minute: "2-digit" }, new Date(iso));
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const degrees = (value) => `${Math.round(value)}°`;

/** What to say for a connector call that failed, in words (A10). */
function connectorProblem(error, what) {
  switch (error.code) {
    case "needs_sign_in":
      return { problem: `Sign in to Google Calendar to see ${what}: your connector gateway is waiting for you to sign in.`, detail: error.message };
    case "needs_attention":
      return { problem: `Your calendar is waiting on you in your connector gateway, so ${what} can't be shown.`, detail: error.message };
    case "not_granted":
      return { problem: `The briefing isn't allowed to read your calendar, so ${what} can't be shown. You can grant it on the Apps page.` };
    case "unavailable":
      return { problem: `Can't reach your calendar just now, so ${what} can't be shown. There may be no connector gateway, or it isn't answering.`, detail: error.message };
    case "not_found":
      return { problem: `Your connector gateway has no calendar the briefing knows, so ${what} can't be shown.`, detail: error.message };
    default:
      return { problem: `Couldn't get ${what} from your calendar (${error.code}).`, detail: error.message };
  }
}

/** What to say for a brain call that failed. */
function brainProblem(error, what) {
  if (error.code === "unavailable") return `Can't reach your brain just now, so ${what} can't be read.`;
  if (error.code === "outside_scope") return `The briefing isn't allowed to read ${what}.`;
  return `Couldn't read ${what} (${error.code}): ${error.message}`;
}

/** What to tell the user about a write, or `null` when it was kept. Never says it was kept when it wasn't (A9). */
function describeOutcome(outcome, unchanged) {
  if (outcome.outcome === "created" || outcome.outcome === "updated") return null;
  const reason = outcome.reason ? `: ${outcome.reason}` : "";
  if (outcome.outcome === "staged") return `Your brain is holding this change for review${reason}. It isn't kept yet, so ${unchanged}.`;
  if (outcome.outcome === "declined") return `Your brain declined this change${reason}. Nothing changed, so ${unchanged}.`;
  return `Your brain answered "${outcome.outcome}", which the briefing doesn't know, so it can't say whether anything changed.`;
}

// ---- The screen.

function note(id, text, kind = "info") {
  const node = $(id);
  node.textContent = text ?? "";
  node.className = `note ${kind}`;
  node.hidden = !text;
}

function problemNote(id, card) {
  const node = $(id);
  node.className = "note warn";
  node.hidden = false;
  node.replaceChildren(card.problem, ...(card.detail ? [element("span", { className: "detail", textContent: card.detail })] : []));
}

function render() {
  state.shownToday = state.shownToday ?? today(state.context.timeZone);
  $("headline").textContent = `${greeting()}.`;
  $("date").textContent = format({ weekday: "long", day: "numeric", month: "long" }, new Date());
  renderEvents();
  renderWeather();
  renderHabits();
  renderSettings();
  renderSummary();
}

function renderSummary() {
  const parts = [];
  if (state.events.list) parts.push(state.events.list.length ? plural(state.events.list.length, "event", "events") : "nothing on the calendar");
  if (state.weather.now?.now) parts.push(`${degrees(state.weather.now.now.temperature)}${state.weather.now.now.words ? ` and ${state.weather.now.now.words.toLowerCase()}` : ""}`);
  if (state.habits.list) parts.push(state.habits.list.length ? plural(state.habits.list.length, "habit", "habits") + " to do" : "no habits left to do");
  $("summary").textContent = parts.length ? `Today: ${parts.join(", ")}.` : "";
}

function renderEvents() {
  const card = state.events;
  const list = $("events");
  list.replaceChildren();
  if (card.loading) return note("events-note", "Asking your calendar…");
  if (card.problem) return problemNote("events-note", card);
  note("events-note", card.list.length ? card.partial ?? "" : card.partial ?? "Nothing on your calendar today.", card.partial ? "warn" : "info");
  const now = Date.now();
  for (const event of card.list) {
    const ended = !event.allDay && event.end && Date.parse(event.end) < now;
    const on = !event.allDay && !ended && Date.parse(event.start) <= now;
    const when = event.allDay ? "All day" : `${time(event.start)}${event.end ? `–${time(event.end)}` : ""}`;
    const item = element(
      "li",
      { className: `event${ended ? " past" : ""}${on ? " on" : ""}` },
      element("span", { className: "when num", textContent: when }),
      element("span", { className: "what" }, element("b", { textContent: event.title }), ...(event.location ? [element("span", { className: "muted", textContent: event.location })] : [])),
    );
    list.append(item);
  }
}

function renderWeather() {
  const card = state.weather;
  const box = $("weather");
  box.replaceChildren();
  const place = whereWeather();
  $("place").textContent = place ? `· ${place.label}` : "";
  if (card.loading) return note("weather-note", place ? "Asking Open-Meteo…" : "Finding where you are…");
  if (card.problem) return problemNote("weather-note", card);
  note("weather-note", "");
  const { now, day, hours, units } = card.now;
  if (now) {
    box.append(
      element(
        "div",
        { className: "now" },
        element("b", { className: "temp num", textContent: degrees(now.temperature) }),
        element(
          "span",
          {},
          element("span", { textContent: now.words ?? "Now" }),
          element("span", {
            className: "muted",
            textContent: [now.feelsLike !== null ? `feels like ${degrees(now.feelsLike)}` : null, now.wind !== null ? `wind ${Math.round(now.wind)} ${units.wind}` : null].filter(Boolean).join(", "),
          }),
        ),
      ),
    );
  }
  if (day) {
    const parts = [day.words, `high ${degrees(day.high)}`, day.low !== null ? `low ${degrees(day.low)}` : null, day.rain !== null ? `${Math.round(day.rain)}% chance of rain` : null];
    box.append(element("p", { className: "day", textContent: `For the day: ${parts.filter(Boolean).join(", ")}.` }));
  }
  if (hours.length) {
    box.append(
      element(
        "ol",
        { className: "hours", ariaLabel: "The hours ahead" },
        ...hours.map((hour) =>
          element(
            "li",
            {},
            element("span", { className: "muted num", textContent: hour.time.slice(11, 16) }),
            element("b", { className: "num", textContent: degrees(hour.temperature) }),
            element("span", { className: "muted", textContent: hour.rain !== null ? `${Math.round(hour.rain)}%` : "" }),
          ),
        ),
      ),
    );
  }
}

function renderHabits() {
  const card = state.habits;
  const list = $("habits");
  list.replaceChildren();
  if (card.loading) return note("habits-note", "Reading your habits…");
  if (card.problem) return problemNote("habits-note", card);
  if (card.count === 0) return note("habits-note", "No habits yet. Add some in the habit tracker, and the ones still to do show here.");
  note("habits-note", card.list.length ? card.partial ?? "" : "Every habit ticked off today.", card.partial ? "warn" : "info");
  for (const habit of card.list) list.append(element("li", { textContent: habit.title }));
}

function renderSettings() {
  const canKeep = state.allowed.branches.includes(SETTINGS_BRANCH);
  const about = state.position
    ? "Using where your browser says you are. The place set here is used when it can't."
    : state.allowed.geolocation
      ? "Your browser didn't give your location, so the briefing uses the place set here."
      : "The AIOE doesn't give the briefing your location, so it uses the place set here.";
  $("location-about").textContent = canKeep ? about : "The briefing wasn't granted its briefing branch, so it can't keep a location. You can grant it on the Apps page.";
  $("save-location").disabled = !canKeep || state.locationNote === undefined;

  const pick = $("calendars");
  pick.replaceChildren();
  const chosenIds = state.chosen.map((c) => c.id);
  const list = state.calendarList;
  $("calendars-about").textContent = !canKeep
    ? "The briefing wasn't granted its briefing branch, so it can't keep which calendars to show."
    : chosenIds.length
      ? `Showing events from ${state.chosen.map((c) => calendarName(c.id) ?? c.name ?? c.id).join(", ")}.`
      : "Showing events from your main calendar. Pick calendars to show instead.";
  if (list.loading) return;
  if (!list.calendars) {
    note("calendars-message", list.problem ? `Your calendar's list of calendars isn't available, so they can't be picked here. ${list.problem}` : "", "warn");
    return;
  }
  for (const calendar of list.calendars) {
    const shown = chosenIds.includes(calendar.id);
    const toggle = element("button", {
      type: "button",
      className: `btn ${shown ? "" : "ghost"}`,
      textContent: shown ? "Hide" : "Show",
      ariaLabel: `${shown ? "Hide" : "Show"} ${calendar.name}`,
      disabled: !canKeep || state.calendarsNote === undefined,
    });
    toggle.setAttribute("aria-pressed", String(shown));
    toggle.addEventListener("click", () => toggleCalendar(calendar));
    pick.append(element("li", {}, element("span", { textContent: `${calendar.name}${calendar.primary ? " (main)" : ""}` }), toggle));
  }
}

function calendarName(id) {
  return state.calendarList.calendars?.find((c) => c.id === id)?.name ?? null;
}

/** Where the weather is for: the browser's position, else the location note's, else null. */
function whereWeather() {
  if (state.position) return { ...state.position, label: "where you are" };
  if (state.location) return { ...state.location, label: state.location.name ?? `${state.location.latitude}, ${state.location.longitude}` };
  return null;
}

// ---- The frame's size: the host sizes the frame to the page, so the page itself never scrolls. The height is
// rounded up, and sent again whenever the page changes size.

let sentSize = "";
function sendSize() {
  const box = document.body.getBoundingClientRect();
  const size = { width: Math.ceil(box.width), height: Math.ceil(box.height) };
  if (`${size.width}x${size.height}` === sentSize) return;
  sentSize = `${size.width}x${size.height}`;
  notify("ui/notifications/size-changed", size);
}
new ResizeObserver(sendSize).observe(document.body);

// ---- Loading.

/** Reads a note, giving its content, or null when there is none. Throws any other failure. */
async function readNote(path) {
  try {
    const { note: read } = await request("aioe/brain.read", { path });
    return typeof read?.content === "string" ? read.content : "";
  } catch (error) {
    if (error.code === "not_found") return null;
    throw error;
  }
}

/** The settings: the location and the calendars to show. `undefined` content means it couldn't be read. */
async function loadSettings() {
  if (!state.allowed.branches.includes(SETTINGS_BRANCH)) {
    state.locationNote = state.calendarsNote = null;
    state.location = null;
    state.chosen = [];
    return;
  }
  const [location, calendars] = await Promise.allSettled([readNote(LOCATION_PATH), readNote(CALENDARS_PATH)]);
  state.settingsProblem = null;
  if (location.status === "fulfilled") {
    state.locationNote = location.value;
    state.location = location.value === null ? null : locationFrom(location.value);
  } else {
    state.locationNote = undefined;
    state.settingsProblem = brainProblem(location.reason, "your location setting");
  }
  if (calendars.status === "fulfilled") {
    state.calendarsNote = calendars.value;
    state.chosen = calendars.value === null ? [] : calendarsFrom(calendars.value);
  } else {
    state.calendarsNote = undefined;
    state.chosen = [];
  }
  fillLocationFields();
}

function fillLocationFields() {
  $("place-name").value = state.location?.name ?? "";
  $("latitude").value = state.location ? String(state.location.latitude) : "";
  $("longitude").value = state.location ? String(state.location.longitude) : "";
}

async function callCalendar(tool, args) {
  return (await request("aioe/connectors.call", { connector: "calendar", tool, arguments: args }))?.result;
}

/** Today's events, from each chosen calendar, or the connector's own default when none is chosen. */
async function loadEvents() {
  const day = state.shownToday;
  const asks = state.chosen.length ? state.chosen.map((c) => ({ from: day, to: day, calendar: c.id })) : [{ from: day, to: day }];
  const answers = await Promise.allSettled(asks.map((args) => callCalendar("list_events", args)));
  const lists = [];
  const failures = [];
  for (const [i, answer] of answers.entries()) {
    const name = asks[i].calendar ? (calendarName(asks[i].calendar) ?? asks[i].calendar) : "your calendar";
    if (answer.status === "rejected") failures.push({ name, ...connectorProblem(answer.reason, "today's events") });
    else if (answer.value?.isError) failures.push({ name, problem: `Your calendar couldn't list today's events.`, detail: resultText(answer.value) });
    else {
      const events = eventsFrom(answer.value);
      if (events) lists.push(events);
      else failures.push({ name, problem: "Your calendar answered in a way the briefing can't read, so today's events can't be shown." });
    }
  }
  if (lists.length === 0) {
    const first = failures[0] ?? { problem: "Your calendar gave nothing." };
    state.events = { problem: first.problem, detail: first.detail };
    return;
  }
  state.events = {
    list: mergeEvents(lists),
    partial: failures.length ? `Not shown: ${failures.map((f) => f.name).join(", ")}. ${failures[0].problem}` : undefined,
  };
}

/** The calendars there are to pick from. */
async function loadCalendarList() {
  try {
    const result = await callCalendar("list_calendars", {});
    if (result?.isError) state.calendarList = { calendars: null, problem: resultText(result) };
    else {
      const calendars = calendarListFrom(result);
      state.calendarList = calendars ? { calendars } : { calendars: null, problem: "Your calendar answered in a way the briefing can't read." };
    }
  } catch (error) {
    state.calendarList = { calendars: null, problem: connectorProblem(error, "your calendars").problem };
  }
}

/** Asks the browser where the user is, when the host lets the briefing ask. Gives null when it doesn't say. */
function askPosition() {
  if (!state.allowed.geolocation || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      navigator.geolocation.getCurrentPosition(
        (position) => resolve({ latitude: position.coords.latitude, longitude: position.coords.longitude }),
        () => resolve(null),
        { timeout: 10_000, maximumAge: 30 * 60_000 },
      );
    } catch {
      resolve(null);
    }
  });
}

async function loadWeather() {
  const place = whereWeather();
  if (!place) {
    state.weather = {
      problem: state.allowed.branches.includes(SETTINGS_BRANCH)
        ? "Set your location below to see the weather."
        : "The briefing doesn't know where you are, so it can't show the weather.",
    };
    return;
  }
  let response;
  try {
    response = await fetch(weatherUrl(place));
  } catch (error) {
    state.weather = { problem: "Can't reach the weather service (Open-Meteo) just now.", detail: error?.message };
    return;
  }
  if (!response.ok) {
    state.weather = { problem: `Can't get the weather from Open-Meteo just now (HTTP ${response.status}).` };
    return;
  }
  let json = null;
  try {
    json = await response.json();
  } catch {
    // Not JSON: said below.
  }
  const weather = weatherFrom(json);
  state.weather = weather ? { now: weather } : { problem: "Open-Meteo answered in a way the briefing can't read, so the weather can't be shown." };
}

async function loadHabits() {
  if (![...state.allowed.reads, ...state.allowed.branches].includes(HABITS_BRANCH)) {
    state.habits = { problem: "The briefing wasn't granted the habits branch, so it can't show your habits. You can grant it on the Apps page." };
    return;
  }
  let entries;
  try {
    ({ entries } = await request("aioe/brain.list", { path: HABITS_BRANCH }));
  } catch (error) {
    state.habits = error.code === "not_found" ? { list: [], count: 0 } : { problem: brainProblem(error, "your habits") };
    return;
  }
  const notes = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.kind === "note" && typeof entry.path === "string");
  let unread = 0;
  const habits = (
    await Promise.all(
      notes.map(async (entry) => {
        try {
          const content = await readNote(entry.path);
          return content === null ? null : habitFrom(entry.path, content, state.shownToday);
        } catch {
          unread++;
          return null;
        }
      }),
    )
  ).filter(Boolean);
  const shown = habits.filter((habit) => !habit.removed);
  state.habits = {
    list: habitsToDo(habits),
    count: shown.length + unread,
    partial: unread ? `Couldn't read ${plural(unread, "habit", "habits")}, so ${unread === 1 ? "it isn't" : "they aren't"} shown.` : undefined,
  };
}

let loading = null;
/** Loads everything again; each part draws as soon as it has its answer. */
function loadAll() {
  if (loading) return loading;
  state.shownToday = today(state.context.timeZone);
  for (const card of ["events", "weather", "habits"]) state[card] = { loading: true };
  render();
  const drawn = (task) => task().then(render, render);
  loading = (async () => {
    const position = askPosition();
    await loadSettings();
    render();
    await Promise.all([
      drawn(loadHabits),
      drawn(async () => {
        await loadCalendarList();
        await loadEvents();
      }),
      drawn(async () => {
        state.position = await position;
        await loadWeather();
      }),
    ]);
    $("status").textContent = state.settingsProblem ?? "";
  })().finally(() => {
    loading = null;
  });
  return loading;
}

// ---- Changing the settings. Writes run one at a time, each from the note as read after the one before.

let queue = Promise.resolve();
function enqueue(task) {
  const run = queue.then(task);
  queue = run.catch(() => {});
  return run;
}

/** Writes a settings note and gives what to tell the user, or `null` when it was kept. */
async function write(path, content, intent, unchanged) {
  try {
    const result = await request("aioe/brain.write", { path, content, intent });
    const outcomes = Array.isArray(result?.outcomes) ? result.outcomes : [];
    const outcome = outcomes.find((o) => o.path === path) ?? outcomes[0];
    return outcome ? describeOutcome(outcome, unchanged) : "Your brain gave no outcome for this change, so it may not be kept.";
  } catch (error) {
    return `Couldn't reach your brain (${error.code}): ${error.message}. Nothing changed.`;
  }
}

function setLocation() {
  return enqueue(async () => {
    const name = $("place-name").value.trim();
    const latitude = $("latitude").value.trim() === "" ? null : Number($("latitude").value.trim());
    const longitude = $("longitude").value.trim() === "" ? null : Number($("longitude").value.trim());
    const problem = coordinatesProblem(Number.isFinite(latitude) ? latitude : null, Number.isFinite(longitude) ? longitude : null);
    if (problem) return note("location-message", problem, "warn");
    if (state.locationNote === undefined) return note("location-message", "Your location setting couldn't be read, so it can't be changed now.", "warn");
    const before = state.location;
    const unchanged = before ? `the weather is still for ${before.name ?? `${before.latitude}, ${before.longitude}`}` : "there is no location set yet";
    note("location-message", "Setting your location…");
    const message = await write(LOCATION_PATH, withLocation(state.locationNote, { name, latitude, longitude }), state.locationNote === null ? "create" : "replace", unchanged);
    await loadSettings();
    note("location-message", message ?? `The weather is now for ${name || `${latitude}, ${longitude}`}.`, message ? "warn" : "info");
    if (!message) {
      state.weather = { loading: true };
      render();
      await loadWeather();
    }
    render();
  });
}

function toggleCalendar(calendar) {
  return enqueue(async () => {
    if (state.calendarsNote === undefined) return note("calendars-message", "Your calendars setting couldn't be read, so it can't be changed now.", "warn");
    const shown = state.chosen.some((c) => c.id === calendar.id);
    const chosen = shown ? state.chosen.filter((c) => c.id !== calendar.id) : [...state.chosen, { id: calendar.id, name: calendar.name }];
    const unchanged = `${calendar.name} is still ${shown ? "shown" : "not shown"}`;
    note("calendars-message", `${shown ? "Hiding" : "Showing"} ${calendar.name}…`);
    const message = await write(CALENDARS_PATH, withCalendars(state.calendarsNote, chosen), state.calendarsNote === null ? "create" : "replace", unchanged);
    await loadSettings();
    note("calendars-message", message ?? `${calendar.name} is ${shown ? "hidden" : "shown"} now.`, message ? "warn" : "info");
    render();
    if (!message) {
      state.events = { loading: true };
      render();
      await loadEvents();
      render();
    }
  });
}

$("save-location").addEventListener("click", setLocation);
for (const id of ["place-name", "latitude", "longitude"]) {
  $(id).addEventListener("keydown", (event) => {
    if (event.key === "Enter") setLocation();
  });
}
$("refresh").addEventListener("click", () => loadAll());

// A new day loads again; the weather every half hour while it's open.
setInterval(() => {
  if (state.shownToday && today(state.context.timeZone) !== state.shownToday) loadAll();
}, 60_000);
setInterval(() => {
  if (!loading) loadWeather().then(render, render);
}, 30 * 60_000);

// ---- Start: the handshake, then everything at once.

async function start() {
  let result;
  try {
    result = await request("ui/initialize", {
      protocolVersion: "2026-01-26",
      appInfo: { name: "morning-briefing", version: VERSION },
      appCapabilities: {},
    });
  } catch (error) {
    $("status").textContent = `The host did not start the briefing: ${error.message}.`;
    return;
  }
  notify("ui/notifications/initialized", {});
  const apps = result?.hostCapabilities?.experimental?.["aioe/apps"] ?? {};
  state.allowed = {
    branches: Array.isArray(apps.branches) ? apps.branches : [],
    reads: Array.isArray(apps.reads) ? apps.reads : [],
    geolocation: Boolean(result?.hostCapabilities?.sandbox?.permissions?.geolocation),
  };
  applyContext(result?.hostContext ?? {});
  $("status").textContent = "";
  await loadAll();
}

start();
