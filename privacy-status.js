// Keeps the privacy notice's status banner truthful: the site has launched, so
// the static page states that submissions are open; it is replaced with the
// closed notice only when the server confirms the public form is closed.
// On any fetch error the launched (open) notice stays.
(() => {
  fetch("/api/config", { cache: "no-store", headers: { Accept: "application/json" } })
    .then((response) => (response.ok ? response.json() : null))
    .then((config) => {
      if (!config || config.formExposed !== false) return;
      for (const id of ["privacy-notice-en", "privacy-notice-bn"]) {
        const notice = document.getElementById(id);
        if (notice && notice.dataset.closed) notice.innerHTML = notice.dataset.closed;
      }
    })
    .catch(() => {});
})();
