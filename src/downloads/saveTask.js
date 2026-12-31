(function () {
  // The one path every save takes: folder first, then find the media, then download,
  // then say exactly what happened.
  const downloader = globalThis.IgBulkDownloader;
  // Undo only reaches the latest save, so an older message offering it is taken down.
  let undoToast = null;

  function plural(count, noun) {
    return `${count} ${count === 1 ? noun.one : noun.many}`;
  }

  function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function describeResult(result, noun, note) {
    const names = noun || { one: "file", many: "files" };
    const where = result.directoryName ? `In “${result.directoryName}”` : "In your browser’s Downloads folder";
    const reason = (result.error && result.error.message) || "";
    const done = result.downloaded + result.skipped;

    if (result.cancelled) {
      return result.downloaded
        ? { title: `Stopped after ${plural(result.downloaded, names)}`, detail: where, tone: "neutral" }
        : { title: "Download cancelled", detail: "Nothing was saved.", tone: "neutral" };
    }
    if (!done) {
      const what = result.total === 1 ? `the ${names.one}` : `any of the ${plural(result.total, names)}`;
      return { title: `Couldn’t save ${what}`, detail: reason, tone: "error" };
    }
    if (result.failed) {
      return { title: `Saved ${done} of ${plural(result.total, names)}`, detail: reason, tone: "warning" };
    }
    if (!result.downloaded) {
      return { title: result.total === 1 ? "Already saved" : `All ${plural(result.total, names)} already saved`, detail: note || where, tone: note ? "warning" : "success" };
    }
    const already = result.skipped ? `, ${result.skipped} already there` : "";
    return {
      title: result.total === 1 ? `${capitalize(names.one)} saved` : `${plural(result.downloaded, names)} saved`,
      detail: note || `${where}${already}`,
      tone: note ? "warning" : "success"
    };
  }

  function describeProblem(error) {
    const code = error && error.code;
    if (code === "RATE_LIMITED") return { title: "Instagram is limiting requests", detail: "Wait a few minutes, then try again.", tone: "warning" };
    if (code === "LOGIN_REQUIRED") return { title: "Log in to Instagram", detail: "Instagram only shows this to people who are logged in.", tone: "warning" };
    if (code === "NOT_FOUND") return { title: "This isn’t available", detail: "It may be private, expired or deleted.", tone: "warning" };
    if (code === "NETWORK") return { title: "The connection failed", detail: "Check your connection, then try again.", tone: "error" };
    if (code === "NEEDS_GESTURE" || code === "FOLDER") return { title: "Choose a folder first", detail: error.message, tone: "warning" };
    if (error && error.title) return { title: error.title, detail: error.message, tone: "warning" };
    return { title: "Nothing to save here", detail: (error && error.message) || "Piko couldn’t find any media.", tone: "warning" };
  }

  // options: toasts, settings, title, noun, askForFolder, button, onProgress(text), controller,
  // resolve({ signal, update }) -> { items, note, problem }
  async function run(options) {
    const { toasts, button } = options;
    const controller = options.controller || new AbortController();
    const signal = controller.signal;
    const site = downloader.currentSite();
    const setState = (state) => button && globalThis.IgBulkIcons.setButtonState(button, state);
    let toast = null;
    let progress = 0;
    let searched = false;

    const cancel = { label: "Cancel", run: () => controller.abort() };
    const retry = { label: "Try again", run: () => run({ ...options, controller: undefined }) };

    function update(detail, fraction) {
      if (signal.aborted) return;
      if (typeof fraction === "number") progress = Math.max(progress, fraction);
      toasts.update(toast, { detail, progress });
      if (options.onProgress) options.onProgress(detail);
    }

    function finish(message, action) {
      toasts.update(toast, { progress: null, action: null, timeoutMs: undefined, ...message, ...(action ? { action } : {}) });
    }

    setState("loading");
    let state = "";
    try {
      const directory = await downloader.prepareFolder({ prompt: Boolean(options.askForFolder) });
      if (signal.aborted) return { cancelled: true, downloaded: 0 };
      toast = toasts.show({ title: options.title, detail: "", tone: "progress", progress: 0, action: cancel, timeoutMs: 0 });

      const found = await options.resolve({
        signal,
        update(detail, fraction) {
          searched = true;
          update(detail, (fraction || 0) * 0.4);
        }
      });
      if (signal.aborted) throw Object.assign(new Error("Cancelled."), { name: "AbortError" });
      const items = globalThis.IgBulkFilename.applyPattern(found.items || [], options.settings);
      if (!items.length) {
        finish(describeProblem(found.problem), found.problem && found.problem.code === "NETWORK" ? retry : null);
        return { cancelled: false, downloaded: 0, problem: found.problem || true };
      }

      const start = searched ? 0.4 : 0;
      const result = await downloader.downloadBulk(items, {
        directory,
        signal,
        source: site,
        onProgress({ completed, total, fraction }) {
          update(total === 1 ? `${Math.round(fraction * 100)}%` : `${completed} of ${total}`, start + fraction * (1 - start));
        }
      });

      const undo = {
        label: "Undo",
        async run() {
          const undone = await globalThis.IgBulkDownloadHistory.undoLastBatch({ site, batchId: result.batchId });
          toasts.show(
            undone.ok
              ? { title: `Removed ${plural(undone.removed, { one: "file", many: "files" })}`, detail: undone.failed ? `${undone.failed} changed since and stayed.` : "", tone: "neutral" }
              : { title: "Couldn’t undo", detail: undone.reason, tone: "warning" }
          );
        }
      };
      const canUndo = result.batchId && directory;
      if (result.batchId && undoToast) toasts.dismiss(undoToast);
      undoToast = canUndo ? toast : null;
      finish(describeResult(result, options.noun, found.note), result.failed ? retry : canUndo ? undo : null);
      if (!result.failed && !result.cancelled) state = "done";
      return result;
    } catch (error) {
      if (error.name === "AbortError") {
        if (toast) finish({ title: "Download cancelled", detail: "Nothing was saved.", tone: "neutral" });
        else toasts.show({ title: "Nothing was saved", detail: "Choose a folder to save several files at once.", tone: "neutral" });
        return { cancelled: true, downloaded: 0 };
      }
      const message = { ...describeProblem(error), ...(error.code ? {} : { title: "Something went wrong" }) };
      if (toast) finish(message, retry);
      else toasts.show(message);
      return { cancelled: false, downloaded: 0, problem: error };
    } finally {
      setState(state);
      if (options.onProgress) options.onProgress("");
    }
  }

  globalThis.IgBulkSaveTask = { describeProblem, describeResult, run };
})();
