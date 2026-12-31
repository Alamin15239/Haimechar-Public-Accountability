const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const geo = require("../geography-data.js");
const { validateReportPayload } = require("../api/_lib/report-validation");

test("geography data: 8 divisions, 64 districts, bilingual, unique slugs per division", () => {
  assert.equal(geo.DIVISIONS.length, 8);
  assert.equal(geo.DIVISIONS.reduce((n, d) => n + d.districts.length, 0), 64);
  for (const d of geo.DIVISIONS) {
    assert.ok(d.en && /[\u0980-\u09FF]/.test(d.bn), d.slug);
    assert.equal(new Set(d.districts.map((x) => x.slug)).size, d.districts.length);
    for (const x of d.districts) assert.ok(x.en && /[\u0980-\u09FF]/.test(x.bn), x.slug);
  }
  // Haimchar's district remains available under Chattogram.
  assert.equal(geo.district("chattogram", "chandpur").bn, "চাঁদপুর");
  assert.equal(geo.label("dhaka", "dhaka", "en"), "Dhaka, Dhaka");
});

test("geography copies are identical across deployments", () => {
  const a = read("geography-data.js");
  assert.equal(read("api/_lib/geography-data.js"), a);
  assert.equal(read("admin/geography-data.js"), a);
});

test("server validation accepts valid pair, rejects mismatched or half pair", () => {
  const base = { category: "roads", title: "Road work stopped halfway", description: "x".repeat(40) };
  assert.ok(validateReportPayload({ ...base, division: "chattogram", district: "chandpur", upazilaArea: "হাইমচর" }).value);
  assert.ok(validateReportPayload(base).value, "geography optional for legacy clients");
  assert.match(validateReportPayload({ ...base, division: "dhaka", district: "chandpur" }).error, /division and district/);
  assert.match(validateReportPayload({ ...base, division: "dhaka" }).error, /division and district/);
  assert.match(validateReportPayload({ ...base, upazilaArea: "x".repeat(121) }).error, /length/);
});

test("migration 014 is additive, nullable, keeps publication gates", () => {
  const sql = read("db/migrations/014_report_geography.sql");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS division/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS district/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS upazila_area/);
  assert.doesNotMatch(sql, /(division|district|upazila_area) text NOT NULL|DROP TABLE|DELETE FROM/);
  assert.match(sql, /public_approved_at IS NOT NULL/);
  assert.match(sql, /verification_status = 'verified'/);
  assert.match(sql, /PREPARED ONLY/);
});

test("new reports use JS- prefix; rebrand copy is national", () => {
  assert.match(read("api/reports.js"), /"JS-"/);
  const index = read("index.html");
  assert.match(index, /জনস্বার্থ/);
  assert.match(index, /সারা বাংলাদেশ/);
  assert.doesNotMatch(index, /হাইমচর|HAIMCHAR|Haimechar Public/);
  assert.match(index, /id="f-division"/);
  assert.match(index, /id="filter-district"/);
  assert.match(read("assets/logo.svg"), /Jonosartho/);
  assert.doesNotMatch(read("assets/logo.svg"), /Haimechar/);
});
