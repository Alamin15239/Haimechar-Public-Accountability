/* Motion (vanilla sibling of Framer Motion) micro-animations.
   Rules: content is fully visible without JS or if this fails; initial
   states are set from JS only, immediately before animating. Reduced
   motion / Save-Data disables everything. Never animates form errors,
   status messages, or focus movement. */
(function () {
  "use strict";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var conn = navigator.connection;
  if (conn && conn.saveData) return;

  function load() {
    var s = document.createElement("script");
    s.src = "/assets/vendor/motion.min.js";
    s.onload = function () { if (window.Motion) run(window.Motion); };
    document.head.appendChild(s);
  }
  if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: 2000 });
  else window.addEventListener("load", function () { setTimeout(load, 200); });

  function run(M) {
    var animate = M.animate, inView = M.inView, stagger = M.stagger, hover = M.hover;
    var spring = { type: "spring", stiffness: 260, damping: 26 };

    /* Hero entrance (home only; elements exist-check keeps account safe). */
    var heroBits = document.querySelectorAll(".hero-copy > *, .hero-bottom");
    if (heroBits.length) {
      animate(heroBits, { opacity: [0, 1], y: [22, 0] },
        { duration: 0.7, delay: stagger(0.09), easing: [0.22, 1, 0.36, 1] });
    }

    /* Scroll reveal + stagger for heads and card groups. */
    var groups = [
      ".section-head", ".quick-points article", ".principles article",
      ".steps article", ".published-report-card", ".empty-state",
      ".how-to", ".topics b", ".faq-list details",
      ".panel", ".item", ".tabs button"
    ];
    groups.forEach(function (sel) {
      document.querySelectorAll(sel).forEach(function (el, idx) {
        /* Already on screen at load: leave untouched, no flash of hidden. */
        if (el.getBoundingClientRect().top < window.innerHeight) return;
        el.style.opacity = "0";
        inView(el, function () {
          animate(el, { opacity: [0, 1], y: [26, 0] },
            { duration: 0.65, delay: Math.min(idx, 6) * 0.07, easing: [0.22, 1, 0.36, 1] })
            .finished.then(function () { el.style.opacity = ""; el.style.transform = ""; });
        }, { margin: "0px 0px -8% 0px" });
      });
    });

    /* Hover springs on cards (pointer-fine only; CSS handles the rest). */
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches && hover) {
      document.querySelectorAll(".principles article, .steps article, .published-report-card, .item")
        .forEach(function (el) {
          hover(el, function () {
            animate(el, { y: -4 }, spring);
            return function () { animate(el, { y: 0 }, spring); };
          });
        });
    }

    /* Account tab panels: gentle fade/slide when a panel becomes visible.
       Observes hidden-attribute changes only; focus logic untouched. */
    document.querySelectorAll(".auth-form, #recovery-panel, #report-detail").forEach(function (panel) {
      new MutationObserver(function () {
        if (!panel.hidden) animate(panel, { opacity: [0, 1], y: [10, 0] }, { duration: 0.35, easing: "ease-out" });
      }).observe(panel, { attributes: true, attributeFilter: ["hidden"] });
    });
  }
})();
