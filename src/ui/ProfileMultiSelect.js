(function () {
  const POST_LINKS = 'a[href*="/p/"], a[href*="/reel/"], a[href*="/tv/"]';

  function shortcodeFromAnchor(anchor) {
    return window.IgBulkMediaResolver.shortcodeFromUrl(anchor.href);
  }

  function previewFromAnchor(anchor) {
    const media = anchor.querySelector("img, video");
    if (!media) return "";
    return media.tagName === "VIDEO" ? media.getAttribute("poster") || "" : media.currentSrc || media.src || "";
  }

  // Marks grid tiles as selectable. In Select mode a click anywhere on a tile selects it
  // instead of opening the post.
  function createProfileMultiSelect(options) {
    const tiles = new Map();
    const selected = new Map();
    let active = false;
    let busy = false;

    const dock = window.IgBulkSelectionDock.createSelectionDock({
      emptyText: "Pick posts to save",
      clear: clearSelection,
      done: () => options.onExitSelectionMode(),
      download: () => options.onDownloadSelected([...selected.keys()], { clearSelection, setBusy, setProgress: dock.setProgress })
    });

    function setBusy(nextBusy) {
      busy = nextBusy;
      dock.setBusy(nextBusy);
    }

    function sync() {
      tiles.forEach((mark, anchor) => {
        if (!anchor.isConnected || !mark.isConnected) return tiles.delete(anchor);
        const isSelected = selected.has(shortcodeFromAnchor(anchor));
        anchor.classList.toggle("ig-bulk-tile--selected", isSelected);
        mark.setAttribute("aria-pressed", isSelected ? "true" : "false");
      });
      dock.update([...selected.values()]);
    }

    function clearSelection() {
      selected.clear();
      sync();
    }

    function toggle(anchor) {
      const shortcode = shortcodeFromAnchor(anchor);
      if (!shortcode || busy) return;
      if (selected.has(shortcode)) selected.delete(shortcode);
      else selected.set(shortcode, { shortcode, previewUrl: previewFromAnchor(anchor) });
      sync();
    }

    function decorate(anchor) {
      if (tiles.has(anchor) && tiles.get(anchor).isConnected) return;
      if (anchor.closest('[role="dialog"], [aria-modal="true"]')) return;
      if (!shortcodeFromAnchor(anchor) || !anchor.querySelector("img, video") || anchor.querySelector(POST_LINKS)) return;
      const mark = document.createElement("button");
      mark.type = "button";
      mark.className = "ig-bulk-tile-select";
      mark.setAttribute("aria-label", "Select this media");
      mark.innerHTML = window.IgBulkIcons.icon("done");
      anchor.classList.add("ig-bulk-tile", "ig-bulk-selectable-tile");
      anchor.appendChild(mark);
      tiles.set(anchor, mark);
    }

    function onClick(event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || !event.target.closest) return;
      if (event.target.closest(".ig-bulk-tile-download")) return;
      const anchor = event.target.closest(".ig-bulk-selectable-tile");
      if (!anchor || !tiles.has(anchor)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      toggle(anchor);
    }

    function onKeyDown(event) {
      if (event.key !== "Escape" || busy || window.IgBulkShortcuts.isEditableTarget(event.target)) return;
      options.onExitSelectionMode();
    }

    function setActive(nextActive) {
      if (active === Boolean(nextActive)) return;
      active = Boolean(nextActive);
      const listen = active ? "addEventListener" : "removeEventListener";
      window[listen]("click", onClick, true);
      window[listen]("keydown", onKeyDown, true);
      if (!active) {
        selected.clear();
        tiles.forEach((mark, anchor) => {
          mark.remove();
          anchor.classList.remove("ig-bulk-selectable-tile", "ig-bulk-tile--selected");
        });
        tiles.clear();
      }
      dock.setVisible(active);
      refresh();
    }

    function refresh() {
      dock.ensureMounted();
      if (active) document.querySelectorAll(POST_LINKS).forEach(decorate);
      sync();
    }

    function destroy() {
      setActive(false);
      dock.destroy();
    }

    return { clearSelection, destroy, isActive: () => active, refresh, setActive };
  }

  window.IgBulkProfileMultiSelect = { createProfileMultiSelect };
})();
