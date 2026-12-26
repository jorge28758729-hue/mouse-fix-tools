const test = require('node:test');
const assert = require('node:assert/strict');

const { mapWmoToWeather, formatOpenMeteoResponse } = require('../lib/weather-service');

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
