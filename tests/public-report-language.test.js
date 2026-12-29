"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("published report cards and introduction follow the selected language", async () => {
  function element() {
    const handlers = {};
    const classes = new Set();
    return {
      dataset: {},
      children: [],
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
      setAttribute: () => {},
      addEventListener: (name, handler) => { handlers[name] = handler; },
      click: () => handlers.click(),
      querySelectorAll: () => [],
      contains: () => false,
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; }
    };
  }
  const elements = Object.fromEntries([
    "language", "year", "menu-toggle", "primary-navigation",
    "public-report-list", "public-reports-intro", "f-category"
  ].map((id) => [id, element()]));
  elements["f-category"].options = [
    { value: "roads", dataset: { bn: "রাস্তা", en: "Roads" } }
  ];
  const document = {
    getElementById: (id) => elements[id] || null,
    createElement: element,
    querySelectorAll: () => [],
    documentElement: {},
    body: element(),
    addEventListener: () => {}
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../script.js"), "utf8"), {
    document,
    window: {},
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: async () => ({
      ok: true,
      json: async () => ({ reports: [{ category: "roads", title: "Example", reference_code: "R1" }] })
    })
  });
  await new Promise((resolve) => setImmediate(resolve));
  const card = () => elements["public-report-list"].children[0].children[0];
  assert.equal(card().children[0].textContent, "রাস্তা");
  assert.equal(card().children[3].textContent, "রেফারেন্স: R1");
  assert.equal(elements["public-reports-intro"].textContent, elements["public-reports-intro"].dataset.bn);
  elements.language.click();
  assert.equal(card().children[0].textContent, "Roads");
  assert.equal(card().children[3].textContent, "Reference: R1");
  assert.ok(elements["public-reports-intro"].dataset.en);
});
