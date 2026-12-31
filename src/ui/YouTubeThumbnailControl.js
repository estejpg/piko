(function () {
  const { icon } = window.IgBulkIcons;
  const NATIVE_PROPERTIES = {
    "--native-height": "height",
    "--native-radius": "borderTopRightRadius",
    "--native-background": "backgroundColor",
    "--native-color": "color",
    "--native-font": "fontFamily",
    "--native-size": "fontSize",
    "--native-weight": "fontWeight"
  };

  // Buttons that sit in YouTube's own action row. Their size, shape, color and type are
  // read from the button next to them, so they follow YouTube when it changes.
  function createYouTubeThumbnailControl(actions) {
    const root = document.createElement("div");
    root.id = "ig-bulk-youtube-control";
    root.className = "ig-bulk-youtube-control";
    root.innerHTML = [
      ["screenshot", "camera", "Screenshot", "Save a screenshot"],
      ["thumbnail", "media", "Thumbnail", "Save the thumbnail"],
      ["transcript", "transcript", "Transcript", "Save the transcript"]
    ]
      .map(
        ([action, iconName, label, hint]) =>
          `<button type="button" class="ig-bulk-youtube-action" data-action="${action}" data-icon="${iconName}" aria-label="${hint}">${icon(iconName)}<span class="ig-bulk-youtube-action__label">${label}</span><span class="ig-bulk-tip" aria-hidden="true">${label}</span></button>`
      )
      .join("");

    root.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      actions[button.dataset.action](button);
    });

    return {
      element: root,
      // "row" is the bar under a video, "column" the round buttons beside a Short.
      setLayout(layout, compact) {
        root.dataset.layout = layout;
        root.classList.toggle("is-compact", Boolean(compact));
      },
      matchNative(reference) {
        if (!reference) return;
        const style = getComputedStyle(reference);
        if (parseFloat(style.height) < 24) return;
        Object.entries(NATIVE_PROPERTIES).forEach(([name, property]) => {
          if (root.style.getPropertyValue(name) !== style[property]) root.style.setProperty(name, style[property]);
        });
      }
    };
  }

  function createScreenshotButton(onCapture) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ytp-button ig-bulk-player-button";
    button.dataset.icon = "camera";
    button.setAttribute("aria-label", "Screenshot");
    button.innerHTML = icon("camera");

    // YouTube's controls clip whatever sticks out of them, so the name goes on the player.
    const tip = document.createElement("span");
    tip.className = "ig-bulk-player-tip";
    tip.setAttribute("aria-hidden", "true");
    tip.textContent = "Screenshot";
    const showTip = () => {
      const player = button.closest(".html5-video-player");
      if (!player) return;
      player.append(tip);
      const playerRect = player.getBoundingClientRect();
      const rect = button.getBoundingClientRect();
      tip.style.left = `${rect.left + rect.width / 2 - playerRect.left}px`;
      tip.style.top = `${rect.top - playerRect.top - 22}px`;
    };
    button.addEventListener("pointerenter", showTip);
    button.addEventListener("pointerleave", () => tip.remove());
    button.addEventListener("focus", () => button.matches(":focus-visible") && showTip());
    button.addEventListener("blur", () => tip.remove());
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      tip.remove();
      onCapture(button);
    });
    // The player treats Space, Enter and double clicks as its own.
    ["dblclick", "keydown", "keyup"].forEach((type) =>
      button.addEventListener(type, (event) => {
        if (type === "dblclick" || event.key === " " || event.key === "Enter") event.stopPropagation();
      })
    );
    return button;
  }

  function createCardControls(actions) {
    const root = document.createElement("div");
    root.className = "ig-bulk-youtube-card-controls";
    root.innerHTML = [
      `<button type="button" class="ig-bulk-youtube-card-button ig-bulk-youtube-card-select" data-action="select" aria-label="Select this thumbnail" aria-pressed="false">${icon("done")}</button>`,
      `<button type="button" class="ig-bulk-youtube-card-button" data-action="download" aria-label="Save this thumbnail">${icon("download")}<span class="ig-bulk-tip" aria-hidden="true">Thumbnail</span></button>`
    ].join("");
    const select = root.querySelector('[data-action="select"]');

    root.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      actions[button.dataset.action](button);
    });

    return {
      element: root,
      setSelected(selected) {
        select.setAttribute("aria-pressed", selected ? "true" : "false");
      },
      setSelectionMode(enabled) {
        root.classList.toggle("is-selection-mode", Boolean(enabled));
      }
    };
  }

  function createPageMenu(actions) {
    return window.IgBulkDock.createDock({
      className: "ig-bulk-youtube-page-menu",
      label: "Piko YouTube actions",
      buttons: [
        { action: "select", icon: "select", label: "Select", hint: "Select thumbnails", toggle: true },
        { action: "folder", icon: "folder", label: "Folder", hint: "Change folder" },
        { action: "settings", icon: "settings", label: "Settings", hint: "Open settings" }
      ],
      onAction: (action) => actions[action]()
    });
  }

  window.IgBulkYouTubeThumbnailControl = {
    createCardControls,
    createPageMenu,
    createScreenshotButton,
    createYouTubeThumbnailControl
  };
})();
