const test = require("node:test");
const assert = require("node:assert/strict");
const { validateReportPayload, todayBangladesh } = require("../api/_lib/report-validation");

const validPayload = () => ({
  category: "public_services",
  title: "Irregular service delivery",
  description: "The public service counter has repeatedly remained closed during its posted operating hours.",
  incidentDate: "2026-12-20",
  anonymous: true,
  contactConsent: false,
  publicationConsent: false
});

test("accepts a valid anonymous report", () => {
  const result = validateReportPayload(validPayload());
  assert.equal(result.error, undefined);
  assert.equal(result.value.category, "public_services");
  assert.equal(result.value.anonymous, true);
  assert.equal(result.value.contactConsent, false);
});

test("trims text fields before returning normalized values", () => {
  const result = validateReportPayload({ ...validPayload(), title: "  Irregular service delivery  " });
  assert.equal(result.value.title, "Irregular service delivery");
});

test("rejects an unsupported category", () => {
  const result = validateReportPayload({ ...validPayload(), category: "politics" });
  assert.match(result.error, /valid category/i);
});

test("rejects impossible calendar dates", () => {
  const result = validateReportPayload({ ...validPayload(), incidentDate: "2026-02-30" });
  assert.equal(result.error, "Invalid incident date.");
});

test("rejects malformed consent flags", () => {
  const result = validateReportPayload({ ...validPayload(), publicationConsent: "yes" });
  assert.equal(result.error, "Invalid publication consent.");
});

test("rejects contact details without explicit contact consent", () => {
  const result = validateReportPayload({ ...validPayload(), email: "citizen@example.com" });
  assert.equal(result.error, "Please select contact consent or remove contact details.");
});

test("rejects invalid email addresses", () => {
  const result = validateReportPayload({
    ...validPayload(), email: "not-an-email", contactConsent: true
  });
  assert.equal(result.error, "Invalid email address.");
});

test("rejects a honeypot submission", () => {
  const result = validateReportPayload({ ...validPayload(), website: "spam" });
  assert.equal(result.error, "Invalid submission");
});

test("rejects non-string optional text fields", () => {
  for (const field of ["location", "incidentDate", "name", "email", "phone", "website"]) {
    const result = validateReportPayload({ ...validPayload(), [field]: 123 });
    assert.equal(result.error, "Invalid field format.", field);
  }
});

test("allows omitted and null optional text fields", () => {
  const result = validateReportPayload({
    ...validPayload(), location: null, name: null, email: null, phone: null
  });
  assert.equal(result.error, undefined);
  assert.equal(result.value.location, null);
  assert.equal(result.value.name, null);
});

test("rejects non-object payloads", () => {
  assert.equal(validateReportPayload(null).error, "Invalid submission format");
  assert.equal(validateReportPayload([]).error, "Invalid submission format");
});

test("rejects an incident date in the future", () => {
  const result = validateReportPayload({ ...validPayload(), incidentDate: "2999-01-01" }, { today: "2026-12-29" });
  assert.equal(result.error, "Incident date cannot be in the future.");
});

test("accepts today's date and a past date", () => {
  assert.equal(validateReportPayload({ ...validPayload(), incidentDate: "2026-12-29" }, { today: "2026-12-29" }).error, undefined);
  assert.equal(validateReportPayload({ ...validPayload(), incidentDate: "2020-01-01" }, { today: "2026-12-29" }).error, undefined);
});

test("accepts an optional RFC 4122 submission key and normalizes it to lowercase", () => {
  const result = validateReportPayload({ ...validPayload(), submissionKey: "5F2C9A1E-3B4D-4E6F-8A9B-0C1D2E3F4A5B" });
  assert.equal(result.error, undefined);
  assert.equal(result.value.submissionKey, "5f2c9a1e-3b4d-4e6f-8a9b-0c1d2e3f4a5b");
});

test("rejects malformed or non-UUID submission keys", () => {
  for (const key of ["not-a-uuid", "00000000-0000-0000-0000-000000000000", "5f2c9a1e-3b4d-4e6f-8a9b-0c1d2e3f4a5b'--", 12345]) {
    // Non-string keys fail the type gate; string keys fail the UUID pattern gate.
    assert.ok(validateReportPayload({ ...validPayload(), submissionKey: key }).error, String(key));
  }
});

test("a null or empty submission key is treated as absent", () => {
  assert.equal(validateReportPayload({ ...validPayload(), submissionKey: null }).value.submissionKey, null);
  assert.equal(validateReportPayload({ ...validPayload(), submissionKey: "  " }).value.submissionKey, null);
});

test("uses Bangladesh local date when UTC is still on the previous day", () => {
  const now = new Date("2026-12-28T21:00:00.000Z");
  assert.equal(todayBangladesh(now), "2026-12-29");
  const result = validateReportPayload(
    { ...validPayload(), incidentDate: "2026-12-29" },
    { today: todayBangladesh(now) }
  );
  assert.equal(result.error, undefined);
});
