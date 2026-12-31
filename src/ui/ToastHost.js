(function () {
  const ICONS = { success: "done", warning: "alert", error: "alert", progress: "spinner", neutral: "" };
  const MAX_TOASTS = 3;
  let nextToastId = 1;

  function createToastHost() {
    const root = document.createElement("div");
    root.className = "ig-bulk-toast-host";
    // Announces titles only, so progress ticks are not read out one by one.
    const announcer = document.createElement("div");
    announcer.className = "ig-bulk-sr-only";
    announcer.setAttribute("role", "status");
    root.appendChild(announcer);

    const toasts = new Map();

    // A fullscreen element hides everything outside it, so follow it in.
    function mount() {
      const fullscreen = document.fullscreenElement;
      const parent = fullscreen && !fullscreen.contains(document.body) ? fullscreen : document.body;
      if (root.parentElement !== parent) parent.appendChild(root);
    }
    mount();
    document.addEventListener("fullscreenchange", mount);

    function schedule(toast) {
      clearTimeout(toast.timer);
      const { timeoutMs, tone, action } = toast.data;
      if (timeoutMs === 0 || toast.held) return;
      const natural = action || tone === "error" || tone === "warning" ? 7000 : 3600;
      toast.timer = setTimeout(() => dismiss(toast.id), timeoutMs || natural);
    }

    function render(toast) {
      const { element, data } = toast;
      const tone = data.tone || "neutral";
      element.dataset.tone = tone;
      const [icon, title, detail, action, bar] = toast.parts;

      if (toast.tone !== tone) {
        toast.tone = tone;
        icon.innerHTML = ICONS[tone] ? window.IgBulkIcons.icon(ICONS[tone], tone === "progress" ? "is-spinning" : "") : "";
        icon.hidden = !ICONS[tone];
      }
      if (title.textContent !== data.title) {
        title.textContent = data.title || "";
        announcer.textContent = `${data.title || ""}. ${tone === "progress" ? "" : data.detail || ""}`;
      }
      detail.textContent = data.detail || "";
      detail.hidden = !data.detail;
      action.hidden = !data.action;
      if (data.action) action.textContent = data.action.label;
      const hasProgress = typeof data.progress === "number";
      bar.hidden = !hasProgress;
      if (hasProgress) bar.firstChild.style.transform = `scaleX(${Math.max(0.02, Math.min(1, data.progress))})`;
    }

    function show(input) {
      const data = { tone: "neutral", ...(typeof input === "string" ? { title: input } : input) };
      const id = data.id || `toast-${nextToastId++}`;
      if (toasts.has(id)) return update(id, data);

      const element = document.createElement("div");
      element.className = "ig-bulk-toast";
      element.innerHTML =
        '<span class="ig-bulk-toast__icon"></span><div class="ig-bulk-toast__body"><div class="ig-bulk-toast__title"></div><div class="ig-bulk-toast__detail"></div></div><button type="button" class="ig-bulk-toast__action"></button><div class="ig-bulk-toast__progress"><span></span></div>';
      const parts = ["icon", "title", "detail", "action", "progress"].map((name) => element.querySelector(`.ig-bulk-toast__${name}`));
      const toast = { id, element, parts, data, timer: null, held: false };
      toasts.set(id, toast);

      parts[3].addEventListener("click", (event) => {
        event.stopPropagation();
        const { action } = toast.data;
        if (!action) return;
        if (toast.data.tone !== "progress") dismiss(id);
        action.run();
      });
      const hold = (held) => () => {
        toast.held = held;
        schedule(toast);
      };
      element.addEventListener("pointerenter", hold(true));
      element.addEventListener("pointerleave", hold(false));
      element.addEventListener("focusin", hold(true));
      element.addEventListener("focusout", hold(false));

      mount();
      render(toast);
      root.appendChild(element);
      // Flush the hidden state so the toast eases in from it.
      void element.offsetWidth;
      element.classList.add("is-visible");
      schedule(toast);

      const idle = [...toasts.values()].filter((entry) => entry.data.tone !== "progress");
      if (toasts.size > MAX_TOASTS && idle.length > 1) dismiss(idle[0].id);
      return id;
    }

    function update(id, input) {
      const toast = toasts.get(id);
      if (!toast) return show({ id, ...input });
      toast.data = { ...toast.data, ...input };
      render(toast);
      schedule(toast);
      return id;
    }

    function dismiss(id) {
      const toast = toasts.get(id);
      if (!toast) return;
      clearTimeout(toast.timer);
      toasts.delete(id);
      toast.element.classList.remove("is-visible");
      toast.element.inert = true;
      setTimeout(() => toast.element.remove(), 160);
    }

    return { dismiss, show, update };
  }

  window.IgBulkToastHost = { createToastHost };
})();
