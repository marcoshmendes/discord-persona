const fs = require("fs/promises");
const path = require("path");
const { paths } = require("../config/env");

async function listPersonas() {
  const files = await fs.readdir(paths.personasDir);
  const personas = await Promise.all(
    files
      .filter((file) => file.endsWith(".json"))
      .map(async (file) => {
        const raw = await fs.readFile(path.join(paths.personasDir, file), "utf8");
        return JSON.parse(raw);
      })
  );

  return personas;
}

async function getPersonaByKey(key) {
  const filePath = path.join(paths.personasDir, `${key}.json`);

  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    return null;
  }
}

module.exports = {
  listPersonas,
  getPersonaByKey
};
