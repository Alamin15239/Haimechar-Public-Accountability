"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createAdapter } = require("../netlify/functions/_lib/adapter");

test("review update adapter preserves POST JSON and authenticated request headers", async () => {
  let request;
  const handler = createAdapter(async (req, res) => {
    request = req;
    res.setHeader("Cache-Control", "no-store");
    res.status(200).json({ saved: true, publicApproved: false });
  });
  const response = await handler({
    httpMethod: "POST",
    headers: {
      "content-type": "application/json",
      cookie: "__Host-haimechar_admin=opaque-session",
      origin: "https://private.example.test"
    },
    body: JSON.stringify({
      id: "123e4567-e89b-42d3-a456-426614174000",
      status: "under_review",
      verificationStatus: "in_progress",
      publicSummary: "",
      reviewNote: "Initial review"
    })
  });
  assert.equal(request.method, "POST");
  assert.equal(request.headers.cookie, "__Host-haimechar_admin=opaque-session");
  assert.equal(request.headers.origin, "https://private.example.test");
  assert.equal(request.body.status, "under_review");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), { saved: true, publicApproved: false });
});

test("Netlify admin function route allowlist contains no evidence or retention operations", async () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const config = fs.readFileSync(path.join(__dirname, "..", "netlify.toml"), "utf8");
  assert.match(config, /from = "\/api\/report-update"/);
  for (const forbidden of ["evidence-download", "evidence-delete", "evidence-rescan", "evidence-retention-run"]) {
    assert.equal(config.includes(forbidden), false, forbidden + " must not be routed");
  }
});
