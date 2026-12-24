const test = require('node:test');
const assert = require('node:assert/strict');

const { shouldTriggerReminder, formatTimerMs } = require('../lib/clock-tools');

test('shouldTriggerReminder fires once per day when HH:MM matches and reminder is enabled', () => {
  const now = new Date(2026, 11, 24, 10, 30, 5);
  const r = { id: '1', time: '10:30', text: 'Ir al odontólogo', enabled: true, lastFiredDate: '' };

  assert.equal(shouldTriggerReminder(r, now), true);

  // Already fired today
  const firedToday = { ...r, lastFiredDate: '2026-12-24' };
  assert.equal(shouldTriggerReminder(firedToday, now), false);

  // Disabled
  const disabled = { ...r, enabled: false };
  assert.equal(shouldTriggerReminder(disabled, now), false);

  // Different minute
  const later = new Date(2026, 11, 24, 10, 31, 0);
  assert.equal(shouldTriggerReminder(r, later), false);
});

test('formatTimerMs formats milliseconds into MM:SS or HH:MM:SS', () => {
  assert.equal(formatTimerMs(0), '00:00');
  assert.equal(formatTimerMs(65000), '01:05');
  assert.equal(formatTimerMs(3661000), '01:01:01');
});
