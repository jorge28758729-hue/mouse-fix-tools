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

function fetchJson(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    const req = client.get(
      url,
      {
        timeout: 7000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          ...headers,
        },
      },
      (res) => {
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
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
  });
}

function mapWindguruToWeather(tcdc = 0, apcp1 = 0, pcpt = '', isDay = 1) {
  const rain = Number(apcp1) || 0;
  const cloud = Number(tcdc) || 0;
  const pType = String(pcpt || '').toUpperCase();
  if (pType.includes('SNOW') || pType.includes('FRZR')) {
    return { emoji: '❄️', label: 'Nieve' };
  }
  if (rain >= 3) return { emoji: '⛈️', label: 'Tormenta' };
  if (rain >= 0.15) return { emoji: '🌧️', label: 'Lluvia' };
  if (cloud >= 70) return { emoji: '☁️', label: 'Nublado' };
  if (cloud >= 25) return { emoji: isDay ? '🌤️' : '☁️', label: 'Algo nublado' };
  return { emoji: isDay ? '☀️' : '🌙', label: 'Despejado' };
}

function formatWindguruResponse(wgData, city = 'Buenos Aires', tzOffsetHours = -3) {
  const fcst = wgData?.fcst || {};
  const initstamp = Number(fcst.initstamp) || Math.floor(Date.now() / 1000);
  const hours = Array.isArray(fcst.hours) ? fcst.hours : [];
  const temps = Array.isArray(fcst.TMP) ? fcst.TMP : [];
  const winds = Array.isArray(fcst.WINDSPD) ? fcst.WINDSPD : [];
  const rhs = Array.isArray(fcst.RH) ? fcst.RH : [];
  const rains = Array.isArray(fcst.APCP1) ? fcst.APCP1 : [];
  const clouds = Array.isArray(fcst.TCDC) ? fcst.TCDC : [];
  const pcpts = Array.isArray(fcst.PCPT) ? fcst.PCPT : [];

  const nowSec = Math.floor(Date.now() / 1000);
  const offsetSec = tzOffsetHours * 3600;
  const hourlyByDate = new Map();

  let closestIdx = 0;
  let closestDiff = Infinity;

  for (let i = 0; i < hours.length; i++) {
    const hOffset = Number(hours[i]);
    if (!Number.isFinite(hOffset)) continue;
    const utcSec = initstamp + hOffset * 3600;
    const diff = Math.abs(utcSec - nowSec);
    if (diff < closestDiff) {
      closestDiff = diff;
      closestIdx = i;
    }

    const localDate = new Date((utcSec + offsetSec) * 1000);
    const datePart = localDate.toISOString().slice(0, 10);
    const hourNum = localDate.getUTCHours();
    const timeStr = `${String(hourNum).padStart(2, '0')}:00`;
    const isDay = hourNum >= 6 && hourNum < 20 ? 1 : 0;

    const rain = Number(rains[i]) || 0;
    const cloud = Number(clouds[i]) || 0;
    const info = mapWindguruToWeather(cloud, rain, pcpts[i], isDay);
    const precipProb = rain >= 1 ? 85 : rain >= 0.15 ? 60 : cloud >= 80 ? 20 : 0;

    const entry = {
      time: timeStr,
      temp: Math.round(Number(temps[i] ?? 0)),
      emoji: info.emoji,
      label: info.label,
      precipProb,
    };
    if (!hourlyByDate.has(datePart)) hourlyByDate.set(datePart, []);
    hourlyByDate.get(datePart).push(entry);
  }

  const curTemp = Math.round(Number(temps[closestIdx] ?? 0));
  const curWindKmh = Math.round((Number(winds[closestIdx]) || 0) * 1.852);
  const curRh = Math.round(Number(rhs[closestIdx] ?? 0));
  const curLocalHour = new Date((initstamp + (Number(hours[closestIdx]) || 0) * 3600 + offsetSec) * 1000).getUTCHours();
  const curInfo = mapWindguruToWeather(
    clouds[closestIdx],
    rains[closestIdx],
    pcpts[closestIdx],
    curLocalHour >= 6 && curLocalHour < 20 ? 1 : 0
  );

  const daily = Array.from(hourlyByDate.entries())
    .slice(0, 10)
    .map(([date, hList]) => {
      const tVals = hList.map((h) => h.temp);
      const pVals = hList.map((h) => h.precipProb);
      const mid = hList[Math.floor(hList.length / 2)] || hList[0] || { emoji: '🌤️', label: 'Variable' };
      return {
        date,
        emoji: mid.emoji,
        label: mid.label,
        tempMax: tVals.length ? Math.max(...tVals) : curTemp,
        tempMin: tVals.length ? Math.min(...tVals) : curTemp,
        precipProb: pVals.length ? Math.max(...pVals) : 0,
        hourly: hList,
      };
    });

  return {
    city,
    source: 'windguru',
    modelName: fcst.model_name || 'GFS 13 km',
    timezone: null,
    utcOffsetSeconds: offsetSec,
    updatedAt: Date.now(),
    current: {
      temp: curTemp,
      emoji: curInfo.emoji,
      label: curInfo.label,
      windSpeed: curWindKmh,
      humidity: curRh,
    },
    daily,
  };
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
    timezone: data?.timezone || null,
    utcOffsetSeconds: typeof data?.utc_offset_seconds === 'number' ? data.utc_offset_seconds : null,
    updatedAt: Date.now(),
    current: {
      temp: Math.round(Number(cur.temperature_2m ?? 0)),
      emoji: curInfo.emoji,
      label: curInfo.label,
      windSpeed: Math.round(Number(cur.wind_speed_10m ?? 0)),
      humidity: Math.round(Number(cur.relative_humidity_2m ?? 0)),
    },
    daily,
  };
}

