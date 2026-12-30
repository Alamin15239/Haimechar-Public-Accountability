"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const html = read("account.html");
const js = read("account.js");
const css = read("account.css");
const BENGALI = /[\u0980-\u09FF]/;

function dictionaryBlock(name) {
  const start = js.indexOf("const " + name + "={");
  assert.ok(start >= 0, name + " dictionary exists");
  const end = js.indexOf("\n};", start);
  assert.ok(end > start, name + " dictionary closes");
  return js.slice(start, end);
}

test("account page defaults to Bengali with the homepage language switch", () => {
  assert.match(html, /<html lang="bn">/);
  assert.match(html, /<title>[^<]*[\u0980-\u09FF][^<]*<\/title>/);
  assert.match(html, /id="language-bn"[^>]*aria-pressed="true"[^>]*>বাংলা</);
  assert.match(html, /id="language-en"[^>]*aria-pressed="false"[^>]*>English</);
  // Same persisted choice as the homepage, applied on load.
  assert.match(js, /localStorage\.getItem\("haimechar-language"\)/);
  assert.match(js, /localStorage\.setItem\("haimechar-language",next\)/);
  assert.match(js, /applyLanguage\(language\);/);
  assert.match(js, /document\.documentElement\.lang=next/);
  assert.match(css, /\.lang\[aria-pressed="true"\]/);
  assert.match(css, /\.lang\{[^}]*min-height:48px/);
});

test("static account copy has full data-bn/data-en parity", () => {
  const bn = html.match(/data-bn="[^"]*"/g) || [];
  const en = html.match(/data-en="[^"]*"/g) || [];
  assert.equal(bn.length, en.length, "every Bengali string has an English twin");
  assert.ok(bn.length >= 40, "account page is comprehensively translated, got " + bn.length);
  for (const attr of bn) assert.match(attr, BENGALI, "data-bn is Bengali: " + attr.slice(0, 60));
  // No English-only visible text outside data-en attributes, apart from the
  // brand, the bilingual skip link and the language buttons themselves.
  const visible = html
    .replace(/data-en="[^"]*"/g, "")
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, "\n");
  const englishLines = visible.split("\n").map((line) => line.trim())
    .filter((line) => /^[A-Za-z][A-Za-z ,.'’()/-]+$/.test(line))
    .filter((line) => !["HAIMECHAR", "PUBLIC ACCOUNTABILITY", "English"].includes(line));
  assert.deepEqual(englishLines, [], "English-only visible lines remain");
});

test("dynamic dictionaries are complete Bengali/English pairs", () => {
  for (const name of ["STRINGS", "STATUS_LABELS", "CATEGORY_LABELS", "EVENT_LABELS"]) {
    const block = dictionaryBlock(name);
    const pairs = [...block.matchAll(/:\["([^"]*)","([^"]*)"\]/g)];
    assert.ok(pairs.length >= 5, name + " has entries");
    for (const [, bn, en] of pairs) {
      assert.match(bn, BENGALI, name + " Bengali entry: " + bn);
      assert.match(en, /[A-Za-z]/, name + " English entry: " + en);
    }
  }
  // All report statuses and intake categories are covered.
  for (const status of ["received", "under_review", "verification", "referred", "resolved", "rejected"]) {
    assert.match(dictionaryBlock("STATUS_LABELS"), new RegExp(status + ":\\["));
  }
  for (const category of ["public_services", "roads", "procurement", "corruption", "land", "education", "health", "environment", "other"]) {
    assert.match(dictionaryBlock("CATEGORY_LABELS"), new RegExp(category + ":\\["));
  }
  assert.match(js, /toLocaleString\("bn-BD"\)/, "Bengali dates use the bn locale");
});

test("every citizen API message the client can display has a Bengali mapping", () => {
  const handlersDir = path.join(root, "api/_lib/citizen-handlers");
  const serverTexts = new Set();
  for (const file of fs.readdirSync(handlersDir)) {
    const source = fs.readFileSync(path.join(handlersDir, file), "utf8");
    for (const match of source.matchAll(/(?:error|message)\s*:\s*"([^"]+)"/g)) serverTexts.add(match[1]);
    for (const match of source.matchAll(/error\s*:\s*token\?"([^"]+)":"([^"]+)"/g)) {
      serverTexts.add(match[1]); serverTexts.add(match[2]);
    }
  }
  assert.ok(serverTexts.size >= 30, "collected server messages: " + serverTexts.size);
  const mapping = dictionaryBlock("SERVER_MESSAGES");
  for (const text of serverTexts) {
    assert.ok(mapping.includes(JSON.stringify(text) + ":"),
      "missing Bengali mapping for server message: " + text);
  }
  for (const [, bn] of mapping.matchAll(/":"([^"]*)"/g)) {
    assert.match(bn, BENGALI, "server mapping value is Bengali");
  }
});

test("no hard-coded English user strings remain outside the dictionaries", () => {
  let rest = js;
  for (const name of ["STRINGS", "STATUS_LABELS", "CATEGORY_LABELS", "EVENT_LABELS", "SERVER_MESSAGES"]) {
    rest = rest.replace(dictionaryBlock(name), "");
  }
  rest = rest.replace(/\/\/[^\n]*/g, "");
  const offenders = [...rest.matchAll(/"([A-Z][a-z]+(?: [a-z]+)+[^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(offenders, [], "hard-coded English strings: " + offenders.join(" | "));
  // Dialogs and server text always pass through the translators.
  assert.match(js, /window\.confirm\(t\("confirmDelete"/);
  assert.doesNotMatch(js, /window\.(?:alert|confirm)\("[A-Za-z]/);
  assert.doesNotMatch(js, /textContent=(?:error\.message|result\.message|notification\.message)/);
});

test("translation helpers work in both languages with English fallback", () => {
  const slice = (from, to) => js.slice(js.indexOf(from), js.indexOf(to));
  const code = [
    dictionaryBlock("STRINGS") + "\n};",
    dictionaryBlock("STATUS_LABELS") + "\n};",
    dictionaryBlock("SERVER_MESSAGES") + "\n};",
    slice("function t(", "function statusLabel("),
    slice("function statusLabel(", "function categoryLabel("),
    slice("function translateServer(", "// Status lines")
  ].join("\n");
  const run = (language, expression) =>
    vm.runInNewContext("let language=" + JSON.stringify(language) + ";\n" + code + "\n" + expression);
  assert.equal(run("bn", 't("markRead")'), "পড়া হয়েছে বলে চিহ্নিত করুন");
  assert.equal(run("en", 't("markRead")'), "Mark as read");
  assert.equal(run("bn", 'statusLabel("under_review")'), "পর্যালোচনা চলছে");
  assert.equal(run("en", 'statusLabel("under_review")'), "Under review");
  assert.equal(run("bn", 'translateServer("Invalid email or password.")'), "ইমেইল বা পাসওয়ার্ড সঠিক নয়।");
  assert.equal(run("en", 'translateServer("Invalid email or password.")'), "Invalid email or password.");
  // Stored status-change notifications translate with the reference kept.
  assert.match(run("bn", 'translateServer("Your report HCP-ABC123 status is now resolved.")'), /HCP-ABC123.*নিষ্পত্তি/);
  // Unknown server text falls back unchanged rather than disappearing.
  assert.equal(run("bn", 'translateServer("Some new server text.")'), "Some new server text.");
});
