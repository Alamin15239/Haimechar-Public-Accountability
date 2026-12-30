"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const privacy = read("privacy.html");
const privacyScript = read("privacy-status.js");
const publicPages = ["index.html", "account.html", "privacy.html", "404.html"]
  .map((file) => [file, read(file)]);

test("no stale pre-launch wording remains on public pages", () => {
  const stale = [
    /when the public intake workflow is launched/i,
    /once public uploads are launched/i,
    /will remain unavailable until/i,
    /has not yet passed its end-to-end acceptance test/i,
    /until an official launch notice/i,
    /public submissions are not open yet/i,
    /evidence workflow is designed to/i,
    /safeguards are intended to include/i,
    /এখনো চালু হয়নি|এখনো চালু নয়/,
    /আনুষ্ঠানিক চালুর ঘোষণা না আসা পর্যন্ত/,
    /পরিকল্পিত প্রমাণ ব্যবস্থা|পরিকল্পিত নিরাপত্তা ব্যবস্থা/,
    /ভবিষ্যতে নিরাপদ তথ্য জমার ব্যবস্থা চালু হলে/,
    /আপলোড বন্ধ থাকবে/
  ];
  for (const [file, html] of publicPages) {
    for (const pattern of stale) {
      assert.doesNotMatch(html, pattern, `${file} still contains ${pattern}`);
    }
  }
});

test("privacy notice states the live workflow in both languages", () => {
  for (const fact of [
    "public submissions are open",
    "Evidence uploads are open",
    "15 minutes",
    "up to 3 files",
    "10 MB each",
    "private Cloudflare R2",
    "Bouncer",
    "90 days",
    "Creating a citizen account is optional",
    "Resend",
    "salted one-way hash",
    "human verification, privacy and risk review, and administrator approval",
    "Last updated: 30 December 2026"
  ]) assert.ok(privacy.includes(fact), `missing English fact: ${fact}`);
  for (const fact of [
    "তথ্য জমার ফর্ম চালু আছে",
    "প্রমাণের ফাইল আপলোড চালু আছে",
    "১৫ মিনিটের মধ্যে",
    "সর্বোচ্চ ৩টি ফাইল",
    "১০ মেগাবাইট",
    "Cloudflare R2",
    "Bouncer",
    "৯০ দিন",
    "নাগরিক অ্যাকাউন্ট খোলা বাধ্যতামূলক নয়",
    "Resend",
    "মানুষের যাচাই, গোপনীয়তা ও ঝুঁকি পর্যালোচনা এবং প্রশাসকের অনুমোদন",
    "সর্বশেষ হালনাগাদ: ৩০ ডিসেম্বর ২০২৬"
  ]) assert.ok(privacy.includes(fact), `missing Bengali fact: ${fact}`);
  assert.doesNotMatch(privacy, /(?<!cannot )guarantee anonymity|(?<!কোনো অনলাইন সেবাই সম্পূর্ণ নিরাপত্তা বা )পরিচয় গোপন থাকার নিশ্চয়তা দেওয়া হয়(?! না)/);
});

test("privacy banner is open by default and only swaps to closed on explicit server confirmation", () => {
  assert.match(privacy, /id="privacy-notice-en" data-closed="[^"]*currently closed/);
  assert.match(privacy, /id="privacy-notice-bn" data-closed="[^"]*বন্ধ আছে/);
  assert.match(privacyScript, /config\.formExposed !== false\) return;/);
  assert.match(privacyScript, /notice\.dataset\.closed/);
  assert.doesNotMatch(privacyScript, /dataset\.open/);
});

test("homepage closed-state card uses current wording and account status-email truth", () => {
  const index = read("index.html");
  assert.match(index, /Public submissions are currently closed/);
  assert.match(index, /If you submit without an account, no decision will be sent to you/);
  assert.match(index, /may receive a status email/);
  const bn = (index.match(/data-bn="/g) || []).length;
  const en = (index.match(/data-en="/g) || []).length;
  assert.equal(bn, en, "homepage bilingual parity");
});
