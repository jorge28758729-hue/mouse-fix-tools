function getDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getTimeHHMM(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function shouldTriggerReminder(reminder, now = new Date()) {
  if (!reminder || reminder.enabled === false) return false;
  if (!/^\d{2}:\d{2}$/.test(reminder.time || '')) return false;
  const today = getDateKey(now);
  if (reminder.lastFiredDate === today) return false;
  return reminder.time === getTimeHHMM(now);
}

function formatTimerMs(ms) {
  const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

module.exports = {
  getDateKey,
  getTimeHHMM,
  shouldTriggerReminder,
  formatTimerMs,
};
