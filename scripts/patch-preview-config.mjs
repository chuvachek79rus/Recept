import { readFile, writeFile } from "node:fs/promises";

const configPath = "dist/server/wrangler.json";
const config = JSON.parse(await readFile(configPath, "utf8"));

config.previews = {
  ...(config.previews ?? {}),
  ai: {
    ...(config.previews?.ai ?? {}),
    binding: "AI",
  },
};

await writeFile(configPath, JSON.stringify(config, null, 2) + "\n");
console.log("Added Workers AI preview binding to", configPath);
