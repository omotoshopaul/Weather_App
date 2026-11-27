const API_BASE = "https://api.openweathermap.org";
const PLACEHOLDER_API_KEY = "YOUR_API_KEY_HERE";

const STORAGE_KEYS = {
  UNIT: "weather_app_unit_v1",
  LOCATION: "weather_app_location_v1",
};

const DEFAULT_FALLBACK_LOCATION = {
  name: "Lagos",
  country: "NG",
  lat: 6.5244,
  lon: 3.3792,
};

const DEBOUNCE_DELAY_MS = 350;
const GEOLOCATION_TIMEOUT_MS = 10000;

const DAYS_LONG = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const DAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const COMPASS_DIRECTIONS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
];

const ERROR_MESSAGES = {
  missing_key: "Add your OpenWeatherMap API key in config.js to get started.",
  not_found: "We couldn't find that city. Check the spelling and try again.",
  offline: "You appear to be offline. Check your connection and try again.",
  unauthorized:
    "The API key was rejected. New OpenWeatherMap keys can take a couple of hours to activate.",
  rate_limit: "Too many requests. Please wait a minute and try again.",
  server: "The weather service is having problems. Please try again shortly.",
};

const state = {
  unit: "C",
  location: null,
  weatherData: null,
  isFallbackLagos: false,
  isLoading: false,
  weatherRequestId: 0,
  searchRequestId: 0,
  searchAbortController: null,
  debounceTimer: null,
  suggestionCache: new Map(),
  suggestions: [],
  activeSuggestionIndex: -1,
  lastFailedAction: null,
};

const dom = {
  searchSection: document.getElementById("search-section"),
  searchInput: document.getElementById("city-search-input"),
  clearBtn: document.getElementById("search-clear-btn"),
  locateBtn: document.getElementById("locate-btn"),
  suggestionsList: document.getElementById("search-suggestions"),
  statusBanner: document.getElementById("status-banner"),
  weatherMain: document.getElementById("weather-main"),
  weatherHeader: document.getElementById("weather-header"),
  locationNotice: document.getElementById("location-notice"),
  weatherCurrent: document.getElementById("weather-current"),
  weatherHourly: document.getElementById("weather-hourly"),
  weatherDetails: document.getElementById("weather-details"),
  weatherDaily: document.getElementById("weather-daily"),
};

function getApiKey() {
  const key =
    window.APP_CONFIG && typeof window.APP_CONFIG.OPENWEATHER_API_KEY === "string"
      ? window.APP_CONFIG.OPENWEATHER_API_KEY.trim()
      : "";
  if (!key || key === PLACEHOLDER_API_KEY) {
    return "";
  }
  return key;
}

/* APPERROR AND FETCHJSON */

class AppError extends Error {
  constructor(type, customMessage) {
    super(customMessage || ERROR_MESSAGES[type] || ERROR_MESSAGES.server);
    this.name = "AppError";
    this.type = type;
  }
}

async function fetchJson(url, options = {}) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new AppError("offline");
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw err;
    }
    if (err instanceof TypeError || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      throw new AppError("offline");
    }
    throw new AppError("server");
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new AppError("unauthorized");
    }
    if (response.status === 404) {
      throw new AppError("not_found");
    }
    if (response.status === 429) {
      throw new AppError("rate_limit");
    }
    throw new AppError("server");
  }

  try {
    return await response.json();
  } catch {
    throw new AppError("server");
  }
}

/* API FUNCTIONS */

async function searchCities(query, signal) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new AppError("missing_key");
  }
  const url = `${API_BASE}/geo/1.0/direct?q=${encodeURIComponent(
    query
  )}&limit=5&appid=${encodeURIComponent(apiKey)}`;
  const results = await fetchJson(url, { signal });
  return Array.isArray(results) ? results : [];
}

async function reverseGeocode(lat, lon) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new AppError("missing_key");
  }
  const url = `${API_BASE}/geo/1.0/reverse?lat=${encodeURIComponent(
    lat
  )}&lon=${encodeURIComponent(lon)}&limit=1&appid=${encodeURIComponent(apiKey)}`;
  try {
    const results = await fetchJson(url);
    if (Array.isArray(results) && results.length > 0) {
      return {
        name: results[0].name || "",
        country: results[0].country || "",
      };
    }
    return null;
  } catch (err) {
    if (err instanceof AppError && (err.type === "unauthorized" || err.type === "offline" || err.type === "rate_limit")) {
      throw err;
    }
    return null;
  }
}

async function getCurrentWeather(lat, lon) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new AppError("missing_key");
  }
  const url = `${API_BASE}/data/2.5/weather?lat=${encodeURIComponent(
    lat
  )}&lon=${encodeURIComponent(lon)}&units=metric&appid=${encodeURIComponent(apiKey)}`;
  return fetchJson(url);
}

async function getForecast(lat, lon) {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new AppError("missing_key");
  }
  const url = `${API_BASE}/data/2.5/forecast?lat=${encodeURIComponent(
    lat
  )}&lon=${encodeURIComponent(lon)}&units=metric&appid=${encodeURIComponent(apiKey)}`;
  return fetchJson(url);
}

/* STORAGE HELPERS */

function loadSavedUnit() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEYS.UNIT);
    return stored === "F" ? "F" : "C";
  } catch {
    return "C";
  }
}

function saveUnit(unit) {
  try {
    window.localStorage.setItem(STORAGE_KEYS.UNIT, unit === "F" ? "F" : "C");
  } catch {
  }
}

