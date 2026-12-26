const https = require('node:https');
const http = require('node:http');

function mapWmoToWeather(code, isDay = 1) {
  const c = Number(code);
  if (c === 0) return { emoji: isDay ? '☀️' : '🌙', label: 'Despejado' };
  if (c === 1 || c === 2) return { emoji: isDay ? '🌤️' : '☁️', label: 'Algo nublado' };
  if (c === 3) return { emoji: '☁️', label: 'Nublado' };
  if (c === 45 || c === 48) return { emoji: '🌫️', label: 'Niebla' };
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return { emoji: '🌧️', label: 'Lluvia' };
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { emoji: '❄️', label: 'Nieve' };
  if (c >= 95) return { emoji: '⛈️', label: 'Tormenta' };
  return { emoji: isDay ? '🌤️' : '🌙', label: 'Variable' };
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    const req = client.get(url, { timeout: 6000 }, (res) => {
      if (res.statusCode && res.statusCode >= 400) {
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let raw = '';
      res.on('data', (chunk) => {
        raw += chunk;
      });
      res.on('end', () => {
        try {
          resolve(JSON.parse(raw));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
  });
}

function formatOpenMeteoResponse(data, city = 'Tu ubicación') {
  const cur = data?.current || {};
  const curInfo = mapWmoToWeather(cur.weather_code, cur.is_day ?? 1);
  const dailyRaw = data?.daily || {};
  const times = Array.isArray(dailyRaw.time) ? dailyRaw.time : [];

  const hourlyRaw = data?.hourly || {};
  const hTimes = Array.isArray(hourlyRaw.time) ? hourlyRaw.time : [];
  const hourlyByDate = new Map();
  for (let i = 0; i < hTimes.length; i++) {
    const fullTime = String(hTimes[i] || '');
    const [datePart, hourPart] = fullTime.split('T');
    if (!datePart || !hourPart) continue;
    const hInfo = mapWmoToWeather(hourlyRaw.weather_code?.[i], 1);
    const entry = {
      time: hourPart.slice(0, 5),
      temp: Math.round(Number(hourlyRaw.temperature_2m?.[i] ?? 0)),
      emoji: hInfo.emoji,
      label: hInfo.label,
      precipProb: Math.round(Number(hourlyRaw.precipitation_probability?.[i] ?? 0)),
    };
    if (!hourlyByDate.has(datePart)) hourlyByDate.set(datePart, []);
    hourlyByDate.get(datePart).push(entry);
  }

  const daily = times.slice(0, 10).map((dateStr, i) => {
    const code = dailyRaw.weather_code?.[i];
    const info = mapWmoToWeather(code, 1);
    return {
      date: dateStr,
      emoji: info.emoji,
      label: info.label,
      tempMax: Math.round(Number(dailyRaw.temperature_2m_max?.[i] ?? 0)),
      tempMin: Math.round(Number(dailyRaw.temperature_2m_min?.[i] ?? 0)),
      precipProb: Math.round(Number(dailyRaw.precipitation_probability_max?.[i] ?? 0)),
      hourly: hourlyByDate.get(dateStr) || [],
    };
  });

  return {
    city,
    updatedAt: Date.now(),
    current: {
      temp: Math.round(Number(cur.temperature_2m ?? 0)),
      emoji: curInfo.emoji,
      label: curInfo.label,
    },
    daily,
  };
}

function createWeatherService() {
  let cached = null;
  let lastFetch = 0;
  let pending = null;

  async function getWeather(force = false) {
    if (!force && cached && Date.now() - lastFetch < 15 * 60 * 1000) {
      return cached;
    }
    if (pending) return pending;

    pending = (async () => {
      try {
        let lat = -34.6037;
        let lon = -58.3816;
        let city = 'Buenos Aires';
        try {
          const geo = await fetchJson('http://ip-api.com/json/?fields=status,city,lat,lon');
          if (geo && geo.status === 'success' && typeof geo.lat === 'number' && typeof geo.lon === 'number') {
            lat = geo.lat;
            lon = geo.lon;
            city = geo.city || city;
          }
        } catch {}

        const url =
          `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
          '&current=temperature_2m,weather_code,is_day' +
          '&hourly=temperature_2m,weather_code,precipitation_probability' +
          '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
          '&timezone=auto&forecast_days=10';
        const data = await fetchJson(url);
        cached = formatOpenMeteoResponse(data, city);
        lastFetch = Date.now();
        return cached;
      } catch {
        return cached;
      } finally {
        pending = null;
      }
    })();

    return pending;
  }

  function getCachedWeather() {
    return cached;
  }

  return { getWeather, getCachedWeather };
}

module.exports = {
  mapWmoToWeather,
  formatOpenMeteoResponse,
  createWeatherService,
};
