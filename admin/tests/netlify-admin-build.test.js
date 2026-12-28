"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { ADMIN_FILES, buildAdmin } = require("../scripts/build-netlify-admin");

test("admin static build publishes only the explicit UI allowlist plus Netlify mode flag", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "haimechar-admin-build-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const file of ADMIN_FILES) await fs.writeFile(path.join(root, file), "fixture");
  await fs.mkdir(path.join(root, "api"), { recursive: true });
  await fs.writeFile(path.join(root, "api", "auth.js"), "private handler");
  await fs.mkdir(path.join(root, "netlify", "functions"), { recursive: true });
  await fs.writeFile(path.join(root, "netlify", "functions", "secret.js"), "function source");

  const { output, files } = await buildAdmin(root);
  assert.deepEqual((await fs.readdir(output)).sort(), [...ADMIN_FILES, "netlify-admin-mode.js"].sort());
  assert.deepEqual([...files].sort(), [...ADMIN_FILES, "netlify-admin-mode.js"].sort());
  assert.match(await fs.readFile(path.join(output, "netlify-admin-mode.js"), "utf8"), /HAIMECHAR_NETLIFY_ADMIN=true/);
  await assert.rejects(fs.access(path.join(output, "api")));
  await assert.rejects(fs.access(path.join(output, "netlify")));
});

test("admin static build fails closed if an expected UI asset is missing", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "haimechar-admin-missing-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, ADMIN_FILES[0]), "index");
  await assert.rejects(buildAdmin(root));
});