function loadSavedLocation() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.LOCATION);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed.lat === "number" &&
      typeof parsed.lon === "number" &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lon)
    ) {
      return {
        name: typeof parsed.name === "string" ? parsed.name : "",
        country: typeof parsed.country === "string" ? parsed.country : "",
        lat: parsed.lat,
        lon: parsed.lon,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function saveLocation(loc) {
  try {
    window.localStorage.setItem(
      STORAGE_KEYS.LOCATION,
      JSON.stringify({
        name: loc.name || "",
        country: loc.country || "",
        lat: loc.lat,
        lon: loc.lon,
      })
    );
  } catch {
  }
}

/* FORMATTERS */

const regionDisplayNames =
  typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["en"], { type: "region" })
    : null;

function escapeHTML(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pad2(num) {
  return String(num).padStart(2, "0");
}

function toCityDate(unixSeconds, timezoneOffset) {
  return new Date((unixSeconds + timezoneOffset) * 1000);
}

function formatTemp(celsius, unit) {
  if (typeof celsius !== "number" || !Number.isFinite(celsius)) {
    return "—";
  }
  const value = unit === "F" ? (celsius * 9) / 5 + 32 : celsius;
  const rounded = Math.round(value);
  const normalized = Object.is(rounded, -0) || rounded === 0 ? 0 : rounded;
  return `${normalized}°`;
}

function formatTime(unixSeconds, timezoneOffset, mode = "24h") {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds)) {
    return "—";
  }
  const date = toCityDate(unixSeconds, timezoneOffset || 0);
  const hours24 = date.getUTCHours();
  const minutes = date.getUTCMinutes();

  if (mode === "12h") {
    const suffix = hours24 >= 12 ? "p.m." : "a.m.";
    const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
    return `${pad2(hours12)}:${pad2(minutes)} ${suffix}`;
  }

  return `${pad2(hours24)}:${pad2(minutes)}`;
}

function formatDate(unixSeconds, timezoneOffset) {
  if (typeof unixSeconds !== "number" || !Number.isFinite(unixSeconds)) {
    return "";
  }
  const date = toCityDate(unixSeconds, timezoneOffset || 0);
  const weekday = DAYS_LONG[date.getUTCDay()];
  const day = date.getUTCDate();
  const month = MONTHS_LONG[date.getUTCMonth()];
  return `${weekday} ${day} ${month}`;
}

function formatCountry(code) {
  if (!code) return "";
  const upper = String(code).trim().toUpperCase();
  if (!regionDisplayNames) return upper;
  try {
    return regionDisplayNames.of(upper) || upper;
  } catch {
    return upper;
  }
}

