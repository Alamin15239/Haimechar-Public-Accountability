"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

// User-visible surfaces must say Jonosartho/জনস্বার্থ only. Internal
// identifiers (production domains, cookie/storage names, DB roles) are
// deliberate exceptions and are stripped before checking.
const IDENTIFIER = /haimechar[-_.][a-z0-9\-_.]*|haimechar(?=\.vercel\.app|\.workers\.dev)/gi;
const SURFACES = [
  "index.html", "account.html", "privacy.html", "404.html",
  "admin/index.html", "site.webmanifest",
  "api/_lib/citizen-email.js", "admin/api/report-update.js",
  "README.md",
];
for (const file of SURFACES) {
  test(`${file} has no Haimechar/Haimchar/হাইমচর brand text`, () => {
    const text = read(file).replace(IDENTIFIER, "");
    assert.doesNotMatch(text, /haimechar|haimchar|হাইমচর/i);
  });
}
test("homepage and manifest carry the Jonosartho name", () => {
  assert.match(read("index.html"), /জনস্বার্থ/);
  assert.match(read("site.webmanifest"), /জনস্বার্থ/);
});
