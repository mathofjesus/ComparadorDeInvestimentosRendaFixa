import { copyFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";

const projectRoot = process.cwd();
const publicDir = path.join(projectRoot, "public");
const assetsDir = path.join(projectRoot, "dist", "assets");
const webScript = path.join(projectRoot, "dist", "web", "app.js");

await mkdir(assetsDir, { recursive: true });

for (const entry of await readdir(publicDir, { withFileTypes: true })) {
  if (entry.isFile()) {
    await copyFile(path.join(publicDir, entry.name), path.join(assetsDir, entry.name));
  }
}

await copyFile(webScript, path.join(assetsDir, "app.js"));
console.log(`Static assets prepared in ${assetsDir}`);
