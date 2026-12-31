(function () {
  const store = window.IgBulkSettingsStore;
  const presets = window.IG_BULK_FILENAME_PRESETS;
  const TOKENS = ["username", "title", "date", "takenAt", "id", "type", "index"];
  const byId = (id) => document.getElementById(id);
  const preset = byId("filenamePreset");
  const pattern = byId("filenamePattern");
  const switches = ["showFeedButton", "enableKeyboardShortcuts", "showReliabilityToasts"].map(byId);
  let statusTimer = null;
  let saveTimer = null;

  function renderPreview() {
    const value = pattern.value.trim() || store.defaults().filenamePattern;
    byId("preview").textContent = window.IgBulkFilename.example(value);
  }

  async function save(change) {
    let message = "Saved";
    try {
      await store.patch(change);
    } catch (error) {
      message = "Couldn’t save. Try again.";
    }
    byId("status").textContent = message;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => (byId("status").textContent = ""), 1800);
  }

  function savePattern() {
    clearTimeout(saveTimer);
    save({ filenamePreset: preset.value, filenamePattern: pattern.value });
  }

  // Typing your own pattern is what "Custom" means, so there is nothing to unlock first.
  function onPatternInput() {
    preset.value = "custom";
    renderPreview();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(savePattern, 400);
  }

  function render(settings) {
    // Leave the pattern alone while someone is typing in it.
    if (document.activeElement !== pattern) {
      pattern.value = settings.filenamePattern;
      preset.value = presets.some(({ id }) => id === settings.filenamePreset) ? settings.filenamePreset : "custom";
    }
    switches.forEach((input) => (input.checked = settings[input.id]));
    document.querySelectorAll("[data-folder]").forEach((element) => {
      element.textContent = settings.folders[element.dataset.folder] || "Downloads";
    });
    renderPreview();
  }

  preset.replaceChildren(...presets.map(({ id, label }) => new Option(label, id)));
  byId("tokens").replaceChildren(
    ...TOKENS.map((token) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "quiet";
      button.textContent = `{${token}}`;
      button.addEventListener("click", () => {
        pattern.setRangeText(button.textContent, pattern.selectionStart, pattern.selectionEnd, "end");
        pattern.focus();
        onPatternInput();
      });
      return button;
    })
  );

  preset.addEventListener("change", () => {
    const chosen = presets.find(({ id }) => id === preset.value);
    if (chosen.pattern) pattern.value = chosen.pattern;
    else pattern.focus();
    renderPreview();
    savePattern();
  });
  pattern.addEventListener("input", onPatternInput);
  pattern.addEventListener("change", savePattern);
  switches.forEach((input) => input.addEventListener("change", () => save({ [input.id]: input.checked })));

  store.load().then(render);
  store.subscribe(render);
})();
