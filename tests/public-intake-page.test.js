"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { inspectEvidence } = require("../api/_lib/evidence-validation");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const page = read("index.html");
const script = read("script.js");
const privacy = read("privacy.html");
const privacyScript = read("privacy-status.js");
const intakeClient = read("intake-client.js");
const evidenceClient = read("evidence-upload-client.js");
const vercel = JSON.parse(read("vercel.json"));
const adminVercel = JSON.parse(read("admin/vercel.json"));
const cspOf = (config) => config.headers[0].headers.find((h) => h.key === "Content-Security-Policy").value;

const ids = new Set([...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));

test("the public form fails closed: it is hidden until the server confirms launch", () => {
  assert.match(page, /<div class="report-form intake-status" id="intake-status"/);
  assert.match(page, /<form class="report-form hidden" id="report-form"/);
  assert.match(page, /<div class="report-form hidden" id="submission-result"/);
  assert.match(page, /<section class="evidence-panel hidden" id="evidence-panel"/);
  // The submit control starts disabled so a missing Turnstile widget cannot be bypassed.
  assert.match(page, /<button class="button primary submit-btn" type="submit" id="report-submit" disabled>/);
  // The static status card keeps truthful closed-state wording; JS reveals the form when open.
  assert.match(page, /<b data-bn="[^"]*" data-en="Public submissions are currently closed">/);
  // The page script only reveals the form after an explicit server confirmation.
  assert.match(script, /config\.formExposed !== true[\s\S]*?return;/);
  assert.ok(script.indexOf("config.formExposed !== true") < script.lastIndexOf("revealForm();"));
  assert.match(script, /formExposed !== true \|\| typeof config\.turnstileSiteKey !== "string" \|\| !config\.turnstileSiteKey/);
});

test("consent is never pre-checked and contact fields are optional", () => {
  const checkboxes = page.match(/<input[^>]*type="checkbox"[^>]*>/g);
  assert.equal(checkboxes.length, 2);
  for (const box of checkboxes) assert.doesNotMatch(box, /\bchecked\b/);
  assert.match(page, /id="f-contact-consent"[^>]*><span data-bn="[^"]+" data-en="[^"]+"/);
  assert.match(page, /<legend data-bn="[^"]*ঐচ্ছিক[^"]*" data-en="Contact details \(optional\)">/);
  assert.match(intakeClient, /const contactConsent = values\.contactConsent === true;/);
  assert.match(intakeClient, /publicationConsent: values\.publicationConsent === true/);
});

test("every form control has a label and every field exposes an error slot", () => {
  const controls = page.match(/<input[^>]*id="f-[^"]+"[^>]*>|<select[^>]*id="f-[^"]+"[^>]*>|<textarea[^>]*id="f-[^"]+"[^>]*>/g);
  assert.equal(controls.length, 14, "category, title, description, date, location, division, district, upazila, name, email, phone, two consents, honeypot");
  for (const control of controls) {
    const id = control.match(/id="([^"]+)"/)[1];
    if (id === "f-website" || id === "f-publication-consent") continue; // honeypot; optional consent never errors
    if (control.includes('type="checkbox"')) assert.match(page, new RegExp('<label class="check[^"]*" for="' + id + '"'));
    else assert.match(page, new RegExp('<label for="' + id + '">'));
    assert.ok(ids.has(id + "-error"), id + " has an error slot");
  }
});

test("the honeypot is present, hidden from people and forwarded by the client", () => {
  assert.match(page, /<div class="hidden" aria-hidden="true">\s*<label for="f-website">Website<\/label>\s*<input id="f-website" name="website" type="text" tabindex="-1"/);
  assert.match(intakeClient, /website: clean\(values\.website\) \|\| null/);
});

test("the evidence panel accepts exactly what the server validates and keeps its token out of the page", () => {
  const accept = page.match(/id="evidence-input"[^>]*accept="([^"]+)"/)[1];
  assert.equal(accept, ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp");
  for (const type of ["application/pdf", "image/jpeg", "image/png", "image/webp"]) {
    assert.ok(accept.includes(type), type);
  }
  assert.doesNotMatch(page, /<input[^>]*id="evidence-input"[^>]*accept="[^"]*(gif|svg|zip|docx|html|js)/);
  assert.doesNotMatch(script, /uploadCapability\.token[\s\S]{0,80}(textContent|innerHTML|setAttribute\("href")/);
  assert.match(script, /token: state\.token/);
  assert.match(evidenceClient, /xhr\.setRequestHeader\("Authorization", "Bearer " \+ token\)/);
  assert.match(evidenceClient, /UPLOAD_ENDPOINT = "\/api\/evidence-upload"/);
  // The server must still verify the signature; the browser check is a convenience only.
  assert.equal(inspectEvidence(Buffer.from("%PDF-1.7"), "application/pdf").contentType, "application/pdf");
});

