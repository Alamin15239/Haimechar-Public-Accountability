"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createPage() {
  function element() {
    const classes = new Set();
    const handlers = {};
    const attributes = {};
    return {
      classList: {
        contains: (name) => classes.has(name),
        remove: (name) => classes.delete(name),
        toggle: (name, force) => {
          const enabled = force === undefined ? !classes.has(name) : force;
          if (enabled) classes.add(name);
          else classes.delete(name);
          return enabled;
        }
      },
      setAttribute: (name, value) => { attributes[name] = value; },
      getAttribute: (name) => attributes[name],
      addEventListener: (name, handler) => { handlers[name] = handler; },
      click: () => handlers.click(),
      querySelectorAll: () => [],
      contains: () => false
    };
  }
  const elements = Object.fromEntries(
    ["language-bn", "language-en", "year", "menu-toggle", "primary-navigation"].map((id) => [id, element()])
  );
  const document = {
    getElementById: (id) => elements[id] || null,
    querySelectorAll: () => [],
    documentElement: {},
    body: element(),
    addEventListener: () => {}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../script.js"), "utf8"), {
    document,
    window: {},
    localStorage: { getItem: () => null, setItem: () => {} }
  });
  return elements;
}

test("menu label follows language and expanded state", () => {
  const elements = createPage();
  const menu = elements["menu-toggle"];
  assert.equal(menu.getAttribute("aria-label"), "মেনু খুলুন");
  assert.equal(elements["language-bn"].getAttribute("aria-pressed"), "true");
  assert.equal(elements["language-en"].getAttribute("aria-pressed"), "false");
  elements["language-en"].click();
  assert.equal(elements["language-bn"].getAttribute("aria-pressed"), "false");
  assert.equal(elements["language-en"].getAttribute("aria-pressed"), "true");
  assert.equal(menu.getAttribute("aria-label"), "Open navigation menu");
  menu.click();
  assert.equal(menu.getAttribute("aria-expanded"), "true");
  assert.equal(menu.getAttribute("aria-label"), "Close navigation menu");
  elements["language-bn"].click();
  assert.equal(menu.getAttribute("aria-label"), "মেনু বন্ধ করুন");
  menu.click();
  assert.equal(menu.getAttribute("aria-expanded"), "false");
  assert.equal(menu.getAttribute("aria-label"), "মেনু খুলুন");
});
