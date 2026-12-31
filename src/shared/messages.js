(function () {
  globalThis.IG_BULK_MESSAGES = {
    BRIDGE_SOURCE: "ig-bulk-bridge",
    OPEN_OPTIONS: "IG_BULK_OPEN_OPTIONS",
    ROUTE_CHANGE: "IG_BULK_ROUTE_CHANGE",
    UNDO_LAST_BATCH: "IG_BULK_UNDO_LAST_BATCH"
  };

  globalThis.IG_BULK_FILENAME_PRESETS = [
    { id: "default", label: "Username · time · id", pattern: "{username}_{takenAt}_{id}" },
    { id: "username-id", label: "Username · id", pattern: "{username}_{id}" },
    { id: "date-first", label: "Time · username · id", pattern: "{takenAt}_{username}_{id}" },
    { id: "day-first", label: "Date · username · id", pattern: "{date}_{username}_{id}" },
    { id: "title", label: "Title · id", pattern: "{title}_{id}" },
    { id: "typed", label: "Username · type · index", pattern: "{username}_{type}_{index}" },
    { id: "custom", label: "Custom pattern", pattern: "" }
  ];

  // The only copy of the defaults. settingsStore fills in anything missing on read.
  globalThis.IG_BULK_DEFAULT_SETTINGS = {
    filenamePattern: "{username}_{takenAt}_{id}",
    filenamePreset: "default",
    // Chrome stores folder access per site, so each site has its own folder.
    folders: { instagram: "", youtube: "" },
    showFeedButton: true,
    showReliabilityToasts: true,
    enableKeyboardShortcuts: false
  };
})();