function formatSentenceCase(text) {
  if (!text) return "";
  const trimmed = String(text).trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

function degreesToCompass(deg) {
  if (typeof deg !== "number" || !Number.isFinite(deg)) {
    return "";
  }
  const normalized = ((deg % 360) + 360) % 360;
  const index = Math.round(normalized / 22.5) % 16;
  return COMPASS_DIRECTIONS[index];
}

function formatWind(wind) {
  if (!wind || typeof wind.speed !== "number" || !Number.isFinite(wind.speed)) {
    return "—";
  }
  const kmh = Math.round(wind.speed * 3.6);
  const compass = degreesToCompass(wind.deg);
  return compass ? `${kmh} km/h ${compass}` : `${kmh} km/h`;
}

function formatPressure(hpa) {
  if (typeof hpa !== "number" || !Number.isFinite(hpa)) {
    return "—";
  }
  const formatted = Math.round(hpa)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${formatted} hPa`;
}

function formatVisibility(meters) {
  if (typeof meters !== "number" || !Number.isFinite(meters)) {
    return "—";
  }
  const km = meters / 1000;
  const rounded = km >= 10 ? Math.round(km) : Number(km.toFixed(1));
  return `${rounded} km`;
}

function formatSuggestionLabel(item) {
  const countryName = formatCountry(item.country);
  const parts = [];
  if (item.name) parts.push(item.name.trim());
  if (
    item.state &&
    item.state.trim() &&
    item.state.trim().toLowerCase() !== (item.name || "").trim().toLowerCase()
  ) {
    parts.push(item.state.trim());
  }
  if (countryName) parts.push(countryName);
  return parts.join(", ");
}

/* WEATHER ICONS (INLINE OUTLINE SVGS) */

function weatherIcon(iconCode, sizeClass = "w-5 h-5") {
  const code = typeof iconCode === "string" ? iconCode : "01d";
  const prefix = code.slice(0, 2);
  const isNight = code.endsWith("n");

  let body = "";

  switch (prefix) {
    case "01":
      if (isNight) {
        // Clear night (crescent moon)
        body =
          '<path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z"></path>';
      } else {
        // Clear day (sun)
        body =
          '<circle cx="12" cy="12" r="4"></circle>' +
          '<path d="M12 2.5v2"></path>' +
          '<path d="M12 19.5v2"></path>' +
          '<path d="M4.93 4.93l1.41 1.41"></path>' +
          '<path d="M17.66 17.66l1.41 1.41"></path>' +
          '<path d="M2.5 12h2"></path>' +
          '<path d="M19.5 12h2"></path>' +
          '<path d="M4.93 19.07l1.41-1.41"></path>' +
          '<path d="M17.66 6.34l1.41-1.41"></path>';
      }
      break;

    case "02":
      if (isNight) {
        // Few clouds night (moon + cloud)
        body =
          '<path d="M18.4 11.4a5.2 5.2 0 0 1-6.2-6.2 5.2 5.2 0 0 1 7.6 5.9"></path>' +
          '<path d="M7.5 19h8.5a3.5 3.5 0 0 0 .5-6.96A4.5 4.5 0 0 0 7.7 11 3.5 3.5 0 0 0 7.5 19Z"></path>';
      } else {
        // Few clouds day (sun + cloud)
        body =
          '<path d="M12 3v1.5"></path>' +
          '<path d="M17.2 5.2l-1.1 1.1"></path>' +
          '<path d="M19.5 10.5H21"></path>' +
          '<path d="M6.8 5.2l1.1 1.1"></path>' +
          '<path d="M9.2 9.4a3.4 3.4 0 0 1 6.2 1.6"></path>' +
          '<path d="M7 19h9a3.5 3.5 0 0 0 .5-6.96A4.5 4.5 0 0 0 7.7 11 3.5 3.5 0 0 0 7 19Z"></path>';
      }
      break;

    case "03":
      // Scattered clouds (single cloud)
      body =
        '<path d="M6.5 18h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.4 9.5 4 4 0 0 0 6.5 18Z"></path>';
      break;

    case "04":
      // Broken / overcast clouds (layered clouds)
      body =
        '<path d="M9.5 9.2A4.5 4.5 0 0 1 17.8 11a3 3 0 0 1 .7 5.9"></path>' +
        '<path d="M6 18.5h9.5a3.5 3.5 0 0 0 .5-6.96A4.8 4.8 0 0 0 6.6 10.7 3.7 3.7 0 0 0 6 18.5Z"></path>';
      break;

    case "09":
      // Shower rain / drizzle
      body =
        '<path d="M6.5 15h10a3.8 3.8 0 0 0 .55-7.55A5.2 5.2 0 0 0 6.8 6.8 3.8 3.8 0 0 0 6.5 15Z"></path>' +
        '<path d="M8.5 18l-1 2.5"></path>' +
        '<path d="M12.5 18l-1 2.5"></path>' +
        '<path d="M16.5 18l-1 2.5"></path>';
      break;

    case "10":
      // Rain (with day/night sky peek)
      if (isNight) {
        body =
          '<path d="M18.6 9.5a4 4 0 0 1-4.8-4.8 4 4 0 0 1 5.6 4.4"></path>' +
          '<path d="M6.5 15.5h9.5a3.5 3.5 0 0 0 .5-6.96 4.7 4.7 0 0 0-9.1-.4A3.6 3.6 0 0 0 6.5 15.5Z"></path>' +
          '<path d="M9 18.5v2.5"></path>' +
          '<path d="M13 18.5v2.5"></path>';
      } else {
        body =
          '<path d="M16.5 4.5v1.3"></path>' +
          '<path d="M20.5 8.5h-1.3"></path>' +
          '<path d="M19.3 5.7l-.9.9"></path>' +
          '<path d="M13.5 7.4a2.8 2.8 0 0 1 4.8 2"></path>' +
          '<path d="M6.5 15.5h9.5a3.5 3.5 0 0 0 .5-6.96 4.7 4.7 0 0 0-9.1-.4A3.6 3.6 0 0 0 6.5 15.5Z"></path>' +
          '<path d="M9 18.5v2.5"></path>' +
          '<path d="M13 18.5v2.5"></path>';
      }
      break;

    case "11":
      // Thunderstorm
      body =
        '<path d="M6.5 15h10a3.8 3.8 0 0 0 .55-7.55A5.2 5.2 0 0 0 6.8 6.8 3.8 3.8 0 0 0 6.5 15Z"></path>' +
        '<path d="M13 15l-2.5 4h3l-1.5 3"></path>';
      break;

    case "13":
      // Snow
      body =
        '<path d="M6.5 14.5h10a3.8 3.8 0 0 0 .55-7.55A5.2 5.2 0 0 0 6.8 6.3 3.8 3.8 0 0 0 6.5 14.5Z"></path>' +
        '<path d="M8.5 18h.01"></path>' +
        '<path d="M12 19.5h.01"></path>' +
        '<path d="M15.5 18h.01"></path>' +
        '<path d="M10.2 21h.01"></path>' +
        '<path d="M14 21h.01"></path>';
      break;

    case "50":
      // Mist / fog
      body =
        '<path d="M4 8h13"></path>' +
        '<path d="M7 12h13"></path>' +
        '<path d="M4 16h12"></path>' +
        '<path d="M8 20h9"></path>';
      break;

    default:
      body =
        '<path d="M6.5 18h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 6.4 9.5 4 4 0 0 0 6.5 18Z"></path>';
  }

  return `<svg class="${sizeClass}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/* DATA HELPERS */

function getCityDateKey(unixSeconds, timezoneOffset) {
  const d = toCityDate(unixSeconds, timezoneOffset);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function buildHourly(current, forecast) {
  const timezoneOffset =
    forecast && forecast.city && typeof forecast.city.timezone === "number"
      ? forecast.city.timezone
      : current.timezone || 0;

  const currentIcon =
    current.weather && current.weather[0] ? current.weather[0].icon : "01d";

  const items = [
    {
      label: "Now",
      tempC: current.main ? current.main.temp : null,
      icon: currentIcon,
    },
  ];

  const list = forecast && Array.isArray(forecast.list) ? forecast.list : [];
  const upcoming = list.filter((entry) => entry.dt > current.dt).slice(0, 8);

  for (const entry of upcoming) {
    items.push({
      label: formatTime(entry.dt, timezoneOffset, "24h"),
      tempC: entry.main ? entry.main.temp : null,
      icon: entry.weather && entry.weather[0] ? entry.weather[0].icon : "01d",
    });
  }

  return items;
}

function buildDaily(current, forecast) {
  const timezoneOffset =
    forecast && forecast.city && typeof forecast.city.timezone === "number"
      ? forecast.city.timezone
      : current.timezone || 0;

  const todayKey = getCityDateKey(current.dt, timezoneOffset);
  const list = forecast && Array.isArray(forecast.list) ? forecast.list : [];
  const groups = new Map();

  for (const entry of list) {
    const key = getCityDateKey(entry.dt, timezoneOffset);
    if (key === todayKey) continue;
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(entry);
  }

  const days = [];
  for (const [, entries] of groups) {
    if (days.length >= 5) break;

    let highC = -Infinity;
    let lowC = Infinity;
    let middayEntry = entries[0];
    let bestNoonDiff = Infinity;

    for (const entry of entries) {
      if (entry.main) {
        if (typeof entry.main.temp_max === "number" && entry.main.temp_max > highC) {
          highC = entry.main.temp_max;
        }
        if (typeof entry.main.temp_min === "number" && entry.main.temp_min < lowC) {
          lowC = entry.main.temp_min;
        }
      }
      const localDate = toCityDate(entry.dt, timezoneOffset);
      const minutesFromMidnight = localDate.getUTCHours() * 60 + localDate.getUTCMinutes();
      const diffFromNoon = Math.abs(minutesFromMidnight - 720);
      if (diffFromNoon < bestNoonDiff) {
        bestNoonDiff = diffFromNoon;
        middayEntry = entry;
      }
    }

    const repDate = toCityDate(entries[0].dt, timezoneOffset);
    const rawIcon =
      middayEntry && middayEntry.weather && middayEntry.weather[0]
        ? middayEntry.weather[0].icon
        : "01d";
    const dayIcon = rawIcon.replace("n", "d");

    days.push({
      weekday: DAYS_SHORT[repDate.getUTCDay()],
      dateLabel: `${repDate.getUTCDate()} ${MONTHS_SHORT[repDate.getUTCMonth()]}`,
      icon: dayIcon,
      highC: Number.isFinite(highC) ? highC : null,
      lowC: Number.isFinite(lowC) ? lowC : null,
    });
  }

  return days;
}

/* RENDER FUNCTIONS */

function clearBanner() {
  dom.statusBanner.innerHTML = "";
  dom.statusBanner.className = "mb-0";
}

function renderBannerError(message) {
  dom.statusBanner.className = "mb-5";
  dom.statusBanner.innerHTML = `
    <div role="alert" class="fade-in flex items-start justify-between gap-3 rounded-2xl bg-[#1e1e1e] border border-white/[0.12] px-4 py-3 text-sm text-[#e5e5e5]">
      <p class="leading-snug min-w-0 break-words pt-1.5">${escapeHTML(message)}</p>
      <button
        type="button"
        id="dismiss-banner-btn"
        aria-label="Dismiss error"
        class="min-w-[44px] min-h-[44px] -my-1.5 -mr-2 shrink-0 flex items-center justify-center rounded-full text-[#9a9a9a] hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
      >
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M18 6L6 18"></path>
          <path d="M6 6l12 12"></path>
        </svg>
      </button>
    </div>
  `;
  const dismissBtn = document.getElementById("dismiss-banner-btn");
  if (dismissBtn) {
    dismissBtn.addEventListener("click", clearBanner);
  }
}

function renderFallbackNotice() {
  if (!state.isFallbackLagos || !state.weatherData) {
    dom.locationNotice.innerHTML = "";
    dom.locationNotice.className = "";
    return;
  }

  dom.locationNotice.className = "mt-3";
  dom.locationNotice.innerHTML = `
    <p class="text-xs leading-relaxed text-[#9a9a9a]">
      Showing weather for Lagos. Enable location for your local weather.
      <button
        type="button"
        id="notice-locate-btn"
        class="inline-flex items-center min-h-[44px] -my-3 px-1 text-xs font-medium text-[#d4d4d4] underline underline-offset-4 decoration-white/30 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 rounded"
      >
        Use my location
      </button>
    </p>
  `;

  const noticeBtn = document.getElementById("notice-locate-btn");
  if (noticeBtn) {
    noticeBtn.addEventListener("click", () => requestGeolocation(true));
  }
}

function renderHeader(data, animate = true) {
  const { location, current } = data;
  const timezoneOffset = current.timezone || 0;
  const cityName = location.name || current.name || "Unknown location";
  const countryCode = location.country || (current.sys && current.sys.country) || "";
  const countryName = formatCountry(countryCode);
  const titleText = countryName ? `${cityName}, ${countryName}` : cityName;
  const dateText = formatDate(current.dt, timezoneOffset);

  let isDay = true;
  if (
    current.sys &&
    typeof current.sys.sunrise === "number" &&
    typeof current.sys.sunset === "number"
  ) {
    isDay = current.dt >= current.sys.sunrise && current.dt < current.sys.sunset;
  } else if (current.weather && current.weather[0] && current.weather[0].icon) {
    isDay = !current.weather[0].icon.endsWith("n");
  }

  const isCelsius = state.unit === "C";
  const activeBtnClasses =
    "min-h-[44px] min-w-[44px] px-3 rounded-full text-xs font-semibold bg-[#f5f5f5] text-[#0a0a0a] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40";
  const inactiveBtnClasses =
    "min-h-[44px] min-w-[44px] px-3 rounded-full text-xs font-medium text-[#9a9a9a] hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40";

  dom.weatherHeader.className = animate
    ? "flex items-start justify-between gap-3 fade-in"
    : "flex items-start justify-between gap-3";
  dom.weatherHeader.innerHTML = `
    <div class="min-w-0 flex-1 pt-0.5">
      <h1 class="text-[1.125rem] font-medium leading-snug tracking-[-0.01em] text-[#f5f5f5] break-words">
        ${escapeHTML(titleText)}
      </h1>
      <p class="text-[0.8125rem] text-[#9a9a9a] mt-0.5">
        ${escapeHTML(dateText)}
      </p>
    </div>

    <div class="flex items-center gap-2 shrink-0">
      <span
        class="w-9 h-9 flex items-center justify-center text-[#d4d4d4]"
        title="${isDay ? "Daytime" : "Nighttime"}"
        aria-label="${isDay ? "Daytime" : "Nighttime"}"
      >
        ${weatherIcon(isDay ? "01d" : "01n", "w-5 h-5")}
      </span>

      <div
        role="group"
        aria-label="Temperature unit"
        class="inline-flex items-center rounded-full bg-[#1e1e1e] border border-white/[0.08] p-0.5"
      >
        <button
          type="button"
          data-unit="C"
          aria-pressed="${isCelsius ? "true" : "false"}"
          class="${isCelsius ? activeBtnClasses : inactiveBtnClasses}"
        >
          °C
        </button>
        <button
          type="button"
          data-unit="F"
          aria-pressed="${!isCelsius ? "true" : "false"}"
          class="${!isCelsius ? activeBtnClasses : inactiveBtnClasses}"
        >
          °F
        </button>
      </div>
    </div>
  `;

  dom.weatherHeader.querySelectorAll("button[data-unit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextUnit = btn.getAttribute("data-unit");
      if (nextUnit && nextUnit !== state.unit) {
        state.unit = nextUnit;
        saveUnit(nextUnit);
        if (state.weatherData) {
          renderWeather(state.weatherData, false);
          const updatedBtn = dom.weatherHeader.querySelector(
            `button[data-unit="${nextUnit}"]`
          );
          if (updatedBtn) {
            updatedBtn.focus();
          }
        }
      }
    });
  });
}

