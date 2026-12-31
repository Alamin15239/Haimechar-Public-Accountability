"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

// One coherent design system, duplicated per deployment because the public
// bundle excludes admin/ and the admin bundle ships only admin/ files.
const sheets = {
  "styles.css": read("styles.css"),
  "account.css": read("account.css"),
  "admin/admin.css": read("admin/admin.css"),
  "privacy.html (inline)": read("privacy.html"),
};

const tokens = [
  "--deep:#0c2b33",
  "--green-700:#0f5c46",
  "--green-800:#0c4a38",
  "--mint:#dff2e8",
  "--amber:#b4531f",
  "--amber-dark:#8a3d12",
  "--amber-soft:#fdf3e3",
  "--ink:#17323a",
  "--muted:#43565a",
  "--line:#d9e4dc",
];

test("design tokens are present on both deployments", () => {
  for (const [name, css] of Object.entries(sheets)) {
    for (const token of tokens) {
      assert.ok(css.includes(token), `${name} is missing token ${token}`);
    }
    assert.match(css, /--radius:/, `${name} is missing --radius`);
    assert.match(css, /--shadow:/, `${name} is missing --shadow`);
  }
});

function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4),
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("contrast-critical token pairs meet WCAG AA for normal text", () => {
  const pairs = [
    ["#17323a", "#f8f7f2", "ink on paper"],
    ["#43565a", "#f8f7f2", "muted on paper"],
    ["#43565a", "#ffffff", "muted on white"],
    ["#ffffff", "#0f5c46", "white on green-700 (primary buttons)"],
    ["#ffffff", "#0c4a38", "white on green-800"],
    ["#0c2b33", "#8fd8b8", "deep on mint (hero primary)"],
    ["#8a3d12", "#fdf3e3", "amber-dark on amber-soft (warnings)"],
    ["#8a2420", "#ffffff", "error red on white"],
    ["#c9dbd5", "#0c2530", "footer text on deep"],
    ["#f2c078", "#0c2530", "amber accent on deep"],
    ["#a7d8c9", "#102c3a", "hero eyebrow on navy"],
  ];
  for (const [fg, bg, label] of pairs) {
    assert.ok(contrast(fg, bg) >= 4.5, `${label}: ${contrast(fg, bg).toFixed(2)} < 4.5`);
  }
});

test("focus, reduced-motion and forced-colors rules exist in every sheet", () => {
  for (const [name, css] of Object.entries(sheets)) {
    assert.match(css, /:focus-visible\{[^}]*outline:3px/, `${name}: 3px focus outline`);
    assert.match(css, /@media\(prefers-reduced-motion:reduce\)/, `${name}: reduced motion`);
    assert.match(css, /@media\(forced-colors:active\)/, `${name}: forced colors`);
  }
});

test("no external font or CDN dependency is introduced", () => {
  for (const [name, css] of Object.entries(sheets)) {
    assert.doesNotMatch(css, /@import|url\(\s*['"]?https?:/i, `${name}: external CSS resource`);
    assert.doesNotMatch(css, /fonts\.googleapis|fonts\.gstatic|cdn\./i, `${name}: font CDN`);
  }
});

test("public body text and targets stay at accessibility sizes", () => {
  assert.match(sheets["styles.css"], /body\{font-size:17px/);
  assert.match(sheets["account.css"], /body\{font-size:17px/);
});

test("published reports are always at the top, newest first", () => {
  const html = read("index.html");
  const at = (needle) => {
    const i = html.indexOf(needle);
    assert.ok(i >= 0, `missing ${needle}`);
    return i;
  };
  // Section order: hero, then published reports, then everything else.
  assert.ok(at('class="hero"') < at('id="reports"'));
  for (const id of ["about", "process", "submit"]) {
    assert.ok(at('id="reports"') < at(`id="${id}"`), `#reports before #${id}`);
  }
  assert.ok(at('id="reports"') < at('class="quick-points'));
  // Nav order matches: Reports is the first nav link.
  assert.ok(at('href="#reports"') < at('href="#about"'));
  assert.ok(at('href="#reports"') < at('href="#process"'));
  // Eyebrow numbering is coherent with the new order.
  const numbers = [...html.matchAll(/eyebrow plain">(\d+) \//g)].map((m) => m[1]);
  assert.deepEqual(numbers, ["01", "02", "03", "04", "05", "06"]);
  // API keeps newest published first.
  assert.match(read("api/public-reports.js"), /ORDER BY public_approved_at DESC/);
});
