/*
 * Pure intake logic shared by the browser and the Node test runner.
 * No DOM access here: the page script (script.js) wires these functions to the
 * form. Mirrors the server contract in api/_lib/report-validation.js so users
 * get immediate bilingual feedback while the server remains the authority.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HaimecharIntake = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const CATEGORIES = [
    ["public_services", "সরকারি সেবা", "Public services"],
    ["roads", "রাস্তা, সেতু ও ড্রেনেজ", "Roads, bridges & drainage"],
    ["procurement", "দরপত্র ও চুক্তি", "Tenders & contracts"],
    ["corruption", "ক্ষমতার অপব্যবহার / দুর্নীতি", "Abuse of authority / corruption"],
    ["land", "ভূমি সেবা ও সম্পত্তি", "Land services & property"],
    ["education", "শিক্ষা", "Education"],
    ["health", "স্বাস্থ্য", "Health"],
    ["environment", "পরিবেশ", "Environment"],
    ["other", "অন্যান্য", "Other"]
  ];

  const LIMITS = { titleMin: 8, titleMax: 180, descriptionMin: 30, descriptionMax: 12000, locationMax: 240, upazilaAreaMax: 120, nameMax: 120, emailMax: 254, phoneMax: 40 };
  const CATEGORY_SET = new Set(CATEGORIES.map(([value]) => value));
  const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // Every user-facing string exists in both languages. Keys are stable so the
  // language toggle can re-render dynamic content without a page reload.
  const MESSAGES = {
    category_required: ["বিষয় নির্বাচন করুন।", "Choose a topic."],
    title_required: ["সংক্ষিপ্ত শিরোনাম দিন (কমপক্ষে ৮ অক্ষর)।", "Add a short title (at least 8 characters)."],
    title_too_long: ["শিরোনাম এক শত আশি অক্ষরের মধ্যে রাখুন।", "Keep the title under 180 characters."],
    description_required: ["ঘটনার বিবরণ দিন (কমপক্ষে ৩০ অক্ষর)।", "Describe what happened (at least 30 characters)."],
    description_too_long: ["বিবরণ ১২,০০০ অক্ষরের মধ্যে রাখুন।", "Keep the description under 12,000 characters."],
    date_invalid: ["তারিখটি সঠিক নয়।", "That date is not valid."],
    date_future: ["ভবিষ্যতের তারিখ দেওয়া যাবে না।", "The date cannot be in the future."],
    geography_invalid: ["বিভাগ ও জেলা দুটোই বেছে নিন, অথবা দুটোই খালি রাখুন। জেলাটি নির্বাচিত বিভাগের হতে হবে।", "Choose both division and district, or leave both empty. The district must belong to the chosen division."],
    upazila_too_long: ["উপজেলা/এলাকার নাম আরও সংক্ষিপ্ত করুন।", "Shorten the upazila/area."],
    location_too_long: ["স্থানের বিবরণ আরও সংক্ষিপ্ত করুন।", "Shorten the location."],
    name_too_long: ["নাম আরও সংক্ষিপ্ত করুন।", "Shorten the name."],
    email_invalid: ["ইমেইল ঠিকানাটি সঠিক নয়।", "That email address is not valid."],
    phone_too_long: ["ফোন নম্বরটি সঠিক নয়।", "That phone number is too long."],
    contact_consent_required: ["যোগাযোগের তথ্য দিলে সংরক্ষণের সম্মতি দিতে হবে, নাহলে যোগাযোগের ঘরগুলি খালি রাখুন।", "To include contact details you must allow them to be stored, or leave the contact fields empty."],
    turnstile_missing: ["নিরাপত্তা যাচাই সম্পন্ন করুন।", "Please complete the security check."],
    submitting: ["জমা হচ্ছে…", "Submitting…"],
    replayed: ["এই তথ্যটি আগেই জমা হয়েছে—নতুন করে জমা হয়নি।", "This report was already received; it was not submitted twice."],
    error_validation: ["প্রদত্ত তথ্যে সমস্যা আছে। ঘরগুলি আবার দেখে নিন।", "Some of the information could not be accepted. Please review the fields and try again."],
    error_turnstile: ["নিরাপত্তা যাচাই ব্যর্থ হয়েছে। আবার যাচাই করে চেষ্টা করুন।", "The security check did not pass. Please complete it again."],
    error_rate_limit: ["এই নেটওয়ার্ক থেকে অনেক বেশি জমা হয়েছে। {minutes} মিনিট পর আবার চেষ্টা করুন।", "Too many submissions from this network. Please try again in {minutes} minutes."],
    error_rate_limit_soon: ["এই নেটওয়ার্ক থেকে অনেক বেশি জমা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।", "Too many submissions from this network. Please try again shortly."],
    error_unavailable: ["এই মুহূর্তে জমা নেওয়া যাচ্ছে না। আপনার লেখা এই পাতায় রয়ে গেছে—কিছুক্ষণ পর আবার চেষ্টা করুন।", "Submissions cannot be accepted right now. Everything you typed is still on this page; please try again in a little while."],
    error_network: ["সংযোগে সমস্যা হয়েছে। আপনার লেখা এই পাতায় রয়ে গেছে—আবার চেষ্টা করুন।", "The connection failed. Everything you typed is still on this page; please try again."],
    error_too_large: ["তথ্যটি অনেক বড়। বিবরণ ছোট করে আবার চেষ্টা করুন।", "The report is too large. Please shorten the description and try again."],
    error_generic: ["জমা সম্পন্ন হয়নি। আপনার লেখা এই পাতায় রয়ে গেছে—আবার চেষ্টা করুন।", "The report could not be submitted. Everything you typed is still on this page; please try again."],
    turnstile_unavailable: ["নিরাপত্তা যাচাই লোড হয়নি। নিরাপদ জমার জন্য এটি প্রয়োজন—অনুগ্রহ করে কিছুক্ষণ পর পাতাটি আবার খুলুন।", "The security check did not load. It is required for secure submission; please reload this page in a little while."],
    notice_open: ["স্বাধীন নাগরিক উদ্যোগ · সরকারি প্রতিষ্ঠান নয় · জনস্বার্থের তথ্য গোপনে জমা দেওয়া যাচ্ছে", "Independent citizen initiative · Not a government body · Public-interest reports can be submitted privately"],
    nav_cta_open: ["তথ্য জমা দিন ↗", "Submit information ↗"]
  };

  const BENGALI_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"];
  const localizeNumber = (language, value) => language === "bn"
    ? String(value).replace(/[0-9]/g, (digit) => BENGALI_DIGITS[Number(digit)])
    : String(value);

  function t(language, key, params) {
    const entry = MESSAGES[key];
    if (!entry) return key;
    let text = entry[language === "en" ? 1 : 0];
    if (params) {
      for (const [name, value] of Object.entries(params)) {
        text = text.replaceAll("{" + name + "}", localizeNumber(language, value));
      }
    }
    return text;
  }

  function categoryLabel(language, value) {
    const entry = CATEGORIES.find(([id]) => id === value);
    return entry ? entry[language === "en" ? 2 : 1] : "";
  }

  const clean = (value) => typeof value === "string" ? value.trim() : "";
  const todayUtc = () => new Date().toISOString().slice(0, 10);

  function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value + "T00:00:00.000Z");
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }

  // Returns an object of { fieldName: messageKey }. Empty means the form is valid.
  function validateReportForm(values, options = {}) {
    const errors = {};
    const category = clean(values.category);
    const title = clean(values.title);
    const description = clean(values.description);
    const location = clean(values.location);
    const division = clean(values.division);
    const district = clean(values.district);
    const upazilaArea = clean(values.upazilaArea);
    const incidentDate = clean(values.incidentDate);
    const name = clean(values.name);
    const email = clean(values.email);
    const phone = clean(values.phone);
    const contactConsent = values.contactConsent === true;
    const hasContact = Boolean(name || email || phone);

    if (!CATEGORY_SET.has(category)) errors.category = "category_required";
    if (!title) errors.title = "title_required";
    else if (title.length < LIMITS.titleMin) errors.title = "title_required";
    else if (title.length > LIMITS.titleMax) errors.title = "title_too_long";
    if (!description) errors.description = "description_required";
    else if (description.length < LIMITS.descriptionMin) errors.description = "description_required";
    else if (description.length > LIMITS.descriptionMax) errors.description = "description_too_long";
    if (incidentDate && !validDate(incidentDate)) errors.incidentDate = "date_invalid";
    else if (incidentDate && incidentDate > (options.today || todayUtc())) errors.incidentDate = "date_future";
    if (location.length > LIMITS.locationMax) errors.location = "location_too_long";
    if (Boolean(division) !== Boolean(district)) errors.district = "geography_invalid";
    if (upazilaArea.length > LIMITS.upazilaAreaMax) errors.upazilaArea = "upazila_too_long";
    if (name.length > LIMITS.nameMax) errors.name = "name_too_long";
    if (email && !EMAIL_PATTERN.test(email)) errors.email = "email_invalid";
    else if (email.length > LIMITS.emailMax) errors.email = "email_invalid";
    if (phone.length > LIMITS.phoneMax) errors.phone = "phone_too_long";
    // Contact details are stored only with explicit consent. Without consent the
    // safest outcome is to refuse rather than silently discard what was typed.
    if (hasContact && !contactConsent) errors.contactConsent = "contact_consent_required";
    return errors;
  }

  // Builds the exact server payload. Contact fields are omitted entirely unless
  // consent was given, so an accidental consent mismatch can never persist them.
  function buildReportPayload(values, options = {}) {
    const contactConsent = values.contactConsent === true;
    const hasContact = Boolean(clean(values.name) || clean(values.email) || clean(values.phone));
    const shareContact = contactConsent && hasContact;
    const payload = {
      category: clean(values.category),
      title: clean(values.title),
      description: clean(values.description),
      location: clean(values.location) || null,
      division: clean(values.division) || null,
      district: clean(values.district) || null,
      upazilaArea: clean(values.upazilaArea) || null,
      incidentDate: clean(values.incidentDate) || null,
      anonymous: !shareContact,
      contactConsent: shareContact,
      publicationConsent: values.publicationConsent === true,
      turnstileToken: typeof values.turnstileToken === "string" ? values.turnstileToken : "",
      submissionKey: options.submissionKey || null,
      website: clean(values.website) || null
    };
    if (shareContact) {
      payload.name = clean(values.name) || null;
      payload.email = clean(values.email) || null;
      payload.phone = clean(values.phone) || null;
    }
    return payload;
  }

  function createSubmissionKey(cryptoImpl = globalThis.crypto) {
    if (!cryptoImpl || typeof cryptoImpl.randomUUID !== "function") return null;
    return cryptoImpl.randomUUID();
  }

  // Maps an API failure to a message key. The server's stable `code` wins when
  // present; the HTTP status is the fallback so older deployments still work.
  function mapIntakeError(status, headers, code) {
    if (code === "turnstile_failed") return { key: "error_turnstile" };
    if (code === "rate_limited" || status === 429) {
      const seconds = Number(headers && headers["retry-after"]);
      if (Number.isFinite(seconds) && seconds > 0) {
        return { key: "error_rate_limit", params: { minutes: Math.max(1, Math.ceil(seconds / 60)) } };
      }
      return { key: "error_rate_limit_soon" };
    }
    if (code === "too_large" || status === 413) return { key: "error_too_large" };
    if (code === "validation_failed" || status === 400) return { key: "error_validation" };
    if (code === "intake_disabled" || code === "unavailable" || status >= 500) return { key: "error_unavailable" };
    return { key: "error_generic" };
  }

  return {
    CATEGORIES, LIMITS, MESSAGES, t, categoryLabel, validateReportForm, buildReportPayload,
    createSubmissionKey, mapIntakeError
  };
});