function renderCurrent(data, animate = true) {
  const { current } = data;
  const tempText = formatTemp(current.main ? current.main.temp : null, state.unit);
  const condition = current.weather && current.weather[0] ? current.weather[0] : null;
  const descText = formatSentenceCase(condition ? condition.description : "");
  const iconCode = condition ? condition.icon : "01d";

  dom.weatherCurrent.className = animate ? "pt-7 pb-8 fade-in" : "pt-7 pb-8";
  dom.weatherCurrent.innerHTML = `
    <div class="text-[clamp(5.75rem,28vw,9.5rem)] font-extrabold leading-[0.9] tracking-[-0.055em] text-white tabular-nums select-none">
      ${escapeHTML(tempText)}
    </div>
    <div class="mt-4 flex items-center gap-2.5 text-[#d4d4d4]">
      <span class="shrink-0 text-[#f5f5f5]">${weatherIcon(iconCode, "w-5 h-5")}</span>
      <p class="text-[0.9375rem] font-normal leading-snug">${escapeHTML(descText)}</p>
    </div>
  `;
}

function renderHourly(data, animate = true) {
  const items = buildHourly(data.current, data.forecast);

  dom.weatherHourly.className = animate
    ? "border-t border-white/[0.08] py-6 fade-in"
    : "border-t border-white/[0.08] py-6";

  const cardsHtml = items
    .map(
      (item) => `
      <div class="flex flex-col items-center gap-2.5 shrink-0 min-w-[50px]">
        <span class="text-xs text-[#9a9a9a] tabular-nums whitespace-nowrap">${escapeHTML(item.label)}</span>
        <span class="text-[#f5f5f5]">${weatherIcon(item.icon, "w-5 h-5")}</span>
        <span class="text-sm font-bold text-[#f5f5f5] tabular-nums whitespace-nowrap">${escapeHTML(
          formatTemp(item.tempC, state.unit)
        )}</span>
      </div>
    `
    )
    .join("");

  dom.weatherHourly.innerHTML = `
    <div class="flex items-center gap-5 overflow-x-auto no-scrollbar -mr-5 pr-5 sm:-mr-6 sm:pr-6">
      ${cardsHtml}
    </div>
  `;
}