test("all in-page links resolve to real sections and no placeholder links remain", () => {
  const anchors = [...page.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]);
  assert.ok(anchors.length >= 10);
  for (const anchor of anchors) assert.ok(ids.has(anchor), "#" + anchor);
  assert.doesNotMatch(page, /href="#"/);
  assert.doesNotMatch(page, /href="javascript:/);
  assert.doesNotMatch(page, /(email|phone|tel):[^"']*@?/i);
  for (const route of ["/privacy.html"]) assert.ok(fs.existsSync(path.join(root, route)), route);
});

test("every bilingual element carries both languages, including the new form and FAQ", () => {
  // Tags are matched with quoted attribute values so ">" inside data-bn/data-en copy is handled.
  const tags = page.match(/<[a-z0-9]+(?:\s+[a-z-]+="[^"]*")*\s*>/g) || [];
  const bilingual = tags.filter((tag) => tag.includes("data-bn="));
  assert.ok(bilingual.length > 100);
  for (const tag of bilingual) {
    assert.match(tag, / data-en="[^"]+"/, "missing data-en: " + tag.slice(0, 60));
  }
  for (const tag of tags.filter((t) => t.includes("data-en="))) {
    assert.match(tag, / data-bn="[^"]+"/, "missing data-bn: " + tag.slice(0, 60));
  }
  // Status and warning copy in the submit section exists in both languages.
  for (const snippet of ["জাতীয় পরিচয়পত্র", "পাসওয়ার্ড", "ঐচ্ছিক"]) assert.ok(page.includes(snippet), snippet);
});

test("the page uses only external, deferred, same-origin scripts and no inline handlers", () => {
  const scripts = [...page.matchAll(/<script([^>]*)>/g)].map((m) => m[1]);
  assert.equal(scripts.length, 6);
  for (const attrs of scripts) {
    assert.match(attrs, /src="\/(intake-client|evidence-upload-client|geography-data|script|hero-three|motion-animations)\.js"/);
    assert.match(attrs, /\bdefer\b/);
    assert.doesNotMatch(attrs, /https?:/);
  }
  assert.doesNotMatch(page, /\son[a-z]+="/);
  assert.doesNotMatch(page, /<style/);
  assert.doesNotMatch(page, /challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/, "Turnstile is loaded only after the server confirms launch");
  assert.match(script, /https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js\?render=explicit/);
});

test("the public CSP admits only Cloudflare Turnstile beyond same-origin; the admin CSP is unchanged", () => {
  const csp = cspOf(vercel);
  const directive = (name) => (csp.match(new RegExp(name + " ([^;]+)")) || [])[1];
  assert.equal(directive("script-src"), "'self' https://challenges.cloudflare.com");
  assert.equal(directive("frame-src"), "https://challenges.cloudflare.com");
  assert.equal(directive("connect-src"), "'self' https://challenges.cloudflare.com");
  assert.equal(directive("frame-ancestors"), "'none'");
  assert.equal(directive("form-action"), "'self'");
  assert.equal(directive("default-src"), "'self'");
  assert.equal((csp.match(/challenges\.cloudflare\.com/g) || []).length, 3);
  assert.doesNotMatch(cspOf(adminVercel), /challenges\.cloudflare\.com/);
  assert.match(cspOf(adminVercel), /script-src 'self'/);
  // The privacy page is served under the same public headers and has no inline script.
  assert.doesNotMatch(privacy, /<script(?![^>]*src=)[^>]*>/);
});

test("report text is never persisted in browser storage", () => {
  const code = script.replace(/^\s*\/\/.*$/gm, "");
  const storageCalls = [...code.matchAll(/localStorage\.(get|set)Item\("([^"]+)"/g)].map((m) => m[2]);
  assert.deepEqual([...new Set(storageCalls)], ["haimechar-language"]);
  assert.doesNotMatch(code, /sessionStorage/);
  assert.doesNotMatch(intakeClient + evidenceClient, /localStorage|sessionStorage|document\.cookie/);
});

test("the privacy notice discloses Turnstile, the rate-limit digest and the submission key in both languages", () => {
  assert.equal((privacy.match(/Turnstile/g) || []).length, 2);
  assert.match(privacy, /keyed, irreversible digest of your network address[\s\S]*?raw address itself is never stored/);
  assert.match(privacy, /random identifier generated in your browser/);
  assert.match(privacy, /অপরিবর্তনীয় সারাংশ/);
  assert.match(privacy, /৯৮|৪৮ ঘণ্টা/);
  assert.match(privacy, /<div class="notice" id="privacy-notice-en" data-closed="/);
  assert.match(privacy, /<div class="notice" id="privacy-notice-bn" data-closed="/);
  assert.match(privacyScript, /config\.formExposed !== false\) return;/);
  assert.doesNotMatch(privacy, /Last updated: 2[0-8] December/);
});

test("the non-government disclaimer remains prominent in both languages", () => {
  assert.match(page, /<p class="disclaimer">[\s\S]*?দুদক[\s\S]*?<\/p>/);
  assert.match(page, /<span data-bn="স্বাধীন নাগরিক উদ্যোগ · সরকারি প্রতিষ্ঠান[^"]*" data-en="Independent citizen initiative · Not a government body">/);
  assert.match(page, /<span[^>]*data-bn="[^"]*দুদক[^"]*" data-en="[^"]*Anti-Corruption Commission[^"]*"/);
});
