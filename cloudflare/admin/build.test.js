"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { buildAdminSite } = require("./build");

test("admin asset build is allowlisted and generates the full-featured UI mode flag", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "haimechar-admin-"));
  try {
    const source = path.join(root, "admin");
    await fs.mkdir(path.join(source, "api"), { recursive: true });
    for (const name of ["index.html", "admin.js", "admin.css", "robots.txt"]) {
      await fs.writeFile(path.join(source, name), "admin:" + name);
    }
    await fs.writeFile(path.join(source, "api", "private.js"), "server-only");
    const result = await buildAdminSite({ root });
    const names = (await fs.readdir(result.output)).sort();
    assert.deepEqual(names, ["admin.css", "admin.js", "index.html", "netlify-admin-mode.js", "robots.txt"]);
    assert.equal(await fs.readFile(path.join(result.output, "netlify-admin-mode.js"), "utf8"), "window.HAIMECHAR_NETLIFY_ADMIN=false;\n");
    assert.equal(await fs.stat(path.join(result.output, "api")).catch(() => null), null);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