function renderDetails(data, animate = true) {
  const { current } = data;
  const tz = current.timezone || 0;

  const sunrise =
    current.sys && typeof current.sys.sunrise === "number"
      ? formatTime(current.sys.sunrise, tz, "12h")
      : "—";
  const sunset =
    current.sys && typeof current.sys.sunset === "number"
      ? formatTime(current.sys.sunset, tz, "12h")
      : "—";
  const feelsLike = formatTemp(current.main ? current.main.feels_like : null, state.unit);
  const wind = formatWind(current.wind);
  const humidity =
    current.main && typeof current.main.humidity === "number"
      ? `${Math.round(current.main.humidity)}%`
      : "—";
  const pressure = formatPressure(current.main ? current.main.pressure : null);
  const visibility = formatVisibility(current.visibility);
  const cloudiness =
    current.clouds && typeof current.clouds.all === "number"
      ? `${Math.round(current.clouds.all)}%`
      : "—";

  const metrics = [
    { label: "Sunrise", value: sunrise },
    { label: "Sunset", value: sunset },
    { label: "Feels like", value: feelsLike },
    { label: "Wind", value: wind },
    { label: "Humidity", value: humidity },
    { label: "Atmospheric pressure", value: pressure },
    { label: "Visibility", value: visibility },
    { label: "Cloudiness", value: cloudiness },
  ];

  dom.weatherDetails.className = animate
    ? "border-t border-white/[0.08] py-6 fade-in"
    : "border-t border-white/[0.08] py-6";

  const rowsHtml = metrics
    .map(
      (metric) => `
      <div class="min-w-0">
        <dt class="text-xs text-[#9a9a9a] leading-snug">${escapeHTML(metric.label)}</dt>
        <dd class="mt-1 text-[1rem] font-medium text-[#f5f5f5] tabular-nums leading-snug break-words">${escapeHTML(
          metric.value
        )}</dd>
      </div>
    `
    )
    .join("");

  dom.weatherDetails.innerHTML = `
    <dl class="grid grid-cols-2 gap-x-6 gap-y-5">
      ${rowsHtml}
    </dl>
  `;
}

function renderDaily(data, animate = true) {
  const days = buildDaily(data.current, data.forecast);

  dom.weatherDaily.className = animate
    ? "border-t border-white/[0.08] pt-6 fade-in"
    : "border-t border-white/[0.08] pt-6";

  const cardsHtml = days
    .map(
      (day) => `
      <article class="min-w-[82px] sm:min-w-0 sm:flex-1 shrink-0 snap-start rounded-2xl bg-[#1c1c1c] border border-white/[0.08] px-1.5 py-3.5 flex flex-col items-center text-center">
        <p class="text-[0.8125rem] font-medium text-[#f5f5f5] leading-tight">${escapeHTML(day.weekday)}</p>
        <p class="text-[0.6875rem] text-[#9a9a9a] mt-0.5 tabular-nums whitespace-nowrap">${escapeHTML(
          day.dateLabel
        )}</p>
        <span class="my-3 text-[#f5f5f5]">${weatherIcon(day.icon, "w-5 h-5")}</span>
        <p class="text-[0.6875rem] tabular-nums whitespace-nowrap leading-tight">
          <span class="font-semibold text-[#f5f5f5]">${escapeHTML(
            formatTemp(day.highC, state.unit)
          )}</span><span class="text-[#9a9a9a]"> / ${escapeHTML(
            formatTemp(day.lowC, state.unit)
          )}</span>
        </p>
      </article>
    `
    )
    .join("");

  dom.weatherDaily.innerHTML = `
    <div class="flex gap-2 overflow-x-auto no-scrollbar snap-x snap-mandatory -mr-5 pr-5 sm:mr-0 sm:pr-0">
      ${cardsHtml}
    </div>
  `;
}

function renderWeather(data, animate = true) {
  renderHeader(data, animate);
  renderFallbackNotice();
  renderCurrent(data, animate);
  renderHourly(data, animate);
  renderDetails(data, animate);
  renderDaily(data, animate);
}

