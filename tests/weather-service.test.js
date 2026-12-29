const test = require('node:test');
const assert = require('node:assert/strict');

const {
  mapWmoToWeather,
  formatOpenMeteoResponse,
  formatWindguruResponse,
  createWeatherService,
} = require('../lib/weather-service');

test('mapWmoToWeather maps WMO codes to emoji and Spanish description', () => {
  assert.deepEqual(mapWmoToWeather(0, 1), { emoji: '☀️', label: 'Despejado' });
  assert.deepEqual(mapWmoToWeather(0, 0), { emoji: '🌙', label: 'Despejado' });
  assert.deepEqual(mapWmoToWeather(63, 1), { emoji: '🌧️', label: 'Lluvia' });
  assert.deepEqual(mapWmoToWeather(95, 1), { emoji: '⛈️', label: 'Tormenta' });
});

test('formatOpenMeteoResponse builds current weather and up to 10-day forecast', () => {
  const sample = {
    current: { temperature_2m: 26.4, weather_code: 1, is_day: 1 },
    daily: {
      time: Array.from({ length: 10 }, (_, i) => `2026-12-${String(24 + i).padStart(2, '0')}`),
      weather_code: Array(10).fill(2),
      temperature_2m_max: Array(10).fill(30.2),
      temperature_2m_min: Array(10).fill(18.6),
      precipitation_probability_max: Array(10).fill(20),
    },
  };
  const res = formatOpenMeteoResponse(sample, 'Santa Fe');
  assert.equal(res.city, 'Santa Fe');
  assert.equal(res.current.temp, 26);
  assert.equal(res.current.emoji, '🌤️');
  assert.equal(res.daily.length, 10);
  assert.equal(res.daily[0].tempMax, 30);
  assert.equal(res.daily[0].tempMin, 19);
  assert.equal(res.daily[0].precipProb, 20);
});

test('formatOpenMeteoResponse includes timezone, utcOffsetSeconds, and hourly entries', () => {
  const sample = {
    timezone: 'America/Argentina/Buenos_Aires',
    utc_offset_seconds: -10800,
    current: {
      temperature_2m: 24.4,
      weather_code: 1,
      is_day: 1,
      wind_speed_10m: 14.6,
      relative_humidity_2m: 62.3,
    },
    hourly: {
      time: ['2026-12-29T12:00', '2026-12-29T15:00'],
      temperature_2m: [25.1, 27.6],
      weather_code: [0, 2],
      precipitation_probability: [0, 15],
    },
    daily: {
      time: ['2026-12-29'],
      weather_code: [1],
      temperature_2m_max: [28.2],
      temperature_2m_min: [18.4],
      precipitation_probability_max: [15],
    },
  };
  const formatted = formatOpenMeteoResponse(sample, 'Buenos Aires');
  assert.equal(formatted.timezone, 'America/Argentina/Buenos_Aires');
  assert.equal(formatted.utcOffsetSeconds, -10800);
  assert.equal(formatted.current.windSpeed, 15);
  assert.equal(formatted.current.humidity, 62);
  assert.equal(formatted.daily[0].hourly.length, 2);
});

test('formatWindguruResponse converts Windguru GFS JSON into current + hourly + daily', () => {
  const sample = {
    lat: -34.6,
    lon: -58.38,
    fcst: {
      initstamp: 1798545600,
      model_name: 'GFS 13 km',
      hours: [0, 3, 6],
      TMP: [24.2, 27.6, 22.1],
      WINDSPD: [10, 12, 8],
      RH: [65, 55, 70],
      APCP1: [0, 0, 1.2],
      TCDC: [10, 40, 85],
      PCPT: ['', '', ''],
    },
  };
  const formatted = formatWindguruResponse(sample, 'Buenos Aires', -3);
  assert.equal(formatted.city, 'Buenos Aires');
  assert.equal(formatted.source, 'windguru');
  assert.ok(formatted.daily.length >= 1);
  assert.equal(formatted.daily[0].hourly.length, 3);
  assert.equal(formatted.daily[0].tempMax, 28);
  assert.equal(formatted.daily[0].tempMin, 22);
});

test('createWeatherService exposes searchCities and getWeatherForCity', async () => {
  const service = createWeatherService();
  assert.equal(typeof service.searchCities, 'function');
  assert.equal(typeof service.getWeatherForCity, 'function');
  assert.deepEqual(await service.searchCities(''), []);
  assert.deepEqual(await service.searchCities('a'), []);
});