function createWeatherService() {
  let cached = null;
  let lastFetch = 0;
  let pending = null;
  const cityCache = new Map();

  function buildForecastUrl(lat, lon) {
    return (
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      '&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code,is_day' +
      '&hourly=temperature_2m,weather_code,precipitation_probability' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
      '&models=best_match&timezone=auto&forecast_days=10'
    );
  }

  async function fetchWindguruSpot(idSpot, city) {
    const url = `https://www.windguru.net/int/iapi.php?q=forecast&id_spot=${encodeURIComponent(idSpot)}&id_model=3`;
    const wg = await fetchJson(url, { Referer: 'https://www.windguru.cz/' });
    if (!wg?.fcst || !Array.isArray(wg.fcst.hours) || wg.fcst.hours.length === 0) {
      throw new Error('Windguru forecast unavailable');
    }
    const tzOffsetHours = Math.round(Number(wg.lon ?? -58.38) / 15);
    return formatWindguruResponse(wg, city, tzOffsetHours);
  }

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
        let idSpot = '261';
        try {
          const geo = await fetchJson('http://ip-api.com/json/?fields=status,city,lat,lon');
          if (geo && geo.status === 'success' && typeof geo.lat === 'number' && typeof geo.lon === 'number') {
            lat = geo.lat;
            lon = geo.lon;
            city = geo.city || city;
            if (city.toLowerCase() !== 'buenos aires') {
              const wgSearch = await fetchJson(
                `https://www.windguru.net/int/iapi.php?q=search_spots&search=${encodeURIComponent(city)}`,
                { Referer: 'https://www.windguru.cz/' }
              ).catch(() => null);
              if (wgSearch?.spots?.[0]?.id_spot) {
                idSpot = wgSearch.spots[0].id_spot;
              } else {
                idSpot = null;
              }
            }
          }
        } catch {}

        if (idSpot) {
          try {
            cached = await fetchWindguruSpot(idSpot, city);
            lastFetch = Date.now();
            return cached;
          } catch {}
        }

        const data = await fetchJson(buildForecastUrl(lat, lon));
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

  async function getWeatherForCity({ idSpot, lat, lon, name, force = false } = {}) {
    const numLat = Number(lat);
    const numLon = Number(lon);
    if (!idSpot && (lat == null || lon == null || !Number.isFinite(numLat) || !Number.isFinite(numLon))) {
      return getWeather(force);
    }

    const key = idSpot ? `wg:${idSpot}` : `${numLat.toFixed(2)},${numLon.toFixed(2)}`;
    const existing = cityCache.get(key);
    if (!force && existing?.data && Date.now() - existing.lastFetch < 15 * 60 * 1000) {
      return existing.data;
    }
    if (existing?.pending) return existing.pending;

    const entry = existing || { data: null, lastFetch: 0, pending: null };
    entry.pending = (async () => {
      try {
        const formatted = idSpot
          ? await fetchWindguruSpot(idSpot, name || 'Tu ubicación')
          : formatOpenMeteoResponse(await fetchJson(buildForecastUrl(numLat, numLon)), name || 'Tu ubicación');
        entry.data = formatted;
        entry.lastFetch = Date.now();
        return formatted;
      } catch {
        return entry.data;
      } finally {
        entry.pending = null;
      }
    })();
    cityCache.set(key, entry);

    return entry.pending;
  }

  async function searchCities(query) {
    const q = String(query || '').trim();
    if (q.length < 2) return [];
    try {
      const wgUrl = `https://www.windguru.net/int/iapi.php?q=search_spots&search=${encodeURIComponent(q)}`;
      const wgRes = await fetchJson(wgUrl, { Referer: 'https://www.windguru.cz/' }).catch(() => null);
      if (Array.isArray(wgRes?.spots) && wgRes.spots.length > 0) {
        return wgRes.spots.slice(0, 8).map((s) => ({
          id: `wg-${s.id_spot}`,
          idSpot: String(s.id_spot),
          name: String(s.spotname || ''),
          country: String(s.country || ''),
          admin1: s.nickname ? `Windguru · ${s.nickname}` : 'Windguru',
          lat: null,
          lon: null,
          timezone: null,
        }));
      }

      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=es&format=json`;
      const res = await fetchJson(url);
      if (!res || !Array.isArray(res.results)) return [];
      return res.results.map((r) => ({
        id: r.id,
        name: r.name,
        country: r.country || '',
        admin1: r.admin1 || '',
        lat: r.latitude,
        lon: r.longitude,
        timezone: r.timezone || null,
      }));
    } catch {
      return [];
    }
  }

  function getCachedWeather() {
    return cached;
  }

  return { getWeather, getCachedWeather, getWeatherForCity, searchCities };
}

module.exports = {
  mapWmoToWeather,
  mapWindguruToWeather,
  formatOpenMeteoResponse,
  formatWindguruResponse,
  createWeatherService,
};
