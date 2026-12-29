"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  validateKeyframes,
  analyzeKeyframeObservations
} = require("../admin/api/_lib/video-keyframe-analysis");

test("validates bounded keyframe samples in timestamp order", () => {
  const result = validateKeyframes({
    durationSeconds: 30,
    keyframes: [
      { timestampSeconds: 0, fingerprint: "0000000000000000" },
      { timestampSeconds: 10, fingerprint: "0000000000000001" },
      { timestampSeconds: 29.5 }
    ]
  });
  assert.equal(result.keyframes.length, 3);
  assert.equal(result.keyframes[1].timestampSeconds, 10);
});

test("rejects excessive duration, empty/oversized samples, and invalid timestamps", () => {
  assert.throws(() => validateKeyframes({ durationSeconds: 21601, keyframes: [{ timestampSeconds: 0 }] }), /21600/);
  assert.throws(() => validateKeyframes({ durationSeconds: 10, keyframes: [] }), /between 1 and 120/);
  assert.throws(() => validateKeyframes({
    durationSeconds: 10,
    keyframes: Array.from({ length: 121 }, (_, i) => ({ timestampSeconds: i / 20 }))
  }), /between 1 and 120/);
  assert.throws(() => validateKeyframes({
    durationSeconds: 10,
    keyframes: [{ timestampSeconds: 5 }, { timestampSeconds: 4 }]
  }), /strictly increasing/);
  assert.throws(() => validateKeyframes({
    durationSeconds: 10,
    keyframes: [{ timestampSeconds: 11 }]
  }), /within the video duration/);
});

test("rejects malformed fingerprints", () => {
  assert.throws(() => validateKeyframes({
    durationSeconds: 10,
    keyframes: [{ timestampSeconds: 1, fingerprint: "not-a-hash" }]
  }), /16 hexadecimal/);
});

test("repeated keyframe fingerprints are review-only observations", () => {
  const result = analyzeKeyframeObservations({
    durationSeconds: 60,
    keyframes: [
      { timestampSeconds: 0, fingerprint: "abcdef0123456789" },
      { timestampSeconds: 15, fingerprint: "1111111111111111" },
      { timestampSeconds: 30, fingerprint: "abcdef0123456789" }
    ]
  });
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].finding_type, "video_repeated_keyframe_observation");
  assert.equal(result.findings[0].occurrences[0].firstTimestampSeconds, 0);
  assert.equal(result.findings[0].occurrences[0].repeatedTimestampSeconds, 30);
  assert.equal(result.reviewOnly, true);
  assert.equal("verdict" in result, false);
});

test("does not flag ordinary distinct keyframes or missing fingerprints", () => {
  const result = analyzeKeyframeObservations({
    durationSeconds: 5,
    keyframes: [{ timestampSeconds: 0 }, { timestampSeconds: 4, fingerprint: "0000000000000001" }]
  });
  assert.equal(result.findings.length, 0);
});
