const test = require("node:test");
const assert = require("node:assert/strict");
const { validateReportPayload } = require("../api/_lib/report-validation");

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
