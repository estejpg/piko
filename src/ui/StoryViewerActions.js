(function () {
  function createStoryViewerActions(actions) {
    return window.IgBulkDock.createDock({
      id: "ig-bulk-story-actions",
      label: "Piko story actions",
      buttons: [
        { action: "current", icon: "download", label: "Current", hint: "Download this story" },
        { action: "all", icon: "reel", label: "All", hint: "Download every story here" },
        { action: "folder", icon: "folder", label: "Folder", hint: "Change folder" }
      ],
      onAction: (action, button) => actions[action](button)
    });
  }

  window.IgBulkStoryViewerActions = { createStoryViewerActions };
})();