function renderSkeleton() {
  dom.locationNotice.innerHTML = "";
  dom.locationNotice.className = "";

  dom.weatherHeader.className = "flex items-start justify-between gap-3";
  dom.weatherHeader.innerHTML = `
    <div class="flex-1 pt-1">
      <div class="h-5 w-40 rounded-lg skeleton-shimmer"></div>
      <div class="h-3.5 w-32 rounded-lg skeleton-shimmer mt-2"></div>
    </div>
    <div class="flex items-center gap-2 shrink-0">
      <div class="w-9 h-9 rounded-full skeleton-shimmer"></div>
      <div class="h-11 w-[92px] rounded-full skeleton-shimmer"></div>
    </div>
  `;

  dom.weatherCurrent.className = "pt-7 pb-8";
  dom.weatherCurrent.innerHTML = `
    <div class="h-[clamp(5.2rem,24vw,8.5rem)] w-48 max-w-full rounded-3xl skeleton-shimmer"></div>
    <div class="mt-4 flex items-center gap-2.5">
      <div class="w-5 h-5 rounded-full skeleton-shimmer"></div>
      <div class="h-4 w-32 rounded-lg skeleton-shimmer"></div>
    </div>
  `;

  dom.weatherHourly.className = "border-t border-white/[0.08] py-6";
  const hourlySkeletons = Array.from({ length: 6 })
    .map(
      () => `
      <div class="flex flex-col items-center gap-2.5 shrink-0 min-w-[50px]">
        <div class="h-3 w-9 rounded skeleton-shimmer"></div>
        <div class="w-5 h-5 rounded-full skeleton-shimmer"></div>
        <div class="h-4 w-8 rounded skeleton-shimmer"></div>
      </div>
    `
    )
    .join("");
  dom.weatherHourly.innerHTML = `
    <div class="flex items-center gap-5 overflow-hidden">
      ${hourlySkeletons}
    </div>
  `;

  dom.weatherDetails.className = "border-t border-white/[0.08] py-6";
  const detailSkeletons = Array.from({ length: 8 })
    .map(
      () => `
      <div>
        <div class="h-3 w-20 rounded skeleton-shimmer"></div>
        <div class="h-5 w-24 rounded-md skeleton-shimmer mt-2"></div>
      </div>
    `
    )
    .join("");
  dom.weatherDetails.innerHTML = `
    <div class="grid grid-cols-2 gap-x-6 gap-y-5">
      ${detailSkeletons}
    </div>
  `;

  dom.weatherDaily.className = "border-t border-white/[0.08] pt-6";
  const dailySkeletons = Array.from({ length: 5 })
    .map(
      () => `
      <div class="min-w-[82px] sm:min-w-0 sm:flex-1 shrink-0 rounded-2xl bg-[#1c1c1c] border border-white/[0.08] px-2 py-3.5 flex flex-col items-center">
        <div class="h-3.5 w-8 rounded skeleton-shimmer"></div>
        <div class="h-2.5 w-10 rounded skeleton-shimmer mt-1.5"></div>
        <div class="w-5 h-5 rounded-full skeleton-shimmer my-3"></div>
        <div class="h-3 w-12 rounded skeleton-shimmer"></div>
      </div>
    `
    )
    .join("");
  dom.weatherDaily.innerHTML = `
    <div class="flex gap-2 overflow-hidden">
      ${dailySkeletons}
    </div>
  `;
}

function renderFullCardError(message, showRetry = true) {
  clearBanner();
  dom.locationNotice.innerHTML = "";
  dom.locationNotice.className = "";
  dom.weatherHeader.innerHTML = "";
  dom.weatherHeader.className = "";
  dom.weatherHourly.innerHTML = "";
  dom.weatherHourly.className = "";
  dom.weatherDetails.innerHTML = "";
  dom.weatherDetails.className = "";
  dom.weatherDaily.innerHTML = "";
  dom.weatherDaily.className = "";

  dom.weatherCurrent.className = "py-14 text-center fade-in";
  dom.weatherCurrent.innerHTML = `
    <div class="w-12 h-12 mx-auto mb-5 rounded-full bg-[#1e1e1e] border border-white/[0.08] flex items-center justify-center text-[#d4d4d4]">
      ${weatherIcon("03d", "w-6 h-6")}
    </div>
    <p class="text-[0.9375rem] leading-relaxed text-[#e5e5e5] max-w-[28ch] mx-auto">
      ${escapeHTML(message)}
    </p>
    ${
      showRetry
        ? `
      <button
        type="button"
        id="retry-load-btn"
        class="mt-6 min-h-[44px] px-6 rounded-full bg-[#f5f5f5] text-[#0a0a0a] text-sm font-semibold hover:bg-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
      >
        Try again
      </button>
    `
        : ""
    }
  `;

  if (showRetry) {
    const retryBtn = document.getElementById("retry-load-btn");
    if (retryBtn) {
      retryBtn.addEventListener("click", () => {
        if (typeof state.lastFailedAction === "function") {
          state.lastFailedAction();
        } else {
          initWeatherFlow();
        }
      });
    }
  }
}

function renderError(err) {
  const message =
    err instanceof AppError ? err.message : ERROR_MESSAGES.server;

  if (state.weatherData) {
    renderBannerError(message);
  } else {
    renderFullCardError(message, true);
  }
}

function renderSetupState() {
  if (dom.searchSection) {
    dom.searchSection.classList.add("hidden");
  }
  renderFullCardError(ERROR_MESSAGES.missing_key, false);
}

/* WEATHER LOADING ORCHESTRATION */

async function loadWeatherForLocation(location, options = {}) {
  const { saveToStorage = true, isFallbackLagos = false } = options;
  const reqId = ++state.weatherRequestId;
  state.lastFailedAction = () => loadWeatherForLocation(location, options);

  clearBanner();

  if (!state.weatherData) {
    renderSkeleton();
  }

  state.isLoading = true;

  try {
    const [current, forecast] = await Promise.all([
      getCurrentWeather(location.lat, location.lon),
      getForecast(location.lat, location.lon),
    ]);

    if (reqId !== state.weatherRequestId) {
      return;
    }

    const resolvedLocation = {
      name: location.name || current.name || "",
      country: location.country || (current.sys && current.sys.country) || "",
      lat: location.lat,
      lon: location.lon,
    };

    state.location = resolvedLocation;
    state.weatherData = {
      location: resolvedLocation,
      current,
      forecast,
    };
    state.isFallbackLagos = Boolean(isFallbackLagos);
    state.isLoading = false;

    if (saveToStorage) {
      saveLocation(resolvedLocation);
    }

    renderWeather(state.weatherData, true);
  } catch (err) {
    if (reqId !== state.weatherRequestId) {
      return;
    }
    state.isLoading = false;
    renderError(err);
  }
}

