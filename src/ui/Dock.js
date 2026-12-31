(function () {
  // The bar at the bottom of the page. Every Piko menu is one of these.
  const visibleDocks = new Set();
  let publishFrame = null;
  // What a key press opens or closes appears at once. Motion is for the pointer.
  let byKeyboard = false;
  window.addEventListener("keydown", () => (byKeyboard = true), true);
  window.addEventListener("pointerdown", () => (byKeyboard = false), true);
  window.addEventListener("wheel", () => (byKeyboard = false), { capture: true, passive: true });

  // Other floating tools (Memo) read this to sit beside the bar instead of under it.
  function publish() {
    publishFrame = null;
    let half = 0;
    visibleDocks.forEach((element) => {
      if (element.isConnected) half = Math.max(half, Math.round(element.offsetWidth / 2));
      else visibleDocks.delete(element);
    });
    if (half) document.documentElement.dataset.pikoDock = String(half);
    else delete document.documentElement.dataset.pikoDock;
  }

  function schedulePublish() {
    if (!publishFrame) publishFrame = requestAnimationFrame(publish);
  }

  const resizeObserver = new ResizeObserver(schedulePublish);

  function createBar({ id, className, label, html }) {
    const root = document.createElement("section");
    if (id) root.id = id;
    root.className = `ig-bulk-bottom-menu ${className || ""}`.trim();
    root.setAttribute("aria-label", label);
    root.innerHTML = html;
    root.inert = true;
    document.body.appendChild(root);
    resizeObserver.observe(root);

    return {
      element: root,
      // YouTube and Instagram sometimes replace the whole body.
      ensureMounted() {
        if (!root.isConnected) document.body.appendChild(root);
      },
      setVisible(visible) {
        const next = Boolean(visible);
        if (root.classList.contains("is-visible") === next) return;
        root.classList.toggle("is-instant", byKeyboard);
        // Flush the hidden state first so a bar that was just added still eases in.
        if (next) void root.offsetWidth;
        root.classList.toggle("is-visible", next);
        root.inert = !next;
        if (next) visibleDocks.add(root);
        else visibleDocks.delete(root);
        schedulePublish();
      },
      destroy() {
        resizeObserver.unobserve(root);
        visibleDocks.delete(root);
        root.remove();
        schedulePublish();
      }
    };
  }

  function createDock({ id, className, label, buttons, onAction }) {
    const bar = createBar({
      id,
      className,
      label,
      html: buttons.map((button) => window.IgBulkIcons.dockButton(button)).join("")
    });
    const buttonFor = (action) => bar.element.querySelector(`button[data-action="${action}"]`);

    bar.element.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;
      event.preventDefault();
      event.stopPropagation();
      onAction(button.dataset.action, button);
    });

    return {
      ...bar,
      setPressed(action, pressed) {
        const button = buttonFor(action);
        if (!button) return;
        button.classList.toggle("is-active", Boolean(pressed));
        button.setAttribute("aria-pressed", pressed ? "true" : "false");
        const info = buttons.find((entry) => entry.action === action);
        const name = pressed && info.activeLabel;
        button.setAttribute("aria-label", name || info.hint || info.label);
        button.querySelector(".ig-bulk-tip").textContent = name || info.label;
      }
    };
  }

  window.IgBulkDock = { createBar, createDock };
})();
