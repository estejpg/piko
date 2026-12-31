(function () {
  // Follows the site's own theme, which can differ from the system's.
  function luminance(color) {
    const parts = String(color).match(/[\d.]+/g);
    if (!parts || (parts.length > 3 && Number(parts[3]) < 0.5)) return null;
    const [r, g, b] = parts.map(Number);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  function isDark() {
    const root = document.documentElement;
    if (/(^|\.)youtube\.com$/.test(location.hostname)) return root.hasAttribute("dark");
    for (const element of [document.body, root]) {
      const value = element && luminance(getComputedStyle(element).backgroundColor);
      if (value !== null && value !== undefined && element) return value < 0.5;
    }
    return matchMedia("(prefers-color-scheme: dark)").matches;
  }

  const listeners = new Set();
  let frame = null;

  function apply() {
    frame = null;
    const theme = isDark() ? "dark" : "light";
    if (document.documentElement.dataset.pikoTheme === theme) return;
    document.documentElement.dataset.pikoTheme = theme;
    listeners.forEach((listener) => listener(theme));
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(apply);
  }

  apply();
  const observer = new MutationObserver(schedule);
  const options = { attributes: true, attributeFilter: ["class", "style", "dark"] };
  observer.observe(document.documentElement, options);
  if (document.body) observer.observe(document.body, options);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", schedule);

  window.IgBulkTheme = { onChange: (listener) => listeners.add(listener) };
})();
