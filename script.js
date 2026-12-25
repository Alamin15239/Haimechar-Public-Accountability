(() => {
  const button = document.getElementById("language");
  const year = document.getElementById("year");
  let language = "bn";
  year.textContent = new Date().getFullYear();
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
  }
  button.addEventListener("click", () => setLanguage(language === "bn" ? "en" : "bn"));
})();