/* SEARCH AND DROPDOWN LOGIC */

function updateClearButtonVisibility() {
  const hasValue = dom.searchInput.value.length > 0;
  if (hasValue) {
    dom.clearBtn.classList.remove("hidden");
    dom.clearBtn.classList.add("flex");
  } else {
    dom.clearBtn.classList.add("hidden");
    dom.clearBtn.classList.remove("flex");
  }
}

function closeDropdown() {
  dom.suggestionsList.classList.add("hidden");
  dom.suggestionsList.innerHTML = "";
  dom.searchInput.setAttribute("aria-expanded", "false");
  dom.searchInput.setAttribute("aria-activedescendant", "");
  state.suggestions = [];
  state.activeSuggestionIndex = -1;
}

function openDropdown() {
  dom.suggestionsList.classList.remove("hidden");
  dom.searchInput.setAttribute("aria-expanded", "true");
}

function renderDropdownMessage(text, isError = false) {
  openDropdown();
  state.suggestions = [];
  state.activeSuggestionIndex = -1;
  dom.searchInput.setAttribute("aria-activedescendant", "");
  const textClass = isError ? "text-[#d4d4d4]" : "text-[#9a9a9a]";
  dom.suggestionsList.innerHTML = `
    <li class="px-4 py-3 text-sm ${textClass}" role="presentation">
      ${escapeHTML(text)}
    </li>
  `;
}

function deduplicateSuggestions(rawList) {
  const seen = new Set();
  const unique = [];

  for (const item of rawList) {
    const label = formatSuggestionLabel(item);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({
      label,
      name: item.name || "",
      country: item.country || "",
      lat: item.lat,
      lon: item.lon,
    });
    if (unique.length >= 5) break;
  }

  return unique;
}

function renderSuggestions(list) {
  if (!list || list.length === 0) {
    renderDropdownMessage("No cities found");
    return;
  }

  state.suggestions = list;
  state.activeSuggestionIndex = -1;
  dom.searchInput.setAttribute("aria-activedescendant", "");
  openDropdown();

  dom.suggestionsList.innerHTML = list
    .map(
      (item, index) => `
      <li
        id="suggestion-option-${index}"
        role="option"
        aria-selected="false"
        data-index="${index}"
        class="min-h-[44px] flex items-center px-4 py-2.5 text-sm text-[#e5e5e5] cursor-pointer hover:bg-white/[0.07] transition-colors"
      >
        <span class="truncate">${escapeHTML(item.label)}</span>
      </li>
    `
    )
    .join("");
}

function updateActiveSuggestion(nextIndex) {
  const total = state.suggestions.length;
  if (total === 0) return;

  let clamped = nextIndex;
  if (clamped < 0) clamped = total - 1;
  if (clamped >= total) clamped = 0;

  state.activeSuggestionIndex = clamped;

  const options = dom.suggestionsList.querySelectorAll('li[role="option"]');
  options.forEach((el, idx) => {
    const isActive = idx === clamped;
    el.setAttribute("aria-selected", isActive ? "true" : "false");
    if (isActive) {
      el.classList.add("bg-white/[0.1]", "text-white");
      el.classList.remove("text-[#e5e5e5]");
      el.scrollIntoView({ block: "nearest" });
    } else {
      el.classList.remove("bg-white/[0.1]", "text-white");
      el.classList.add("text-[#e5e5e5]");
    }
  });

  dom.searchInput.setAttribute("aria-activedescendant", `suggestion-option-${clamped}`);
}

function selectSuggestion(suggestion) {
  clearTimeout(state.debounceTimer);
  if (state.searchAbortController) {
    state.searchAbortController.abort();
    state.searchAbortController = null;
  }

  closeDropdown();
  dom.searchInput.value = "";
  updateClearButtonVisibility();
  dom.searchInput.blur();

  loadWeatherForLocation(
    {
      name: suggestion.name,
      country: suggestion.country,
      lat: suggestion.lat,
      lon: suggestion.lon,
    },
    { saveToStorage: true, isFallbackLagos: false }
  );
}

async function fetchSuggestionsForQuery(rawQuery) {
  const query = rawQuery.trim();
  const cacheKey = query.toLowerCase();

  if (query.length < 2) {
    closeDropdown();
    return;
  }

  if (state.suggestionCache.has(cacheKey)) {
    renderSuggestions(state.suggestionCache.get(cacheKey));
    return;
  }

  if (state.searchAbortController) {
    state.searchAbortController.abort();
  }
  const controller = new AbortController();
  state.searchAbortController = controller;
  const reqId = ++state.searchRequestId;

  renderDropdownMessage("Searching…");

  try {
    const rawResults = await searchCities(query, controller.signal);
    if (reqId !== state.searchRequestId) return;

    const formatted = deduplicateSuggestions(rawResults);
    state.suggestionCache.set(cacheKey, formatted);
    renderSuggestions(formatted);
  } catch (err) {
    if (err && err.name === "AbortError") return;
    if (reqId !== state.searchRequestId) return;

    const message =
      err instanceof AppError ? err.message : ERROR_MESSAGES.server;
    renderDropdownMessage(message, true);
  }
}

