(function () {
  function createFeedTopButton(actions) {
    return window.IgBulkDock.createDock({
      id: "ig-bulk-feed-button",
      label: "Piko page actions",
      buttons: [
        { action: "current", icon: "download", label: "Current", hint: "Download current post or reel" },
        ...(actions.select ? [{ action: "select", icon: "select", label: "Select", hint: "Select media", toggle: true }] : []),
        { action: "folder", icon: "folder", label: "Folder", hint: "Change folder" },
        { action: "options", icon: "settings", label: "Settings", hint: "Open settings" }
      ],
      onAction: (action) => actions[action]()
    });
  }

  window.IgBulkFeedTopButton = { createFeedTopButton };
})();
