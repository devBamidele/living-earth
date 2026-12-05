// Live data with a localStorage cache (TTL). Failures are logged and return null —
// the UI hides whatever it couldn't get.

const PREFIX = 'living-earth:';

function cacheGet(key) {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const { t, ttl, v } = JSON.parse(raw);
    return Date.now() - t < ttl ? v : null;
  } catch {
    return null;
  }
}

function cacheSet(key, v, ttl) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify({ t: Date.now(), ttl, v }));
  } catch (e) {
    console.warn('[living-earth] localStorage unavailable', e);
  }
}

// WMO weather interpretation codes (as used by Open-Meteo).
const WMO = {
  0: 'Clear', 1: 'Mostly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Showers', 81: 'Showers', 82: 'Heavy showers', 85: 'Snow showers', 86: 'Snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Thunderstorm',
};

export async function getWeather({ lat, lon }, { units = 'celsius', refreshMinutes = 15 } = {}) {
  const key = `weather:${lat.toFixed(3)},${lon.toFixed(3)}:${units}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,weather_code,is_day&temperature_unit=${units === 'fahrenheit' ? 'fahrenheit' : 'celsius'}`;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json();
    const cur = j.current;
    if (!cur || !Number.isFinite(cur.temperature_2m)) throw new Error('unexpected response');
    const v = {
      temp: Math.round(cur.temperature_2m),
      unit: units === 'fahrenheit' ? '°F' : '°C',
      text: WMO[cur.weather_code] ?? '',
      observed: cur.time,
    };
    cacheSet(key, v, refreshMinutes * 60000);
    return v;
  } catch (e) {
    console.warn('[living-earth] weather unavailable', e);
    return null;
  }
}
