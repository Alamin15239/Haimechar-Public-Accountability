"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { SITE_IDS, buildNetlifySite } = require("../scripts/build-netlify-site");
const { PUBLIC_FILES } = require("../scripts/build-netlify-public");
const { ADMIN_FILES } = require("../admin/scripts/build-netlify-admin");

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "haimechar-netlify-site-"));
  for (const file of PUBLIC_FILES) await fs.writeFile(path.join(root, file), `public:${file}`);
  await fs.mkdir(path.join(root, "netlify", "functions"), { recursive: true });
  await fs.writeFile(path.join(root, "netlify", "functions", "public-reports.js"), "exports.handler = async () => ({statusCode:200});");
  await fs.writeFile(path.join(root, "netlify", "functions", "health.js"), "exports.handler = async () => ({statusCode:200});");
  const adminRoot = path.join(root, "admin");
  await fs.mkdir(adminRoot, { recursive: true });
  for (const file of ADMIN_FILES) await fs.writeFile(path.join(adminRoot, file), `admin:${file}`);
  await fs.mkdir(path.join(adminRoot, "netlify", "functions", "_lib"), { recursive: true });
  for (const file of ["auth-login.js", "auth-session.js", "auth-logout.js", "reports.js", "report-detail.js", "report-update.js"]) {
    await fs.writeFile(path.join(adminRoot, "netlify", "functions", file), "exports.handler = async () => ({statusCode:200});");
  }
  await fs.writeFile(path.join(adminRoot, "netlify", "functions", "_lib", "adapter.js"), "module.exports = {};");
  return root;
}

test("public SITE_ID builds only public static assets and public functions", async (t) => {
  const root = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const result = await buildNetlifySite({ root, siteId: SITE_IDS.public });
  assert.equal(result.kind, "public");
  assert.deepEqual((await fs.readdir(result.publish)).sort(), [...PUBLIC_FILES, "_headers"].sort());
  assert.deepEqual((await fs.readdir(result.functions)).sort(), ["health.js", "public-reports.js"]);
  await assert.rejects(fs.access(path.join(result.publish, "index.html")).then(async () => {
    assert.equal((await fs.readFile(path.join(result.publish, "index.html"), "utf8")).startsWith("public:"), true);
  }));
});

test("admin SITE_ID builds only private admin assets and admin functions", async (t) => {
  const root = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const result = await buildNetlifySite({ root, siteId: SITE_IDS.admin });
  assert.equal(result.kind, "admin");
  assert.deepEqual((await fs.readdir(result.publish)).sort(), [...ADMIN_FILES, "netlify-admin-mode.js", "_headers"].sort());
  assert.deepEqual((await fs.readdir(result.functions)).sort(), ["_lib", "auth-login.js", "auth-logout.js", "auth-session.js", "report-detail.js", "report-update.js", "reports.js"]);
  assert.match(await fs.readFile(path.join(result.publish, "_headers"), "utf8"), /noindex/);
  assert.match(await fs.readFile(path.join(result.publish, "netlify-admin-mode.js"), "utf8"), /HAIMECHAR_NETLIFY_ADMIN=true/);
  assert.equal((await fs.readFile(path.join(result.publish, "index.html"), "utf8")).startsWith("admin:"), true);
});

test("unknown SITE_ID fails closed without creating publish output", async (t) => {
  const root = await fixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await assert.rejects(buildNetlifySite({ root, siteId: "unknown-site-id" }), /Unrecognized Netlify SITE_ID/);
  await assert.rejects(fs.access(path.join(root, "dist", "netlify-site")));
});
