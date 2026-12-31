(function () {
  // The bar shown in Select mode, shared by Instagram and YouTube.
  const MAX_PREVIEWS = 5;

  function createSelectionDock(actions) {
    const { icon } = window.IgBulkIcons;
    const bar = window.IgBulkDock.createBar({
      className: "ig-bulk-selection-bar",
      label: "Piko selection",
      html: [
        '<div class="ig-bulk-selection-bar__previews"></div>',
        '<span class="ig-bulk-selection-bar__count" role="status"></span>',
        `<button type="button" class="ig-bulk-selection-bar__download" data-action="download">${icon("download")}<span>Download</span></button>`,
        '<button type="button" class="ig-bulk-selection-bar__clear" data-action="clear">Clear</button>',
        `<button type="button" class="ig-bulk-icon-button" data-action="done" aria-label="Exit Select mode">${icon("close")}<span class="ig-bulk-tip" aria-hidden="true">Exit</span></button>`
      ].join("")
    });
    const root = bar.element;
    const previews = root.querySelector(".ig-bulk-selection-bar__previews");
    const count = root.querySelector(".ig-bulk-selection-bar__count");
    const buttons = Object.fromEntries([...root.querySelectorAll("button")].map((button) => [button.dataset.action, button]));
    let items = [];
    let busy = false;
    let progress = "";
    let previewKey = "";

    root.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button || busy) return;
      event.stopPropagation();
      actions[button.dataset.action]();
    });

    function renderPreviews() {
      const shown = items.filter((item) => item.previewUrl).slice(0, MAX_PREVIEWS);
      const key = `${items.length}|${shown.map((item) => item.previewUrl).join("|")}`;
      if (key === previewKey) return;
      previewKey = key;
      previews.replaceChildren(
        ...shown.map((item) => {
          const image = document.createElement("img");
          image.alt = "";
          image.src = item.previewUrl;
          return image;
        })
      );
      if (items.length > MAX_PREVIEWS) {
        const more = document.createElement("span");
        more.textContent = `+${items.length - MAX_PREVIEWS}`;
        previews.appendChild(more);
      }
    }

    function render() {
      count.textContent = progress || (items.length ? `${items.length} selected` : actions.emptyText || "Pick items to save");
      buttons.download.disabled = busy || !items.length;
      buttons.clear.disabled = busy || !items.length;
      buttons.done.disabled = busy;
      root.classList.toggle("is-busy", busy);
      renderPreviews();
    }

    render();
    return {
      ...bar,
      setBusy(nextBusy) {
        busy = Boolean(nextBusy);
        render();
      },
      setProgress(text) {
        progress = text || "";
        render();
      },
      update(nextItems) {
        items = nextItems;
        render();
      }
    };
  }

  window.IgBulkSelectionDock = { createSelectionDock };
})();
