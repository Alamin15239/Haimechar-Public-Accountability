(() => {
  const button = document.getElementById("language");
  const year = document.getElementById("year");
  const menuButton = document.getElementById("menu-toggle");
  const nav = document.getElementById("primary-navigation");
  let language = "bn";

  year.textContent = new Date().getFullYear();

  try {
    const saved = localStorage.getItem("haimechar-language");
    if (saved === "bn" || saved === "en") language = saved;
  } catch (_) {}

  function setLanguage(next) {
    language = next;
    document.documentElement.lang = next;
    document.body.classList.toggle("lang-en", next === "en");
    document.querySelectorAll("[data-bn][data-en]").forEach((node) => {
      const value = node.dataset[next];
      if (value !== undefined) node.innerHTML = value;
    });
    button.textContent = next === "bn" ? "EN" : "বাংলা";
    button.setAttribute("aria-label", next === "bn" ? "Switch to English" : "বাংলায় পরিবর্তন করুন");
    document.title = next === "bn"
      ? "হাইমচর জনস্বার্থ ও দুর্নীতি পর্যবেক্ষণ | Haimechar Public Accountability"
      : "Haimechar Public Accountability Portal | Haimchar, Chandpur";
    try { localStorage.setItem("haimechar-language", next); } catch (_) {}
  }

  button.addEventListener("click", () => setLanguage(language === "bn" ? "en" : "bn"));

  function closeMenu() {
    nav.classList.remove("is-open");
    menuButton.setAttribute("aria-expanded", "false");
    menuButton.setAttribute("aria-label", language === "bn" ? "মেনু খুলুন" : "Open navigation menu");
  }
  menuButton.addEventListener("click", () => {
    const isOpen = nav.classList.toggle("is-open");
    menuButton.setAttribute("aria-expanded", String(isOpen));
    menuButton.setAttribute("aria-label", isOpen
      ? (language === "bn" ? "মেনু বন্ধ করুন" : "Close navigation menu")
      : (language === "bn" ? "মেনু খুলুন" : "Open navigation menu"));
  });
  nav.querySelectorAll("a").forEach((link) => link.addEventListener("click", closeMenu));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
  });
  document.addEventListener("click", (event) => {
    if (!nav.contains(event.target) && !menuButton.contains(event.target)) closeMenu();
  });

  setLanguage(language);

  const list = document.getElementById("public-report-list");
  if (list) {
    fetch("/api/public-reports", { headers: { Accept: "application/json" } })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Unavailable")))
      .then((payload) => {
        if (!Array.isArray(payload.reports) || payload.reports.length === 0) return;
        const container = document.createElement("div");
        container.className = "published-report-cards";
        payload.reports.forEach((report) => {
          const card = document.createElement("article");
          card.className = "published-report-card";
          const category = document.createElement("span");
          category.className = "published-report-category";
          category.textContent = String(report.category || "Public interest").replaceAll("_", " ");
          const heading = document.createElement("h3");
          heading.textContent = report.title || "Public report";
          const summary = document.createElement("p");
          summary.textContent = report.public_summary || "";
          const reference = document.createElement("small");
          reference.textContent = "Reference: " + String(report.reference_code || "");
          card.append(category, heading, summary, reference);
          container.append(card);
        });
        list.replaceChildren(container);
      })
      .catch(() => {});
  }
})();