"use strict";

// Validate administrator-maintained source registry entries before persistence.
// This module performs no DNS lookup, HTTP request, redirect, or source-content fetch.
const SOURCE_TYPES = new Set(["government", "official_notice", "reputable_media", "other"]);
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".test", ".onion"];

function isIpLiteral(hostname) {
  // Registry entries use public DNS names, not raw IP addresses.
  return hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

function validateVerificationSource(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("source must be an object");
  }

  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 180) {
    throw new RangeError("source name must contain 2 to 180 characters");
  }

  if (typeof input.baseUrl !== "string" || input.baseUrl.length > 2048) {
    throw new TypeError("baseUrl must be a URL string no longer than 2048 characters");
  }

  let parsed;
  try {
    parsed = new URL(input.baseUrl);
  } catch {
    throw new TypeError("baseUrl must be a valid absolute URL");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (parsed.protocol !== "https:") {
    throw new TypeError("source URL must use HTTPS");
  }
  if (parsed.username || parsed.password) {
    throw new TypeError("source URL must not contain embedded credentials");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new TypeError("source URL must use the standard HTTPS port");
  }
  if (isIpLiteral(hostname) || !hostname.includes(".")
      || BLOCKED_SUFFIXES.some(suffix => hostname.endsWith(suffix))) {
    throw new TypeError("source URL must use a public DNS hostname");
  }
  if (parsed.search || parsed.hash) {
    throw new TypeError("source base URL must not contain a query string or fragment");
  }

  if (!SOURCE_TYPES.has(input.sourceType)) {
    throw new TypeError("sourceType must be government, official_notice, reputable_media, or other");
  }

  const jurisdiction = input.jurisdiction == null ? null : String(input.jurisdiction).trim();
  if (jurisdiction !== null && jurisdiction.length > 120) {
    throw new RangeError("jurisdiction must be at most 120 characters");
  }

  return {
    name,
    baseUrl: parsed.origin + parsed.pathname.replace(/\/+$/, ""),
    sourceType: input.sourceType,
    jurisdiction: jurisdiction || null,
    enabled: input.enabled === true
  };
}

module.exports = { SOURCE_TYPES, validateVerificationSource };
