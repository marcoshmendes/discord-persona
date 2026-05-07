const fs = require("fs/promises");
const path = require("path");

async function ensureDirForFile(filePath) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
}

async function ensureJsonFile(filePath, defaultValue) {
  try {
    await fs.access(filePath);
  } catch (error) {
    await ensureDirForFile(filePath);
    await fs.writeFile(filePath, JSON.stringify(defaultValue, null, 2));
  }
}

async function ensureTextFile(filePath, content = "") {
  try {
    await fs.access(filePath);
  } catch (error) {
    await ensureDirForFile(filePath);
    await fs.writeFile(filePath, content);
  }
}

async function readJson(filePath, defaultValue) {
  await ensureJsonFile(filePath, defaultValue);
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function writeJson(filePath, data) {
  await ensureDirForFile(filePath);
  await fs.writeFile(filePath, JSON.stringify(data, null, 2));
}

async function appendJsonl(filePath, entry) {
  await ensureTextFile(filePath);
  await fs.appendFile(filePath, `${JSON.stringify(entry)}\n`);
}

async function readJsonl(filePath) {
  await ensureTextFile(filePath);
  const raw = await fs.readFile(filePath, "utf8");

  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

module.exports = {
  readJson,
  writeJson,
  appendJsonl,
  readJsonl,
  ensureJsonFile,
  ensureTextFile
};
