"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const root = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

test("vendored libraries are pinned, licensed, and hash-recorded", () => {
  const readme = read("assets/vendor/README.md");
  for (const [file, version] of [["three.module.min.js", "0.160.0"], ["motion.min.js", "15.0.4"]]) {
    const buf = fs.readFileSync(path.join(root, "assets/vendor", file));
    assert.ok(buf.length > 100000, file + " present");
    const hash = crypto.createHash("sha256").update(buf).digest("hex");
    assert.ok(readme.includes(hash), file + " hash recorded");
    assert.ok(readme.includes(version), file + " version recorded");
  }
  assert.match(read("assets/vendor/three.LICENSE"), /MIT/);
  assert.match(read("assets/vendor/motion.LICENSE.md"), /MIT/);
});

test("no external script origins; CSP stays self-only for scripts", () => {
  for (const page of ["index.html", "account.html"]) {
    for (const m of read(page).matchAll(/<script[^>]+src="([^"]+)"/g)) {
      assert.ok(m[1].startsWith("/"), page + " script is same-origin: " + m[1]);
    }
  }
  const csp = JSON.parse(read("vercel.json")).headers[0].headers
    .find((h) => h.key === "Content-Security-Policy").value;
  assert.match(csp, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.doesNotMatch(csp, /unsafe-eval/);
});

test("hero guards: reduced motion, save-data, weak device, WebGL, pause, dispose", () => {
  const js = read("hero-three.js");
  for (const needle of ["prefers-reduced-motion", "forced-colors", "saveData",
    "deviceMemory", "hardwareConcurrency", "webgl", "requestIdleCallback",
    "IntersectionObserver", "visibilitychange", "pagehide", "dispose",
    "setPixelRatio", "aria-hidden", "import(\"/assets/vendor/three.module.min.js\")"]) {
    assert.ok(js.includes(needle), "hero guard: " + needle);
  }
  /* CSS art fallback remains in markup underneath the canvas. */
  assert.match(read("index.html"), /class="art-card"/);
  assert.match(read("styles.css"), /\.hero-canvas\{[^}]*pointer-events:none/);
});

test("motion animations never hide content by default", () => {
  const js = read("motion-animations.js");
  assert.match(js, /prefers-reduced-motion/);
  assert.match(js, /saveData/);
  /* Initial opacity is set from JS only for below-fold elements. */
  assert.match(js, /getBoundingClientRect\(\)\.top < window\.innerHeight/);
  for (const css of ["styles.css", "account.css"]) {
    assert.doesNotMatch(read(css), /\.section-head\{[^}]*opacity:0/);
  }
  /* Errors/status/focus are never animation targets. */
  assert.doesNotMatch(js, /\.form-alert|\.error-summary|\.field-error|\.status/);
});

test("admin stays library-free with reduced-motion-safe CSS entrance", () => {
  assert.doesNotMatch(read("admin/index.html"), /three|motion/);
  const css = read("admin/admin.css");
  assert.match(css, /@keyframes admin-rise/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.queue,\.detail,\.stats article,\.login-card\{animation:none\}/);
});
