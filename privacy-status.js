// Keeps the privacy notice's status banner truthful: the static page states that
// submissions are not open; it is replaced only when the server confirms that
// the public form has been launched. Fails closed on any error.
(() => {
  fetch("/api/config", { cache: "no-store", headers: { Accept: "application/json" } })
    .then((response) => (response.ok ? response.json() : null))
    .then((config) => {
      if (!config || config.formExposed !== true) return;
      for (const id of ["privacy-notice-en", "privacy-notice-bn"]) {
        const notice = document.getElementById(id);
        if (notice && notice.dataset.open) notice.innerHTML = notice.dataset.open;
      }
    })
    .catch(() => {});
})();
