function randomBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function weightedChoice(weights) {
  const entries = Object.entries(weights).filter(([, value]) => value > 0);
  const total = entries.reduce((sum, [, value]) => sum + value, 0);

  if (entries.length === 0 || total <= 0) {
    return null;
  }

  let cursor = Math.random() * total;

  for (const [key, value] of entries) {
    cursor -= value;

    if (cursor <= 0) {
      return key;
    }
  }

  return entries[entries.length - 1][0];
}

module.exports = {
  randomBetween,
  weightedChoice
};
