"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const exists = (file) => fs.existsSync(path.join(root, file));
// Binaries live in git as base64 ("<name>.b64") and are materialized at
// build time by scripts/materialize-binary-assets.mjs; accept either form.
const binary = (file) => exists(file)
  ? fs.readFileSync(path.join(root, file))
  : Buffer.from(read(file + ".b64").replace(/\s+/g, ""), "base64");
const existsOrB64 = (file) => exists(file) || exists(file + ".b64");

// River-ribbon H mark: two stems, amber channel crossbar, amber sun.
// Admin ships separately, so it carries its own copies under admin/.
const assets = [
  "assets/logo.svg", "assets/logo-mono.svg", "assets/favicon.svg",
  "assets/icon-192.png", "assets/icon-512.png", "assets/icon-maskable-512.png",
  "assets/apple-touch-icon.png", "assets/favicon-32.png", "assets/favicon-16.png",
  "assets/og-image.png", "favicon.ico", "site.webmanifest",
  "admin/logo.svg", "admin/favicon.svg", "admin/apple-touch-icon.png", "admin/favicon.ico",
];

test("logo assets exist and are non-trivial", () => {
  for (const file of assets) {
    assert.ok(existsOrB64(file), file);
    const size = exists(file) ? fs.statSync(path.join(root, file)).size : binary(file).length;
    assert.ok(size > 200, file);
  }
});

test("mark geometry and palette, no external references", () => {
  const svg = read("assets/logo.svg");
  assert.match(svg, /viewBox="0 0 64 64"/);
  assert.match(svg, /#0c2b33/);
  assert.match(svg, /#0c4a38/);
  assert.doesNotMatch(svg, /https?:\/\/(?!www\.w3\.org)/);
  assert.doesNotMatch(svg, /<image|<script|@import/);
  assert.equal(read("admin/logo.svg"), svg, "admin copy identical");
  assert.match(read("assets/logo-mono.svg"), /currentColor/);
});

test("PNG icons carry PNG signatures and expected dimensions", () => {
  const dims = {
    "assets/icon-192.png": 192, "assets/icon-512.png": 512,
    "assets/icon-maskable-512.png": 512, "assets/apple-touch-icon.png": 180,
    "assets/favicon-32.png": 32, "assets/favicon-16.png": 16,
  };
  for (const [file, size] of Object.entries(dims)) {
    const buf = binary(file);
    assert.equal(buf.subarray(1, 4).toString(), "PNG", file);
    assert.equal(buf.readUInt32BE(16), size, file);
    assert.equal(buf.readUInt32BE(20), size, file);
  }
  const og = binary("assets/og-image.png");
  assert.equal(og.readUInt32BE(16), 1200);
  assert.equal(og.readUInt32BE(20), 630);
});

test("manifest is valid with maskable icon and brand colors", () => {
  const manifest = JSON.parse(read("site.webmanifest"));
  assert.equal(manifest.theme_color, "#0c2b33");
  assert.ok(manifest.name.includes("Jonosartho"));
  assert.ok(manifest.icons.some((i) => i.purpose === "maskable" && existsOrB64(i.src.slice(1))));
  for (const icon of manifest.icons) assert.ok(existsOrB64(icon.src.slice(1)), icon.src);
});

test("every page links favicon and shows the decorative mark", () => {
  const pages = {
    "index.html": "/assets/logo.svg",
    "account.html": "/assets/logo.svg",
    "privacy.html": "/assets/logo.svg",
    "404.html": "/assets/logo.svg",
    "admin/index.html": "/logo.svg",
  };
  for (const [page, logo] of Object.entries(pages)) {
    const html = read(page);
    assert.match(html, /rel="icon"[^>]*favicon\.svg/, page);
    assert.match(html, /rel="apple-touch-icon"/, page);
    assert.match(html, /name="theme-color" content="#0c2b33"/, page);
    assert.ok(html.includes(`src="${logo}"`), page);
    assert.match(html, /alt="" aria-hidden="true"/, page);
  }
  for (const page of ["index.html", "account.html", "privacy.html", "404.html"]) {
    assert.match(read(page), /rel="manifest" href="\/site\.webmanifest"/, page);
  }
  // Header and footer both carry the mark on the homepage.
  assert.equal(read("index.html").split('src="/assets/logo.svg"').length - 1, 2);
  assert.match(read("index.html"), /property="og:image"[^>]*og-image\.png/);
});

test("binary assets materialize at build time", () => {
  const vercel = JSON.parse(read("vercel.json"));
  assert.equal(vercel.buildCommand, "node scripts/materialize-binary-assets.mjs");
  assert.equal(vercel.outputDirectory, ".");
  assert.ok(exists("scripts/materialize-binary-assets.mjs"));
  for (const file of assets.filter((f) => /\.(png|ico)$/.test(f))) {
    assert.ok(exists(file + ".b64"), file + ".b64");
  }
});
