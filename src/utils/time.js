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

function currentHourInTimezone(timezone, date = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    hourCycle: "h23"
  });

  return Number(formatter.format(date));
}

function msUntilDailyTime({ hour, minute = 0 }, timezone, date = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
    hourCycle: "h23"
  });
  const parts = formatter.formatToParts(date);
  const partValue = (type) => Number(parts.find((part) => part.type === type).value);
  const secondsNow = partValue("hour") * 3600 + partValue("minute") * 60 + partValue("second");
  const secondsTarget = hour * 3600 + minute * 60;
  let secondsUntil = secondsTarget - secondsNow;

  if (secondsUntil <= 0) {
    secondsUntil += 24 * 3600;
  }

  return secondsUntil * 1000;
}

function isHourWithinWindow(hour, start, end) {
  if (![hour, start, end].every(Number.isInteger)) {
    return true;
  }

  if (start === end) {
    return true;
  }

  if (start < end) {
    return hour >= start && hour < end;
  }

  return hour >= start || hour < end;
}

module.exports = {
  sleep,
  minutesToMs,
  isoNow,
  dateKey,
  weekKey,
  minutesSince,
  currentHourInTimezone,
  msUntilDailyTime,
  isHourWithinWindow
};
