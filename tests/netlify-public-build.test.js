const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { PUBLIC_FILES, buildPublicSite } = require("../scripts/build-netlify-public");

test("public build copies only the explicit static allowlist", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "haimchar-netlify-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  for (const file of PUBLIC_FILES) {
    await fs.writeFile(path.join(root, file), `fixture:${file}`);
  }
  await fs.mkdir(path.join(root, "admin"), { recursive: true });
  await fs.writeFile(path.join(root, "admin", "index.html"), "private admin");
  await fs.mkdir(path.join(root, "api"), { recursive: true });
  await fs.writeFile(path.join(root, "api", "health.js"), "private API");

  const { output, files } = await buildPublicSite(root);
  const actual = (await fs.readdir(output)).sort();

  assert.deepEqual(actual, [...PUBLIC_FILES, "_headers"].sort());
  assert.deepEqual([...files].sort(), [...PUBLIC_FILES, "_headers"].sort());
  await assert.rejects(fs.access(path.join(output, "admin")));
  await assert.rejects(fs.access(path.join(output, "api")));
  assert.match(await fs.readFile(path.join(output, "_headers"), "utf8"), /Content-Security-Policy/);
  assert.match(await fs.readFile(path.join(output, "_headers"), "utf8"), /X-Frame-Options: DENY/);
});

test("public build fails closed when an allowlisted asset is missing", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "haimchar-netlify-missing-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, PUBLIC_FILES[0]), "index");
  await assert.rejects(buildPublicSite(root));
});
