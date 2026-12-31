(() => {
  const languageButtons = { bn: document.getElementById("language-bn"), en: document.getElementById("language-en") };
  const year = document.getElementById("year");
  const menuButton = document.getElementById("menu-toggle");
  const nav = document.getElementById("primary-navigation");
  let language = "bn";
  const languageListeners = new Set();

  year.textContent = new Date().getFullYear();

  try {
    const saved = localStorage.getItem("haimechar-language");
    if (saved === "bn" || saved === "en") language = saved;
  } catch (_) {}

  // Static bilingual copy lives in data-bn/data-en attributes. Dynamic regions
  // register a listener so the toggle also covers validation, status and upload
  // messages that are created after the page loads.
  function applyTranslations(root) {
    root.querySelectorAll("[data-bn][data-en]").forEach((node) => {
      const value = node.dataset[language];
      if (value !== undefined) node.innerHTML = value;
    });
  }

  function setLanguage(next) {
    language = next;
    document.documentElement.lang = next;
    document.body.classList.toggle("lang-en", next === "en");
    applyTranslations(document);
    for (const [code, btn] of Object.entries(languageButtons)) {
      if (btn) btn.setAttribute("aria-pressed", String(code === next));
    }
    nav.setAttribute("aria-label", next === "bn" ? "প্রধান মেনু" : "Main navigation");
    updateMenuLabel();
    document.title = next === "bn"
      ? "জনস্বার্থ — সারা বাংলাদেশ | Jonosartho"
      : "Jonosartho | Public accountability across Bangladesh";
    try { localStorage.setItem("haimechar-language", next); } catch (_) {}
    languageListeners.forEach((listener) => listener());
  }

  for (const [code, btn] of Object.entries(languageButtons)) {
    if (btn) btn.addEventListener("click", () => setLanguage(code));
  }

  function updateMenuLabel() {
    menuButton.setAttribute("aria-label", nav.classList.contains("is-open")
      ? (language === "bn" ? "মেনু বন্ধ করুন" : "Close navigation menu")
      : (language === "bn" ? "মেনু খুলুন" : "Open navigation menu"));
  }

  function closeMenu() {
    nav.classList.remove("is-open");
    menuButton.setAttribute("aria-expanded", "false");
    updateMenuLabel();
  }
  menuButton.addEventListener("click", () => {
    const isOpen = nav.classList.toggle("is-open");
    menuButton.setAttribute("aria-expanded", String(isOpen));
    updateMenuLabel();
  });
  nav.querySelectorAll("a").forEach((link) => link.addEventListener("click", closeMenu));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && nav.classList.contains("is-open")) {
      closeMenu();
      menuButton.focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (!nav.contains(event.target) && !menuButton.contains(event.target)) closeMenu();
  });

  setLanguage(language);

  /* Geography (division/district) shared data; absent script = no filters,
     form selects stay empty and geography is simply not submitted. */
  const geo = window.JonosarthoGeography || null;
  function fillDivisions(select, allLabel) {
    if (!select || !geo) return;
    const current = select.value;
    select.replaceChildren(new Option(allLabel, ""));
    for (const d of geo.DIVISIONS) select.append(new Option(language === "en" ? d.en : d.bn, d.slug));
    select.value = current;
  }
  function fillDistricts(select, divisionSlug, allLabel) {
    if (!select || !geo) return;
    const current = select.value;
    select.replaceChildren(new Option(allLabel, ""));
    const divisions = divisionSlug ? [geo.division(divisionSlug)].filter(Boolean) : geo.DIVISIONS;
    for (const d of divisions) {
      const group = document.createElement("optgroup");
      group.label = language === "en" ? d.en : d.bn;
      for (const x of d.districts) group.append(new Option(language === "en" ? x.en : x.bn, x.slug));
      select.append(group);
    }
    if ([...select.options].some((o) => o.value === current)) select.value = current;
  }
  const formDivision = document.getElementById("f-division");
  const formDistrict = document.getElementById("f-district");
  const filterDivision = document.getElementById("filter-division");
  const filterDistrict = document.getElementById("filter-district");
  function refreshGeoSelects() {
    fillDivisions(formDivision, language === "en" ? "— Choose division —" : "— বিভাগ বেছে নিন —");
    fillDistricts(formDistrict, formDivision ? formDivision.value : "", language === "en" ? "— Choose district —" : "— জেলা বেছে নিন —");
    fillDivisions(filterDivision, language === "en" ? "All divisions" : "সব বিভাগ");
    fillDistricts(filterDistrict, filterDivision ? filterDivision.value : "", language === "en" ? "All districts" : "সব জেলা");
  }
  if (formDivision) formDivision.addEventListener("change", () => {
    if (formDistrict) formDistrict.value = "";
    refreshGeoSelects();
  });
  refreshGeoSelects();
  languageListeners.add(refreshGeoSelects);

  const list = document.getElementById("public-report-list");
  if (list) {
    let allReports = [];
    const renderReports = () => {
      const div = filterDivision ? filterDivision.value : "";
      const dist = filterDistrict ? filterDistrict.value : "";
      const reports = allReports.filter((r) =>
        (!div || r.division === div) && (!dist || r.district === dist));
      if (!reports.length) {
        const empty = document.createElement("p");
        empty.className = "form-note";
        empty.textContent = allReports.length
          ? (language === "bn" ? "এই এলাকায় এখনো কোনো যাচাইকৃত প্রতিবেদন নেই।" : "No verified reports in this area yet.")
          : (language === "bn" ? "এখনো কোনো যাচাইকৃত প্রতিবেদন নেই।" : "No verified reports yet.");
        list.replaceChildren(empty);
        return;
      }
      const container = document.createElement("div");
      container.className = "published-report-cards";
      reports.forEach((report) => {
        const card = document.createElement("article");
        card.className = "published-report-card";
        const category = document.createElement("span");
        category.className = "published-report-category";
        category.textContent = String(report.category || "Public interest").replaceAll("_", " ");
        category.lang = "en";
        const heading = document.createElement("h3");
        heading.textContent = report.title || "Public report";
        const summary = document.createElement("p");
        summary.textContent = report.public_summary || "";
        const reference = document.createElement("small");
        reference.textContent = (language === "bn" ? "রসিদ নম্বর: " : "Reference: ") + String(report.reference_code || "");
        card.append(category, heading, summary);
        const geoLabel = geo ? geo.label(report.division, report.district, language) : "";
        const place = [report.upazila_area, geoLabel].filter(Boolean).join(" · ");
        if (place) {
          const geoLine = document.createElement("span");
          geoLine.className = "published-report-geo";
          geoLine.textContent = place;
          card.append(geoLine);
        }
        card.append(reference);
        container.append(card);
      });
      list.replaceChildren(container);
    };
    if (filterDivision) filterDivision.addEventListener("change", () => { refreshGeoSelects(); renderReports(); });
    if (filterDistrict) filterDistrict.addEventListener("change", renderReports);
    languageListeners.add(() => { if (allReports.length) renderReports(); });
    fetch("/api/public-reports", { headers: { Accept: "application/json" } })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Unavailable")))
      .then((payload) => {
        if (!Array.isArray(payload.reports) || payload.reports.length === 0) return;
        allReports = payload.reports;
        renderReports();
      })
      .catch(() => {});
  }

  /* ------------------------------------------------------------------ *
   * Public report intake
   *
   * The static page shows the "currently closed" status card. The form is only
   * revealed when the server confirms that the public form has been launched,
   * so a missing, slow or failing config response always fails closed.
   * ------------------------------------------------------------------ */
  const intake = window.HaimecharIntake;
  const evidence = window.HaimecharEvidence;
  if (intake && evidence) initIntake();

  function initIntake() {
    const statusCard = document.getElementById("intake-status");
    const form = document.getElementById("report-form");
    const result = document.getElementById("submission-result");
    const alertBox = document.getElementById("form-alert");
    const submitButton = document.getElementById("report-submit");
    const turnstileSlot = document.getElementById("turnstile-widget");
    const turnstileError = document.getElementById("turnstile-error");
    const evidenceInput = document.getElementById("evidence-input");
    const evidenceList = document.getElementById("evidence-list");
    if (!statusCard || !form || !result || !submitButton || !turnstileSlot) return;

    const fields = ["category", "title", "description", "date", "location", "division", "district", "upazilaArea", "name", "email", "phone"];
    const input = (name) => document.getElementById("f-" + name);
    const t = (key, params) => intake.t(language, key, params);

    let submissionKey = intake.createSubmissionKey();
    let turnstileWidget = null;
    let turnstileReady = false;
    let submitting = false;
    let uploadState = null;

    // Report text is never written to localStorage or sessionStorage: it stays
    // in the form controls only, for as long as the page is open.
    function readForm() {
      return {
        category: input("category").value,
        title: input("title").value,
        description: input("description").value,
        incidentDate: input("date").value,
        location: input("location").value,
        division: input("division") ? input("division").value : "",
        district: input("district") ? input("district").value : "",
        upazilaArea: input("upazilaArea") ? input("upazilaArea").value : "",
        name: input("name").value,
        email: input("email").value,
        phone: input("phone").value,
        website: document.getElementById("f-website").value,
        contactConsent: document.getElementById("f-contact-consent").checked,
        publicationConsent: document.getElementById("f-publication-consent").checked
      };
    }

    function revealForm() {
      statusCard.classList.add("hidden");
      form.classList.remove("hidden");
      // Launch copy replaces the static "currently closed" wording in both languages.
      const notice = document.getElementById("notice-bar-text");
      const cta = document.getElementById("nav-cta");
      const updateLaunchCopy = () => {
        if (notice) notice.textContent = t("notice_open");
        if (cta) cta.textContent = t("nav_cta_open");
      };
      updateLaunchCopy();
      languageListeners.add(updateLaunchCopy);
      submitButton.textContent = language === "bn" ? "গোপনে জমা দিন" : "Submit privately";
    }

    function setFieldError(name, messageKey) {
      const element = document.getElementById("f-" + name + "-error");
      const control = input(name) || document.getElementById("f-" + name);
      if (!element) return;
      element.textContent = messageKey ? t(messageKey) : "";
      element.classList.toggle("hidden", !messageKey);
      if (control) {
        if (messageKey) control.setAttribute("aria-invalid", "true");
        else control.removeAttribute("aria-invalid");
      }
    }

    function announce(message) {
      const region = document.getElementById("form-status");
      if (region) region.textContent = message;
    }

    function showAlert(messageKey, params) {
      alertBox.textContent = t(messageKey, params);
      alertBox.dataset.key = messageKey;
      alertBox.dataset.params = JSON.stringify(params || null);
      alertBox.className = "form-alert";
      alertBox.classList.remove("hidden");
      announce(alertBox.textContent);
      alertBox.focus();
    }

    function hideAlert() {
      alertBox.classList.add("hidden");
      alertBox.textContent = "";
      delete alertBox.dataset.key;
      delete alertBox.dataset.params;
      const summary = document.getElementById("error-summary");
      if (summary) summary.classList.add("hidden");
    }

    function clearErrors() {
      for (const name of fields) setFieldError(name, null);
      setFieldError("contact-consent", null);
      turnstileError.classList.add("hidden");
      hideAlert();
    }

    const fieldLabels = {
      category: ["বিষয়", "Topic"], title: ["সংক্ষিপ্ত শিরোনাম", "Short title"],
      description: ["কী ঘটেছে", "What happened"], date: ["ঘটনার তারিখ", "Date"],
      location: ["নির্দিষ্ট স্থান", "Specific place"], division: ["বিভাগ", "Division"],
      district: ["জেলা", "District"], upazilaArea: ["উপজেলা / এলাকা", "Upazila / area"], name: ["নাম", "Name"], email: ["ইমেইল", "Email"],
      phone: ["ফোন", "Phone"], "contact-consent": ["যোগাযোগের সম্মতি", "Contact consent"],
      turnstile: ["নিরাপত্তা পরীক্ষা", "Security check"]
    };

    function renderErrors(rawErrors, options = {}) {
      // Validation uses "incidentDate"; the control/error ids use "date".
      const errors = { ...rawErrors };
      if (errors.incidentDate) { errors.date = errors.incidentDate; delete errors.incidentDate; }
      for (const name of fields) setFieldError(name, errors[name] || null);
      setFieldError("contact-consent", errors.contactConsent || null);
      if (errors.turnstile) {
        turnstileError.textContent = t(errors.turnstile);
        turnstileError.classList.remove("hidden");
      } else {
        turnstileError.classList.add("hidden");
      }
      // Error summary: one place that lists every problem, with links that
      // move focus straight to the field. Shown only for real problems.
      const summary = document.getElementById("error-summary");
      const list = document.getElementById("error-summary-list");
      const entries = Object.entries(errors).filter(([, key]) => key);
      if (summary && list) {
        list.replaceChildren();
        for (const [name, key] of entries) {
          const targetId = name === "turnstile" ? "turnstile-widget"
            : name === "contactConsent" ? "f-contact-consent" : "f-" + name;
          const labelName = name === "contactConsent" ? "contact-consent" : name;
          const item = document.createElement("li");
          const link = document.createElement("a");
          link.href = "#" + targetId;
          link.textContent = (fieldLabels[labelName] ? fieldLabels[labelName][language === "en" ? 1 : 0] : labelName) + ": " + t(key);
          link.addEventListener("click", (event) => {
            event.preventDefault();
            const target = document.getElementById(targetId);
            if (target) {
              if (!target.hasAttribute("tabindex") && !/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(target.tagName)) {
                target.setAttribute("tabindex", "-1");
              }
              target.focus();
              target.scrollIntoView({ block: "center" });
            }
          });
          item.append(link);
          list.append(item);
        }
        summary.classList.toggle("hidden", entries.length === 0);
        if (entries.length && options.focus !== false) summary.focus();
      }
    }

    languageListeners.add(() => {
      if (!form.classList.contains("hidden")) {
        submitButton.textContent = submitting ? t("submitting") : (language === "bn" ? "গোপনে জমা দিন" : "Submit privately");
        const summary = document.getElementById("error-summary");
        if (summary && !summary.classList.contains("hidden")) {
          renderErrors(intake.validateReportForm(readForm()), { focus: false });
        }
      }
      if (!alertBox.classList.contains("hidden") && alertBox.dataset.key) {
        alertBox.textContent = t(alertBox.dataset.key, JSON.parse(alertBox.dataset.params || "null"));
      }
    });

    function loadTurnstile(siteKey) {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      let finished = false;
      const fail = () => {
        if (finished) return;
        finished = true;
        turnstileError.textContent = t("turnstile_unavailable");
        turnstileError.classList.remove("hidden");
        submitButton.disabled = true;
      };
      script.addEventListener("error", fail);
      window.setTimeout(fail, 15000);
      window.onloadTurnstileCallback = () => {
        if (finished || !window.turnstile) return;
        finished = true;
        turnstileWidget = window.turnstile.render(turnstileSlot, {
          sitekey: siteKey,
          theme: "auto",
          // Turnstile has no Bengali interface; leave its language on automatic.
          callback: () => { turnstileReady = true; turnstileError.classList.add("hidden"); },
          "expired-callback": () => { turnstileReady = false; },
          "error-callback": () => { turnstileReady = false; fail(); }
        });
        submitButton.disabled = false;
      };
      script.addEventListener("load", () => {
        if (typeof window.onloadTurnstileCallback === "function") window.onloadTurnstileCallback();
      });
      document.head.append(script);
    }

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (submitting) return;
      clearErrors();
      const values = readForm();
      const errors = intake.validateReportForm(values);
      const token = turnstileWidget && window.turnstile ? window.turnstile.getResponse(turnstileWidget) : "";
      if (!token || !turnstileReady) errors.turnstile = "turnstile_missing";
      if (Object.keys(errors).length) return renderErrors(errors);

      submitting = true;
      announce(t("submitting"));
      submitButton.disabled = true;
      submitButton.setAttribute("aria-busy", "true");
      submitButton.textContent = t("submitting");
      let response;
      try {
        response = await fetch("/api/reports", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(intake.buildReportPayload({ ...values, turnstileToken: token }, { submissionKey }))
        });
      } catch (networkError) {
        submitting = false;
        submitButton.disabled = false;
        submitButton.removeAttribute("aria-busy");
        submitButton.textContent = language === "bn" ? "গোপনে জমা দিন" : "Submit privately";
        return showAlert("error_network");
      }

      let payload = null;
      try { payload = await response.json(); } catch (_) {}

      if (response.status === 201 || (response.status === 200 && payload && payload.accepted === true && payload.replayed === true)) {
        submitting = false;
        return showReceipt(payload);
      }

      if (response.status === 400 && payload && payload.error === "Security verification failed. Please try again.") {
        turnstileReady = false;
        if (turnstileWidget && window.turnstile) window.turnstile.reset(turnstileWidget);
      }
      const mapped = intake.mapIntakeError(response.status, response.headers || {});
      showAlert(mapped.key, mapped.params);
      if (window.turnstile && turnstileWidget && response.status !== 429) window.turnstile.reset(turnstileWidget);
      turnstileReady = false;
      submitting = false;
      submitButton.disabled = false;
      submitButton.removeAttribute("aria-busy");
      submitButton.textContent = language === "bn" ? "গোপনে জমা দিন" : "Submit privately";
    });

    function showReceipt(payload) {
      // A fresh submission gets a fresh key so the next report is not treated as a replay.
      if (!payload.replayed) submissionKey = intake.createSubmissionKey();
      form.classList.add("hidden");
      result.classList.remove("hidden");
      document.getElementById("receipt-code").textContent = String(payload.referenceCode || "");
      const replayed = document.getElementById("result-replayed");
      replayed.textContent = payload.replayed ? t("replayed") : "";
      replayed.classList.toggle("hidden", !payload.replayed);
      const panel = document.getElementById("evidence-panel");
      if (payload.uploadCapability && payload.uploadCapability.token) {
        uploadState = {
          token: payload.uploadCapability.token,
          expiresAt: new Date(payload.uploadCapability.expiresAt).getTime(),
          maxUploads: Number(payload.uploadCapability.maxUploads) || evidence.MAX_UPLOADS,
          used: 0,
          files: []
        };
        panel.classList.remove("hidden");
        renderEvidenceMeta();
        window.setTimeout(() => { if (uploadState) { renderEvidenceMeta(); } }, Math.max(0, uploadState.expiresAt - Date.now()) + 500);
      } else {
        panel.classList.add("hidden");
      }
      announce(language === "bn" ? "তথ্যটি গোপনে জমা হয়েছে। রসিদ নম্বর: " + String(payload.referenceCode || "") : "Your report has been received privately. Reference: " + String(payload.referenceCode || ""));
      result.focus();
      result.scrollIntoView({ block: "center" });
    }

    document.getElementById("report-reset").addEventListener("click", () => {
      result.classList.add("hidden");
      form.reset();
      uploadState = null;
      evidenceList.replaceChildren();
      evidenceRows.length = 0;
      clearErrors();
      turnstileReady = false;
      if (window.turnstile && turnstileWidget) window.turnstile.reset(turnstileWidget);
      form.classList.remove("hidden");
      input("category").focus();
    });

    /* ---------------- Evidence uploads (same-origin proxy) ------------- */
    function renderEvidenceMeta() {
      const meta = document.getElementById("evidence-meta");
      if (!uploadState || !meta) return;
      const expired = Date.now() >= uploadState.expiresAt;
      const remaining = Math.max(0, uploadState.maxUploads - uploadState.used);
      meta.textContent = evidence.t(language, "remaining", { count: remaining }) + " · " +
        evidence.t(language, "expires", { minutes: Math.max(0, Math.ceil((uploadState.expiresAt - Date.now()) / 60000)) });
      const chooser = document.querySelector(".evidence-choose");
      const expiredNow = expired || remaining <= 0;
      evidenceInput.disabled = expiredNow;
      if (chooser) {
        chooser.classList.toggle("is-disabled", expiredNow);
        chooser.setAttribute("aria-disabled", String(expiredNow));
      }
    }
    languageListeners.add(renderEvidenceMeta);
    languageListeners.add(() => {
      evidenceList.querySelectorAll(".evidence-item").forEach((item, index) => {
        const row = evidenceRows[index];
        if (row && row.outcome) row.status.textContent = evidence.t(language, row.outcome.state, row.outcome.params);
      });
    });

    const evidenceRows = [];
    function appendEvidenceRow(file) {
      const item = document.createElement("li");
      item.className = "evidence-item";
      const name = document.createElement("b");
      name.textContent = evidence.sanitizeFilename(file.name);
      const status = document.createElement("span");
      status.className = "evidence-status";
      const progress = document.createElement("progress");
      progress.max = 100;
      progress.value = 0;
      progress.setAttribute("aria-label", name.textContent);
      item.append(name, status, progress);
      evidenceList.append(item);
      const row = { item, status, progress, outcome: null };
      evidenceRows.push(row);
      return row;
    }

    function setRowState(row, state, params) {
      // Remember the outcome so the language toggle can re-render every row.
      row.outcome = { state, params };
      row.status.textContent = evidence.t(language, state, params);
      row.item.dataset.state = state;
      if (state === "uploading") {
        row.progress.value = params ? params.percent : 0;
        row.progress.classList.remove("hidden");
      } else {
        row.progress.classList.add("hidden");
      }
    }

    async function uploadFile(file) {
      const state = uploadState;
      const precheck = evidence.precheckFile(file, { remaining: state.maxUploads - state.used, expired: Date.now() >= state.expiresAt });
      const row = appendEvidenceRow(file);
      if (precheck) return setRowState(row, precheck);
      let inspected;
      try { inspected = await evidence.inspectFile(file); } catch { inspected = { ok: false, error: "unsupported" }; }
      if (!inspected.ok) return setRowState(row, inspected.error);
      state.used += 1;
      renderEvidenceMeta();
      setRowState(row, "uploading", { percent: 0 });
      let outcome;
      try {
        outcome = await evidence.uploadEvidence({
          xhrFactory: () => new XMLHttpRequest(),
          token: state.token,
          contentType: inspected.contentType,
          filename: evidence.sanitizeFilename(file.name),
          body: file,
          onProgress: (percent) => setRowState(row, "uploading", { percent })
        });
      } catch {
        outcome = { status: "failed" };
      }
      if (outcome.status === "expired" || outcome.status === "too_many") {
        state.used = Math.max(0, state.used - 1);
      }
      renderEvidenceMeta();
      // The server reports the scan outcome in the same response. Only an
      // explicit clean verdict is shown as received; everything else stays
      // pending, rejected or failed and the file is never downloadable.
      if (["clean", "pending", "rejected", "failed", "expired", "too_large", "empty", "unsupported", "network", "unavailable"].includes(outcome.status)) {
        setRowState(row, outcome.status);
      } else {
        setRowState(row, "failed");
      }
    }

    evidenceInput.addEventListener("change", () => {
      const chosen = Array.from(evidenceInput.files || []);
      evidenceInput.value = "";
      if (!uploadState || !chosen.length) return;
      for (const file of chosen) uploadFile(file);
    });

    /* ---------------- Boot: ask the server whether the form is live ----- */
    (async () => {
      let config = null;
      try {
        const response = await fetch("/api/config", { cache: "no-store", headers: { Accept: "application/json" } });
        if (response.ok) config = await response.json();
      } catch (_) {}
      if (!config || config.formExposed !== true || typeof config.turnstileSiteKey !== "string" || !config.turnstileSiteKey) {
        // Keep the truthful static "currently closed" card: the form is hidden unless
        // the server explicitly confirms that it has been launched.
        return;
      }
      revealForm();
      const dateInput = input("date");
      if (dateInput) dateInput.max = new Date().toISOString().slice(0, 10);
      loadTurnstile(config.turnstileSiteKey);
    })();
  }
})();
