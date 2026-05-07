function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function minutesToMs(minutes) {
  return minutes * 60 * 1000;
}

function isoNow() {
  return new Date().toISOString();
}

function dateKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function weekKey(date = new Date()) {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = target.getUTCDay() || 7;

  target.setUTCDate(target.getUTCDate() + 4 - day);

  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((target - yearStart) / 86400000) + 1) / 7);

  return `${target.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function minutesSince(isoString) {
  if (!isoString) {
    return Number.POSITIVE_INFINITY;
  }

  return Math.floor((Date.now() - new Date(isoString).getTime()) / 60000);
}

module.exports = {
  sleep,
  minutesToMs,
  isoNow,
  dateKey,
  weekKey,
  minutesSince
};
