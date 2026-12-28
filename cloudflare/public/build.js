"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const PUBLIC_FILES = Object.freeze([
  "index.html",
  "404.html",
  "privacy.html",
  "robots.txt",
  "sitemap.xml",
  "styles.css",
  "script.js"
]);

async function buildPublicSite({ root = process.cwd(), output = path.join(root, "dist", "cloudflare-public") } = {}) {
  const source = path.resolve(root);
  const destination = path.resolve(output);
  if (destination === source || destination.startsWith(source + path.sep) === false) {
    throw new Error("Cloudflare public output must be a child of the repository root");
  }

  await fs.rm(destination, { recursive: true, force: true });
  await fs.mkdir(destination, { recursive: true });

  const copied = [];
  for (const name of PUBLIC_FILES) {
    const from = path.join(source, name);
    const to = path.join(destination, name);
    const stat = await fs.stat(from).catch(() => null);
    if (!stat || !stat.isFile()) {
      if (name === "index.html" || name === "script.js" || name === "styles.css") {
        throw new Error("Required public asset is missing: " + name);
      }
      continue;
    }
    await fs.copyFile(from, to);
    copied.push(name);
  }

  const forbidden = ["admin", "api", "netlify", "cloudflare", "db", "scripts", "tests"];
  for (const name of forbidden) {
    if (await fs.stat(path.join(destination, name)).catch(() => null)) {
      throw new Error("Private or server-side material entered the public asset bundle: " + name);
    }
  }
  return { output: destination, copied };
}

if (require.main === module) {
  buildPublicSite().then(result => {
    process.stdout.write("Built isolated Cloudflare public assets: " + result.copied.length + " files.\\n");
  }).catch(error => {
    process.stderr.write("Cloudflare public build failed: " + error.message + "\\n");
    process.exitCode = 1;
  });
}

module.exports = { PUBLIC_FILES, buildPublicSite };
