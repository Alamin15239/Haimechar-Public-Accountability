// Binary assets (PNG icons, favicon.ico, OG image) are stored in git as
// base64 text ("<name>.b64") because the GitHub connector used to push this
// repo only transports UTF-8 text and would corrupt raw binaries.
// This script decodes every *.b64 file beside its target. It runs as the
// Vercel build command for the public project; run it manually after a
// fresh clone for local serving:  node scripts/materialize-binary-assets.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const scanDirs = [root, path.join(root, "assets"), path.join(root, "admin")];
let count = 0;
for (const dir of scanDirs) {
  if (!fs.existsSync(dir)) continue;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".b64")) continue;
    const source = path.join(dir, entry.name);
    const target = source.slice(0, -".b64".length);
    const encoded = fs.readFileSync(source, "utf8").replace(/\s+/g, "");
    fs.writeFileSync(target, Buffer.from(encoded, "base64"));
    count += 1;
    console.log("materialized", path.relative(root, target));
  }
}
console.log(`materialized ${count} binary asset(s)`);
if (count === 0) process.exit(1);
