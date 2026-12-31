"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const intake = require("../intake-client");
const { validateReportPayload } = require("../api/_lib/report-validation");

const KEY = "5f2c9a1e-3b4d-4e6f-8a9b-0c1d2e3f4a5b";
const VALID = {
  category: "public_services",
  title: "Synthetic service counter observation",
  description: "Synthetic description used only for automated tests of the public intake form.",
  location: "", incidentDate: "", name: "", email: "", phone: "",
  contactConsent: false, publicationConsent: false
};
const TODAY = "2026-12-29";

test("every user-facing message exists in both Bengali and English", () => {
  for (const [key, pair] of Object.entries(intake.MESSAGES)) {
    assert.equal(pair.length, 2, key);
    assert.ok(pair[0].trim().length > 0 && pair[1].trim().length > 0, key);
    assert.ok(/[\u0980-\u09FF]/.test(pair[0]), key + " Bengali");
    assert.equal(/[\u0980-\u09FF]/.test(pair[1]), false, key + " English");
  }
  for (const [id, bn, en] of intake.CATEGORIES) {
    assert.ok(/[\u0980-\u09FF]/.test(bn), id);
    assert.ok(en.length > 0, id);
  }
});

test("category values match the server's allowed set exactly", () => {
  const server = validateReportPayload({ ...VALID, category: "x" });
  assert.match(server.error, /valid category/);
  const clientCategories = intake.CATEGORIES.map(([id]) => id).sort();
  for (const category of ["corruption", "public_services", "land", "procurement", "education", "health", "roads", "environment", "other"]) {
    assert.equal(validateReportPayload({ ...VALID, category }).error, undefined, category);
  }
  assert.deepEqual(clientCategories, ["corruption", "education", "environment", "health", "land", "other", "procurement", "public_services", "roads"]);
  assert.equal(intake.categoryLabel("bn", "roads"), "রাস্তা, সেতু ও ড্রেনেজ");
  assert.equal(intake.categoryLabel("en", "roads"), "Roads, bridges & drainage");
  assert.equal(intake.categoryLabel("en", "nope"), "");
});

test("accepts a complete anonymous form and flags each missing or invalid field bilingually", () => {
  assert.deepEqual(intake.validateReportForm(VALID, { today: TODAY }), {});
  assert.deepEqual(intake.validateReportForm({ ...VALID, category: "" }, { today: TODAY }), { category: "category_required" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, title: "short" }, { today: TODAY }), { title: "title_required" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, title: "x".repeat(181) }, { today: TODAY }), { title: "title_too_long" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, description: "too short" }, { today: TODAY }), { description: "description_required" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, description: "x".repeat(12001) }, { today: TODAY }), { description: "description_too_long" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, incidentDate: "2026-02-30" }, { today: TODAY }), { incidentDate: "date_invalid" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, incidentDate: "2027-01-01" }, { today: TODAY }), { incidentDate: "date_future" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, incidentDate: TODAY }, { today: TODAY }), {});
  assert.deepEqual(intake.validateReportForm({ ...VALID, location: "x".repeat(241) }, { today: TODAY }), { location: "location_too_long" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, name: "x".repeat(121) }, { today: TODAY }), { name: "name_too_long", contactConsent: "contact_consent_required" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, name: "x".repeat(121), contactConsent: true }, { today: TODAY }), { name: "name_too_long" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, email: "nope", contactConsent: true }, { today: TODAY }), { email: "email_invalid" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, phone: "x".repeat(41), contactConsent: true }, { today: TODAY }), { phone: "phone_too_long" });
  // A mistyped contact field without consent reports both problems at once.
  assert.deepEqual(intake.validateReportForm({ ...VALID, email: "nope" }, { today: TODAY }), { email: "email_invalid", contactConsent: "contact_consent_required" });
});

test("contact details require explicit consent and consent is never assumed", () => {
  const errors = intake.validateReportForm({ ...VALID, email: "person@example.test", contactConsent: false }, { today: TODAY });
  assert.deepEqual(errors, { contactConsent: "contact_consent_required" });
  assert.deepEqual(intake.validateReportForm({ ...VALID, email: "person@example.test", contactConsent: true }, { today: TODAY }), {});
});

