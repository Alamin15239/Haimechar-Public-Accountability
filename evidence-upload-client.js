/*
 * Pure evidence-upload logic shared by the browser and the Node test runner.
 * Mirrors api/_lib/evidence-validation.js: the server remains the authority, but
 * checking content signatures before upload saves users a wasted transfer and
 * never relies on the file name or the browser-reported MIME type alone.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HaimecharEvidence = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;
  const MAX_UPLOADS = 3;
  const UPLOAD_ENDPOINT = "/api/evidence-upload";
  const UPLOAD_TIMEOUT_MS = 120000;

  const SIGNATURES = [
    ["application/pdf", (b) => b.length >= 5 && ascii(b, 0, 5) === "%PDF-"],
    ["image/jpeg", (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
    ["image/png", (b) => b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)],
    ["image/webp", (b) => b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP"]
  ];
  const ACCEPT_ATTRIBUTE = ".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp";

  function ascii(bytes, start, end) {
    let out = "";
    for (let i = start; i < end; i += 1) out += String.fromCharCode(bytes[i]);
    return out;
  }

  // Returns the content type proven by the leading bytes, or null when the
  // content does not match an allowed type. The file name is never consulted.
  function sniffEvidenceType(bytes) {
    if (!bytes || typeof bytes.length !== "number") return null;
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const match = SIGNATURES.find(([, check]) => check(view));
    return match ? match[0] : null;
  }

  function sanitizeFilename(value) {
    if (typeof value !== "string") return "evidence";
    const leaf = value.replace(/\\/g, "/").split("/").pop() || "";
    const safe = leaf.replace(/[\u0000-\u001f\u007f]/g, "").replace(/[^\p{L}\p{N}._ -]/gu, "_").trim().slice(0, 120);
    return safe && safe !== "." && safe !== ".." ? safe : "evidence";
  }

  const MESSAGES = {
    too_large: ["ফাইলটি ১০ মেগাবাইটের বেশি—এটি জমা দেওয়া যাবে না।", "This file is larger than 10 MB and cannot be uploaded."],
    empty: ["ফাইলটি খালি।", "This file is empty."],
    unsupported: ["এই ধরনের ফাইল গ্রহণ করা হয় না। শুধু PDF, JPG, PNG বা WebP দিন।", "This file type is not accepted. Please use PDF, JPG, PNG or WebP."],
    mismatch: ["ফাইলের বিষয়বস্তু এর নামের সাথে মেলে না—ফাইলটি পুনরায় রপ্তানি করে চেষ্টা করুন।", "The file contents do not match its name. Please re-export the file and try again."],
    too_many: ["একটি রিপোর্টে সর্বোচ্চ তিনটি ফাইল।", "A report can have at most three files."],
    uploading: ["আপলোড হচ্ছে… {percent}%", "Uploading… {percent}%"],
    processing: ["নিরাপত্তা পরীক্ষা চলছে—কিছু সময় লাগতে পারে।", "Security check in progress; this may take a moment."],
    pending: ["প্রক্রিয়াধীন—নিরাপত্তা পরীক্ষা এখনো শেষ হয়নি। ফাইলটি গোপন রাখা হয়েছে এবং পরে আবার পরীক্ষা করা হবে।", "Pending; the security check has not completed yet. The file is kept private and will be checked again later."],
    clean: ["গৃহীত। ফাইলটি নিরাপত্তা পরীক্ষায় উত্তীর্ণ হয়েছে।", "Received. The file passed the security check."],
    rejected: ["গ্রহণ করা হয়নি—নিরাপত্তা পরীক্ষায় ফাইলটি প্রত্যাখ্যাত হয়েছে।", "Not accepted; the file was rejected by the security check."],
    failed: ["আপলোড সম্পন্ন হয়নি। আবার চেষ্টা করুন।", "The upload did not complete. Please try again."],
    expired: ["আপলোডের সময়সীমা শেষ বা সীমা পূর্ণ। আর কোনো ফাইল যোগ করা যাবে না।", "The upload window has closed or its limit is reached. No more files can be added."],
    unavailable: ["এই মুহূর্তে ফাইল আপলোড করা যাচ্ছে না।", "Files cannot be uploaded right now."],
    network: ["সংযোগে সমস্যা হয়েছে। আবার চেষ্টা করুন।", "The connection failed. Please try again."],
    remaining: ["{count}টি ফাইল যোগ করা যাবে", "{count} of 3 files can still be added"],
    expires: ["আপলোডের সময় থাকবে {minutes} মিনিট", "Uploads stay open for {minutes} minutes"],
    choose: ["ফাইল নির্বাচন করুন", "Choose files"],
    allowed: ["PDF, JPG, PNG বা WebP · প্রতিটি সর্বোচ্চ ১০ মেগাবাইট · সর্বোচ্চ ৩টি ফাইল", "PDF, JPG, PNG or WebP · up to 10 MB each · up to 3 files"],
    warning: ["ফাইলে অন্য কারো জাতীয় পরিচয়পত্র, ব্যাংক তথ্য বা ব্যক্তিগত ঠিকানা থাকলে সেই অংশ আগে মুছে দিন।", "Remove anyone's national ID, bank details or private address from a file before uploading it."]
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

  // Pre-flight checks that need no file contents: size, count and capability.
  function precheckFile(file, state) {
    if (!file) return "failed";
    if (state && state.remaining <= 0) return "too_many";
    if (state && state.expired) return "expired";
    if (file.size < 1) return "empty";
    if (file.size > MAX_EVIDENCE_BYTES) return "too_large";
    return null;
  }

  // Reads the leading bytes and returns { ok, error, contentType }.
  async function inspectFile(file) {
    const slice = typeof file.slice === "function" ? file.slice(0, 12) : file;
    const buffer = await slice.arrayBuffer();
    const contentType = sniffEvidenceType(new Uint8Array(buffer));
    return contentType ? { ok: true, contentType } : { ok: false, error: "unsupported" };
  }

  function mapScanStatus(status) {
    if (status === "clean") return "clean";
    if (status === "rejected" || status === "quarantined") return "rejected";
    // Anything the server has not explicitly verified stays "pending"; the
    // browser never infers that a file is clean.
    return "pending";
  }

  function mapUploadFailure(status) {
    if (status === 0) return "network";
    if (status === 401 || status === 403) return "expired";
    if (status === 413) return "too_large";
    if (status === 415) return "unsupported";
    if (status >= 500 || !status) return "unavailable";
    return "failed";
  }

  // Uploads through the same-origin proxy only. The capability token is sent
  // as a bearer header and is never placed in the DOM or a URL.
  function uploadEvidence({ xhrFactory, endpoint, token, contentType, filename, body, onProgress, timeoutMs }) {
    return new Promise((resolve) => {
      const xhr = xhrFactory();
      let settled = false;
      const settle = (fn, arg) => { if (!settled) { settled = true; fn(arg); } };
      // A timeout has an uncertain outcome; the user is asked to check rather than
      // told the file was received. The server keeps its slot reservation.
      const timer = setTimeout(() => { try { xhr.abort(); } catch {} settle(resolve, { status: "failed" }); }, timeoutMs || UPLOAD_TIMEOUT_MS);
      xhr.open("POST", endpoint || UPLOAD_ENDPOINT);
      xhr.setRequestHeader("Authorization", "Bearer " + token);
      xhr.setRequestHeader("Content-Type", contentType);
      xhr.setRequestHeader("x-evidence-filename", filename);
      if (typeof xhr.upload?.addEventListener === "function") {
        xhr.upload.addEventListener("progress", (event) => {
          if (event.lengthComputable && onProgress) onProgress(Math.round((event.loaded / event.total) * 100));
        });
      }
      xhr.addEventListener("load", () => {
        clearTimeout(timer);
        let payload = null;
        try { payload = JSON.parse(xhr.responseText); } catch {}
        if (xhr.status === 201 && payload && payload.accepted === true) {
          settle(resolve, { status: mapScanStatus(payload.scanStatus) });
        } else {
          settle(resolve, { status: mapUploadFailure(xhr.status) });
        }
      });
      xhr.addEventListener("error", () => { clearTimeout(timer); settle(resolve, { status: "network" }); });
      xhr.addEventListener("abort", () => { clearTimeout(timer); settle(resolve, { status: "network" }); });
      xhr.send(body);
    });
  }

  return {
    MAX_EVIDENCE_BYTES, MAX_UPLOADS, UPLOAD_ENDPOINT, ACCEPT_ATTRIBUTE, MESSAGES, t,
    sniffEvidenceType, sanitizeFilename, precheckFile, inspectFile, mapScanStatus, mapUploadFailure, uploadEvidence
  };
});
