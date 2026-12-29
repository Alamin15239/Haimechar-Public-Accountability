"use strict";

// Provider-neutral video keyframe observation boundary.
// A trusted, sandboxed media adapter must supply keyframe timestamps and fingerprints.
// This module never downloads, decodes, stores, or analyzes video/audio content.
const MAX_DURATION_SECONDS = 6 * 60 * 60;
const MAX_KEYFRAMES = 120;
const HASH_PATTERN = /^[a-f0-9]{16}$/i;

function validateKeyframes(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("video analysis input must be an object");
  }
  const durationSeconds = Number(input.durationSeconds);
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > MAX_DURATION_SECONDS) {
    throw new RangeError("durationSeconds must be greater than 0 and at most 21600");
  }
  if (!Array.isArray(input.keyframes) || input.keyframes.length === 0 || input.keyframes.length > MAX_KEYFRAMES) {
    throw new RangeError("keyframes must contain between 1 and 120 entries");
  }

  let previousTimestamp = -1;
  const keyframes = input.keyframes.map((frame, index) => {
    if (!frame || typeof frame !== "object" || Array.isArray(frame)) {
      throw new TypeError("each keyframe must be an object");
    }
    const timestampSeconds = Number(frame.timestampSeconds);
    if (!Number.isFinite(timestampSeconds) || timestampSeconds < 0 || timestampSeconds > durationSeconds) {
      throw new RangeError("keyframe timestamp must be within the video duration");
    }
    if (timestampSeconds <= previousTimestamp) {
      throw new RangeError("keyframe timestamps must be strictly increasing");
    }
    previousTimestamp = timestampSeconds;
    const fingerprint = frame.fingerprint == null ? null : String(frame.fingerprint);
    if (fingerprint !== null && !HASH_PATTERN.test(fingerprint)) {
      throw new TypeError("keyframe fingerprint must be 16 hexadecimal characters");
    }
    return { index, timestampSeconds, fingerprint: fingerprint && fingerprint.toLowerCase() };
  });

  return { durationSeconds, keyframes };
}

function analyzeKeyframeObservations(input) {
  const video = validateKeyframes(input);
  const seen = new Map();
  const repeated = [];
  for (const frame of video.keyframes) {
    if (!frame.fingerprint) continue;
    if (seen.has(frame.fingerprint)) {
      repeated.push({
        firstTimestampSeconds: seen.get(frame.fingerprint),
        repeatedTimestampSeconds: frame.timestampSeconds
      });
    } else {
      seen.set(frame.fingerprint, frame.timestampSeconds);
    }
  }

  const findings = [];
  if (repeated.length) {
    findings.push({
      finding_type: "video_repeated_keyframe_observation",
      severity: "info",
      title: "Repeated keyframe fingerprints detected",
      details: "Some sampled keyframes share identical fingerprints. Static scenes, repeated frames, or extraction choices can explain this; inspect the original video.",
      occurrences: repeated,
      reviewOnly: true
    });
  }
  return {
    durationSeconds: video.durationSeconds,
    keyframeCount: video.keyframes.length,
    findings,
    reviewOnly: true
  };
}

module.exports = {
  MAX_DURATION_SECONDS,
  MAX_KEYFRAMES,
  validateKeyframes,
  analyzeKeyframeObservations
};
