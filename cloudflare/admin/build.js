"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const ADMIN_FILES = Object.freeze(["index.html", "admin.js", "admin.css", "robots.txt"]);

async function buildAdminSite({ root = process.cwd(), output = path.join(root, "dist", "cloudflare-admin") } = {}) {
  const source = path.resolve(root, "admin");
  const destination = path.resolve(output);
  if (destination === source || destination.startsWith(source + path.sep)) {
    throw new Error("Cloudflare admin output must be outside the admin source directory");
  }

  await fs.rm(destination, { recursive: true, force: true });
  await fs.mkdir(destination, { recursive: true });
  const copied = [];
  for (const name of ADMIN_FILES) {
    const from = path.join(source, name);
    const stat = await fs.stat(from).catch(() => null);
    if (!stat || !stat.isFile()) {
      if (name === "index.html" || name === "admin.js" || name === "admin.css") {
        throw new Error("Required admin asset is missing: " + name);
      }
      continue;
    }
    await fs.copyFile(from, path.join(destination, name));
    copied.push(name);
  }

  for (const forbidden of ["api", "netlify", "scripts", "tests"]) {
    if (await fs.stat(path.join(destination, forbidden)).catch(() => null)) {
      throw new Error("Server-side admin material entered the static bundle: " + forbidden);
    }
  }
  return { output: destination, copied };
}

if (require.main === module) {
  buildAdminSite().then(result => {
    process.stdout.write("Built isolated Cloudflare admin assets: " + result.copied.length + " files.\\n");
  }).catch(error => {
    process.stderr.write("Cloudflare admin build failed: " + error.message + "\\n");
    process.exitCode = 1;
  });
}

module.exports = { ADMIN_FILES, buildAdminSite };
