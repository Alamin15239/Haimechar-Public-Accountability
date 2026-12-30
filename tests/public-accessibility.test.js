"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const index = read("index.html");
const styles = read("styles.css");
const script = read("script.js");
const account = read("account.html");
const accountCss = read("account.css");
const accountJs = read("account.js");
const privacy = read("privacy.html");

test("every public page has a skip link to a focusable main landmark", () => {
  for (const page of [index, account, privacy]) {
    assert.match(page, /class="skip" href="#main"/);
    assert.match(page, /<main[^>]*id="main"[^>]*tabindex="-1"/);
  }
  assert.match(index, /<header[\s>]/);
  assert.match(index, /<nav id="primary-navigation" aria-label=/);
  assert.match(index, /<footer>/);
});

test("language switch is two labelled toggle buttons, not an ambiguous single button", () => {
  assert.match(index, /id="language-bn"[^>]*lang="bn"[^>]*aria-pressed="true">বাংলা</);
  assert.match(index, /id="language-en"[^>]*lang="en"[^>]*aria-pressed="false">English</);
  assert.match(script, /setAttribute\("aria-pressed"/);
  assert.match(script, /document\.documentElement\.lang = next/);
});

test("plain-language steps explain reporting and what happens next in both languages", () => {
  assert.match(index, /How to report, in simple steps/);
  assert.match(index, /What happens after you submit/);
  const howTo = index.slice(index.indexOf('class="how-to"'), index.indexOf('class="privacy-card"'));
  const items = howTo.match(/<li data-bn="[^"]+" data-en="[^"]+">/g) || [];
  assert.ok(items.length >= 8, "steps + after-submit points are bilingual");
  assert.match(howTo, /receipt number/);
  assert.match(howTo, /does not mean it will be published/);
});

test("form errors get a focusable summary with links, and status is announced", () => {
  assert.match(index, /id="error-summary" tabindex="-1" aria-labelledby="error-summary-heading"/);
  assert.match(index, /id="form-status" role="status" aria-live="polite"/);
  assert.match(script, /error-summary-list/);
  assert.match(script, /summary\.focus\(\)/);
  // Language switching must not steal focus by re-rendering errors.
  assert.match(script, /renderErrors\(intake\.validateReportForm\(readForm\(\)\), \{ focus: false \}\)/);
  // Incident-date validation errors must reach the date field's error slot.
  assert.match(script, /errors\.date = errors\.incidentDate/);
});

test("form controls carry instructions, autocomplete and input modes", () => {
  assert.match(index, /id="f-category"[^>]*aria-describedby="f-category-error"/);
  assert.match(index, /id="f-title"[^>]*aria-describedby="f-title-help f-title-error"/);
  assert.match(index, /id="f-title-help" data-bn="[^"]+" data-en="[^"]+"/);
  assert.match(index, /id="f-name"[^>]*autocomplete="name"/);
  assert.match(index, /id="f-email"[^>]*inputmode="email"[^>]*autocomplete="email"/);
  assert.match(index, /id="f-phone"[^>]*inputmode="tel"[^>]*autocomplete="tel"/);
  assert.match(index, /Fields marked \* are required/);
  assert.match(script, /dateInput\.max =/);
});

test("evidence upload is keyboard-visible and announced", () => {
  // Input precedes its label so :focus-visible can outline the visible button.
  assert.ok(index.indexOf('id="evidence-input"') < index.indexOf('class="button evidence-choose"'));
  assert.match(styles, /#evidence-input:focus-visible\+\.evidence-choose\{outline:3px/);
  assert.match(index, /id="evidence-input"[^>]*aria-describedby="evidence-types evidence-warning evidence-meta"/);
  assert.match(index, /id="evidence-list" aria-live="polite"/);
});

test("decorative artwork and icons are hidden from assistive technology", () => {
  assert.match(index, /<div class="hero-art" aria-hidden="true">/);
  assert.doesNotMatch(index, /role="img" aria-label="Abstract/);
  assert.match(index, /class="empty-icon" aria-hidden="true"/);
});

test("stylesheet keeps AA text sizes, targets, focus, forced colors and reflow", () => {
  assert.match(styles, /body\{font-size:17px/);
  assert.match(styles, /\.form-note\{font-size:14px/);
  assert.match(styles, /input:not\(\[type=checkbox\]\),\.report-form textarea,\.report-form select\{font-size:16px/);
  assert.match(styles, /\.button,\.nav-cta\{min-height:52px/);
  assert.match(styles, /\.lang\{min-width:52px;min-height:48px/);
  assert.match(styles, /\.faq-list summary\{font-size:16\.5px;min-height:52px/);
  assert.match(styles, /:focus-visible\{outline:3px solid #b4531f/);
  assert.match(styles, /@media\(forced-colors:active\)/);
  assert.match(styles, /@media\(max-width:380px\)/);
  assert.match(styles, /prefers-reduced-motion:reduce/);
});

test("account page: tab pattern, required in text, Bengali help, heading order", () => {
  assert.match(account, /role="tablist"/);
  assert.equal((account.match(/role="tab"/g) || []).length, 4);
  assert.match(account, /aria-selected="true"/);
  assert.match(accountJs, /ArrowRight/);
  assert.match(accountJs, /aria-selected/);
  assert.match(account, /Email \(required\)/);
  assert.match(account, /lang="bn"/);
  assert.equal((account.match(/<h1>/g) || []).length, 1, "one h1");
  assert.match(accountCss, /:focus-visible\{outline:3px/);
  assert.match(accountCss, /@media\(forced-colors:active\)/);
});

test("privacy page: plain summary both languages, one h1, contents links resolve", () => {
  assert.match(privacy, /In short \(plain language\)/);
  assert.match(privacy, /সংক্ষেপে \(সহজ ভাষায়\)/);
  assert.equal((privacy.match(/<h1>/g) || []).length, 1, "one h1");
  assert.match(privacy, /cannot guarantee anonymity/);
  const ids = new Set([...privacy.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  for (const [, anchor] of privacy.matchAll(/href="#([^"]+)"/g)) {
    assert.ok(ids.has(anchor), "#" + anchor);
  }
});
