const categories = new Set(["corruption", "public_services", "land", "procurement", "education", "health", "roads", "environment", "other"]);
const optionalTextFields = ["location", "incidentDate", "name", "email", "phone", "website"];
const cleanText = (value) => typeof value === "string" ? value.trim() : "";

function validDate(value) {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
  const parsed = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validateReportPayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Invalid submission format" };
  }
  for (const field of optionalTextFields) {
    if (body[field] !== undefined && body[field] !== null && typeof body[field] !== "string") {
      return { error: "Invalid field format." };
    }
  }
  if (cleanText(body.website)) return { error: "Invalid submission" };

  const category = cleanText(body.category);
  const title = cleanText(body.title);
  const description = cleanText(body.description);
  const location = cleanText(body.location) || null;
  const incidentDate = cleanText(body.incidentDate) || null;
  const name = cleanText(body.name) || null;
  const email = cleanText(body.email) || null;
  const phone = cleanText(body.phone) || null;
  const anonymous = body.anonymous !== false;
  const contactConsent = body.contactConsent === true;
  const publicationConsent = body.publicationConsent === true;

  if (body.anonymous !== undefined && typeof body.anonymous !== "boolean") {
    return { error: "Invalid anonymity preference." };
  }
  if (body.contactConsent !== undefined && typeof body.contactConsent !== "boolean") {
    return { error: "Invalid contact consent." };
  }
  if (body.publicationConsent !== undefined && typeof body.publicationConsent !== "boolean") {
    return { error: "Invalid publication consent." };
  }
  if (!categories.has(category) || title.length < 8 || title.length > 180
      || description.length < 30 || description.length > 12000) {
    return { error: "Please provide a valid category, title and description." };
  }
  if ((location && location.length > 240) || (name && name.length > 120)
      || (email && email.length > 254) || (phone && phone.length > 40)) {
    return { error: "One or more fields exceed the allowed length." };
  }
  if (incidentDate && !validDate(incidentDate)) {
    return { error: "Invalid incident date." };
  }
  if (email && !/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(email)) {
    return { error: "Invalid email address." };
  }
  if (!anonymous && !name && !email && !phone) {
    return { error: "Provide contact details or submit anonymously." };
  }
  if (!contactConsent && (email || phone)) {
    return { error: "Please select contact consent or remove contact details." };
  }

  return {
    value: {
      category, title, description, location, incidentDate, name, email, phone,
      anonymous, contactConsent, publicationConsent
    }
  };
}

module.exports = { validateReportPayload };
