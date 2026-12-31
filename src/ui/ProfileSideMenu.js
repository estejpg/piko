(function () {
  function createProfileSideMenu(actions) {
    return window.IgBulkDock.createDock({
      id: "ig-bulk-profile-menu",
      label: "Piko profile actions",
      buttons: [
        { action: "visible", icon: "visible", label: "Visible", hint: "Download visible media", activeLabel: "Cancel", toggle: true },
        { action: "profile", icon: "grid", label: "Profile", hint: "Download all profile media", activeLabel: "Cancel", toggle: true },
        { action: "select", icon: "select", label: "Select", hint: "Select media", toggle: true },
        { action: "folder", icon: "folder", label: "Folder", hint: "Change folder" },
        { action: "options", icon: "settings", label: "Settings", hint: "Open settings" }
      ],
      onAction: (action) => actions[action]()
    });
  }

  window.IgBulkProfileSideMenu = { createProfileSideMenu };
})();
