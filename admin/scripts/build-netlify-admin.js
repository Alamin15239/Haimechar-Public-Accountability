"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const ADMIN_FILES = Object.freeze(["index.html", "admin.css", "admin.js"]);

async function buildAdmin(root = path.resolve(__dirname, "..")) {
  const output = path.join(root, "dist", "netlify-admin");
  await fs.rm(output, { recursive: true, force: true });
  await fs.mkdir(output, { recursive: true });

  for (const name of ADMIN_FILES) {
    const source = path.join(root, name);
    const stat = await fs.stat(source);
    if (!stat.isFile()) throw new Error(`Admin asset is not a regular file: ${name}`);
    await fs.copyFile(source, path.join(output, name));
  }
  const modeFlag = "window.HAIMECHAR_NETLIFY_ADMIN=true;\\n";
  await fs.writeFile(path.join(output, "netlify-admin-mode.js"), modeFlag, { mode: 0o644 });
  return { output, files: [...ADMIN_FILES, "netlify-admin-mode.js"] };
}

if (require.main === module) {
  buildAdmin().then(({ output, files }) => {
    process.stdout.write(`Built isolated admin site at ${output} (${files.length} files)\\n`);
  }).catch((error) => {
    process.stderr.write(`Admin Netlify build failed: ${error.message}\\n`);
    process.exitCode = 1;
  });
}

module.exports = { ADMIN_FILES, buildAdmin };