test("client validation agrees with the server validator on the same inputs", () => {
  const cases = [
    VALID,
    { ...VALID, category: "" },
    { ...VALID, title: "short" },
    { ...VALID, description: "short" },
    { ...VALID, incidentDate: "2999-01-01" },
    { ...VALID, incidentDate: "2026-13-01" },
    { ...VALID, email: "bad", contactConsent: true },
    { ...VALID, email: "person@example.test", contactConsent: true }
  ];
  for (const values of cases) {
    const clientErrors = intake.validateReportForm(values, { today: TODAY });
    const payload = intake.buildReportPayload(values, { submissionKey: KEY });
    const server = validateReportPayload({ ...payload, website: null }, { today: TODAY });
    assert.equal(Object.keys(clientErrors).length === 0, server.error === undefined, JSON.stringify(values));
  }
});

test("payload carries only consented contact details and defaults to anonymous", () => {
  const anonymous = intake.buildReportPayload(VALID, { submissionKey: KEY, turnstileToken: "tok" });
  assert.deepEqual(anonymous, {
    category: "public_services",
    title: VALID.title,
    description: VALID.description,
    location: null,
    division: null,
    district: null,
    upazilaArea: null,
    incidentDate: null,
    anonymous: true,
    contactConsent: false,
    publicationConsent: false,
    turnstileToken: "",
    submissionKey: KEY,
    website: null
  });
  assert.equal("name" in anonymous, false);

  const consented = intake.buildReportPayload({ ...VALID, name: " Synthetic Person ", email: "person@example.test", contactConsent: true, publicationConsent: true, turnstileToken: "tok" }, { submissionKey: KEY });
  assert.equal(consented.anonymous, false);
  assert.equal(consented.contactConsent, true);
  assert.equal(consented.publicationConsent, true);
  assert.equal(consented.name, "Synthetic Person");
  assert.equal(consented.turnstileToken, "tok");

  // A stray contact field without consent is dropped, never sent.
  const stray = intake.buildReportPayload({ ...VALID, phone: "017000000000", contactConsent: false }, { submissionKey: KEY });
  assert.equal("phone" in stray, false);
  assert.equal(stray.anonymous, true);
});

test("the honeypot value is forwarded so the server can reject bots", () => {
  assert.equal(intake.buildReportPayload({ ...VALID, website: "http://spam.example.test" }, {}).website, "http://spam.example.test");
  // The honeypot stays invisible to people, so the client never validates it; the server rejects it.
  assert.deepEqual(intake.validateReportForm({ ...VALID, website: "http://spam.example.test" }, { today: TODAY }), {});
});

test("submission keys are random UUIDs and degrade to null without Web Crypto", () => {
  const key = intake.createSubmissionKey({ randomUUID: () => KEY });
  assert.equal(key, KEY);
  assert.equal(intake.createSubmissionKey(null), null);
  assert.equal(intake.createSubmissionKey({}), null);
});

test("HTTP failures map to truthful bilingual messages", () => {
  assert.deepEqual(intake.mapIntakeError(429, { "retry-after": "120" }), { key: "error_rate_limit", params: { minutes: 2 } });
  assert.deepEqual(intake.mapIntakeError(429, { "retry-after": "5" }), { key: "error_rate_limit", params: { minutes: 1 } });
  assert.deepEqual(intake.mapIntakeError(429, {}), { key: "error_rate_limit_soon" });
  assert.deepEqual(intake.mapIntakeError(413, {}), { key: "error_too_large" });
  assert.deepEqual(intake.mapIntakeError(400, {}), { key: "error_validation" });
  for (const status of [403, 415, 404]) assert.deepEqual(intake.mapIntakeError(status, {}), { key: "error_generic" });
  for (const status of [500, 503]) assert.deepEqual(intake.mapIntakeError(status, {}), { key: "error_unavailable" });
  assert.equal(intake.t("en", "error_rate_limit", { minutes: 2 }), "Too many submissions from this network. Please try again in 2 minutes.");
  assert.equal(intake.t("bn", "error_rate_limit", { minutes: 2 }), "এই নেটওয়ার্ক থেকে অনেক বেশি জমা হয়েছে। ২ মিনিট পর আবার চেষ্টা করুন।");
  assert.equal(intake.t("bn", "missing-key"), "missing-key");
  assert.equal(intake.t("en", "error_rate_limit", { minutes: 2 }), "Too many submissions from this network. Please try again in 2 minutes.");
});