async function submitDirectSearch(rawQuery) {
  const query = rawQuery.trim();
  if (!query) return;

  clearTimeout(state.debounceTimer);
  if (state.searchAbortController) {
    state.searchAbortController.abort();
    state.searchAbortController = null;
  }
  closeDropdown();

  const reqId = ++state.searchRequestId;
  const cacheKey = query.toLowerCase();
  if (state.suggestionCache.has(cacheKey)) {
    const cached = state.suggestionCache.get(cacheKey);
    if (cached.length > 0) {
      selectSuggestion(cached[0]);
    } else {
      renderError(new AppError("not_found"));
    }
    return;
  }

  try {
    const rawResults = await searchCities(query);
    if (reqId !== state.searchRequestId) return;

    const formatted = deduplicateSuggestions(rawResults);
    state.suggestionCache.set(cacheKey, formatted);

    if (formatted.length === 0) {
      renderError(new AppError("not_found"));
      return;
    }

    selectSuggestion(formatted[0]);
  } catch (err) {
    if (reqId !== state.searchRequestId) return;
    renderError(err);
  }
}

function bindSearchEvents() {
  dom.searchInput.addEventListener("input", () => {
    updateClearButtonVisibility();
    clearTimeout(state.debounceTimer);

    const query = dom.searchInput.value.trim();
    if (query.length < 2) {
      if (state.searchAbortController) {
        state.searchAbortController.abort();
        state.searchAbortController = null;
      }
      closeDropdown();
      return;
    }

    state.debounceTimer = setTimeout(() => {
      fetchSuggestionsForQuery(query);
    }, DEBOUNCE_DELAY_MS);
  });

  dom.searchInput.addEventListener("keydown", (event) => {
    const isOpen = !dom.suggestionsList.classList.contains("hidden");

    if (event.key === "ArrowDown") {
      if (isOpen && state.suggestions.length > 0) {
        event.preventDefault();
        const nextIdx =
          state.activeSuggestionIndex < 0 ? 0 : state.activeSuggestionIndex + 1;
        updateActiveSuggestion(nextIdx);
      }
      return;
    }

    if (event.key === "ArrowUp") {
      if (isOpen && state.suggestions.length > 0) {
        event.preventDefault();
        const nextIdx =
          state.activeSuggestionIndex < 0
            ? state.suggestions.length - 1
            : state.activeSuggestionIndex - 1;
        updateActiveSuggestion(nextIdx);
      }
      return;
    }

    if (event.key === "Escape") {
      if (isOpen) {
        event.preventDefault();
        closeDropdown();
      }
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      if (
        isOpen &&
        state.activeSuggestionIndex >= 0 &&
        state.suggestions[state.activeSuggestionIndex]
      ) {
        selectSuggestion(state.suggestions[state.activeSuggestionIndex]);
      } else {
        submitDirectSearch(dom.searchInput.value);
      }
    }
  });

  dom.suggestionsList.addEventListener("mousedown", (event) => {
    const option = event.target.closest('li[role="option"]');
    if (!option) return;
    event.preventDefault();
    const index = Number(option.getAttribute("data-index"));
    if (Number.isInteger(index) && state.suggestions[index]) {
      selectSuggestion(state.suggestions[index]);
    }
  });

  dom.clearBtn.addEventListener("click", () => {
    clearTimeout(state.debounceTimer);
    if (state.searchAbortController) {
      state.searchAbortController.abort();
      state.searchAbortController = null;
    }
    dom.searchInput.value = "";
    updateClearButtonVisibility();
    closeDropdown();
    dom.searchInput.focus();
  });

  dom.locateBtn.addEventListener("click", () => {
    closeDropdown();
    requestGeolocation(true);
  });

  document.addEventListener("click", (event) => {
    if (!dom.searchSection.contains(event.target)) {
      closeDropdown();
    }
  });
}

/* GEOLOCATION LOGIC */

function handleGeolocationFailure(isManualTrigger) {
  const saved = loadSavedLocation();

  if (saved) {
    if (!state.weatherData) {
      loadWeatherForLocation(saved, { saveToStorage: false, isFallbackLagos: false });
    } else if (isManualTrigger) {
      renderBannerError(
        "Location access is unavailable. Enable location permissions in your browser to use your current position."
      );
    }
    return;
  }

  if (state.weatherData && state.isFallbackLagos) {
    renderFallbackNotice();
    return;
  }

  loadWeatherForLocation(DEFAULT_FALLBACK_LOCATION, {
    saveToStorage: false,
    isFallbackLagos: true,
  });
}

function requestGeolocation(isManualTrigger = false) {
  clearBanner();

  if (typeof navigator === "undefined" || !navigator.geolocation) {
    handleGeolocationFailure(isManualTrigger);
    return;
  }

  const startRequestId = ++state.weatherRequestId;
  dom.locateBtn.setAttribute("aria-busy", "true");
  dom.locateBtn.classList.add("opacity-50");

  if (!state.weatherData) {
    renderSkeleton();
  }

  const clearLocatingVisual = () => {
    dom.locateBtn.removeAttribute("aria-busy");
    dom.locateBtn.classList.remove("opacity-50");
  };

  navigator.geolocation.getCurrentPosition(
    async (position) => {
      clearLocatingVisual();
      if (state.weatherRequestId !== startRequestId) return;

      const lat = position.coords.latitude;
      const lon = position.coords.longitude;

      try {
        const place = await reverseGeocode(lat, lon);
        if (state.weatherRequestId !== startRequestId) return;

        await loadWeatherForLocation(
          {
            name: place ? place.name : "",
            country: place ? place.country : "",
            lat,
            lon,
          },
          { saveToStorage: true, isFallbackLagos: false }
        );
      } catch (err) {
        if (state.weatherRequestId !== startRequestId) return;
        renderError(err);
      }
    },
    () => {
      clearLocatingVisual();
      if (state.weatherRequestId !== startRequestId) return;
      handleGeolocationFailure(isManualTrigger);
    },
    {
      timeout: GEOLOCATION_TIMEOUT_MS,
      maximumAge: 300000,
    }
  );
}

/* INITIALIZATION */

function initWeatherFlow() {
  const savedLocation = loadSavedLocation();
  if (savedLocation) {
    loadWeatherForLocation(savedLocation, {
      saveToStorage: false,
      isFallbackLagos: false,
    });
  } else {
    requestGeolocation(false);
  }
}

function init() {
  state.unit = loadSavedUnit();

  if (!getApiKey()) {
    renderSetupState();
    return;
  }

  bindSearchEvents();
  initWeatherFlow();
}

init();