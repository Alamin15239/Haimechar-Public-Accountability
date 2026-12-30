"use strict";

// Public-deployment copy of admin/api/_lib/evidence-object-deletion.js.
// The public Vercel project excludes /admin/ via .vercelignore and the
// admin project deploys only admin/ files, so each deployment needs its
// own copy. tests/citizen-api-router.test.js asserts the copies are
// identical apart from this header; change both together.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validateGatewayUrl(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || !parsed.hostname
        || parsed.username || parsed.password || parsed.search || parsed.hash) {
      return null;
    }
    return parsed.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

async function deleteEvidenceObjects({ gatewayUrl, gatewaySecret, evidenceId, fetchImpl = fetch }) {
  const base = validateGatewayUrl(gatewayUrl);
  if (!base || typeof gatewaySecret !== "string" || gatewaySecret.length < 32
      || !UUID.test(String(evidenceId || ""))) {
    throw new TypeError("Valid private evidence deletion settings are required");
  }

  const deleted = [];
  // The caller validates that the database storage key matches this UUID.
  // A promotion can leave both namespaces populated if a later DB or cleanup
  // step failed. Confirm both idempotent deletes before removing DB metadata.
  for (const objectKey of ["quarantine/" + evidenceId, "evidence/" + evidenceId]) {
    const response = await fetchImpl(base + "/delete", {
      method: "DELETE",
      headers: {
        Authorization: "Bearer " + gatewaySecret,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ objectKey }),
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
      redirect: "error"
    });
    let payload;
    try { payload = await response.json(); } catch { payload = null; }
    if (!response.ok || !payload || payload.ok !== true) {
      throw new Error("Private evidence object deletion was not confirmed");
    }
    deleted.push(objectKey);
  }
  return deleted;
}

module.exports = { deleteEvidenceObjects, validateGatewayUrl };
