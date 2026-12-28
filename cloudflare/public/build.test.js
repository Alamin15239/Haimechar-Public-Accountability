"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { buildPublicSite } = require("./build");

test("public asset build copies only the explicit public allowlist", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "haimechar-public-"));
  try {
    for (const name of ["index.html", "404.html", "privacy.html", "robots.txt", "sitemap.xml", "styles.css", "script.js"]) {
      await fs.writeFile(path.join(root, name), name === "index.html" ? "canonical=https://haimechar-public-accountability.vercel.app/" : "public:" + name);
    }
    await fs.mkdir(path.join(root, "admin", "api"), { recursive: true });
    await fs.writeFile(path.join(root, "admin", "api", "secret.js"), "private");
    await fs.mkdir(path.join(root, "api"), { recursive: true });
    await fs.writeFile(path.join(root, "api", "reports.js"), "server");
    const result = await buildPublicSite({ root, canonicalOrigin: "https://public.example" });
    const names = (await fs.readdir(result.output)).sort();
    assert.deepEqual(names, ["404.html", "index.html", "privacy.html", "robots.txt", "script.js", "sitemap.xml", "styles.css"]);
    assert.equal(await fs.stat(path.join(result.output, "admin")).catch(() => null), null);
    assert.equal(await fs.stat(path.join(result.output, "api")).catch(() => null), null);
    assert.equal(await fs.readFile(path.join(result.output, "index.html"), "utf8"), "canonical=https://public.example/");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
