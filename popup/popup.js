(function () {
  var api = typeof browser !== "undefined" ? browser : chrome;
  var Sync = globalThis.XFOSyncState;
  var STORAGE_MS = (Sync && Sync.STORAGE_MS) || 2000;

  var stepSignIn = document.getElementById("step-sign-in");
  var stepSync = document.getElementById("step-sync");
  var syncStatus = document.getElementById("sync-status");
  var syncAge = document.getElementById("sync-age");
  var runSyncBtn = document.getElementById("run-sync");

  var signedIn = false;
  var hasStoredSync = false;
  var syncSnap = {};
  var syncKick = false;
  var lastStartError = "";

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () {
        reject(new Error((label || "Request") + " timed out"));
      }, ms);
      Promise.resolve(promise).then(
        function (v) {
          clearTimeout(t);
          resolve(v);
        },
        function (e) {
          clearTimeout(t);
          reject(e);
        }
      );
    });
  }

  function orderXTabs(tabs) {
    return (Array.isArray(tabs) ? tabs.slice() : [])
      .filter(function (t) {
        return t && t.id != null;
      })
      .sort(function (a, b) {
        if (!!a.active !== !!b.active) return a.active ? -1 : 1;
        return (Number(b.lastAccessed) || 0) - (Number(a.lastAccessed) || 0);
      });
  }

  async function xTabs() {
    try {
      var current = await api.tabs.query({
        active: true,
        currentWindow: true,
        url: ["https://x.com/*", "https://twitter.com/*"]
      });
      var all = await api.tabs.query({
        url: ["https://x.com/*", "https://twitter.com/*"]
      });
      var seen = {};
      var ordered = [];
      orderXTabs(current)
        .concat(orderXTabs(all))
        .forEach(function (tab) {
          if (seen[tab.id]) return;
          seen[tab.id] = 1;
          ordered.push(tab);
        });
      return ordered;
    } catch (e) {
      return [];
    }
  }

  async function findSession() {
    var tabs = await xTabs();
    for (var i = 0; i < tabs.length; i++) {
      try {
        var res = await withTimeout(
          api.tabs.sendMessage(tabs[i].id, { type: "XFO_SESSION" }),
          2000,
          "Session check"
        );
        if (res && res.signedIn) return { signedIn: true, tabId: tabs[i].id };
      } catch (e) {
        /* tab has no content script yet */
      }
    }
    return { signedIn: false, tabId: tabs.length ? tabs[0].id : null };
  }

  async function storedState() {
    try {
      var data = await withTimeout(
        api.storage.local.get([
          "lastSyncAt",
          "syncStatus",
          "syncError",
          "syncStartedAt",
          "lastSyncProgressAt",
          "syncProgressLabel",
          "syncBackoffUntil",
          "syncProgressCount",
          "syncProgressSide"
        ]),
        STORAGE_MS,
        "Read sync state"
      );
      return {
        lastSyncAt: data.lastSyncAt || null,
        sync: data || {}
      };
    } catch (e) {
      return {
        lastSyncAt: hasStoredSync ? 1 : null,
        sync: syncSnap || {}
      };
    }
  }

  function mark(el, done) {
    if (el) el.classList.toggle("done", !!done);
  }

  function renderSyncFace() {
    var now = Date.now();
    var ui = {
      busy: false,
      syncStatus: syncSnap.syncStatus,
      syncStartedAt: syncSnap.syncStartedAt,
      storedProgressAt: syncSnap.lastSyncProgressAt,
      lastProgressAt: 0,
      progressLabel: syncSnap.syncProgressLabel || "",
      backoffUntil: syncSnap.syncBackoffUntil,
      now: now
    };
    var syncing = syncKick || !!(Sync && Sync.showSyncing(ui));
    var backingOff = !!(
      Sync &&
      Sync.isBackoffPending &&
      Sync.isBackoffPending(syncSnap.syncBackoffUntil, now)
    );
    if (syncing) {
      var label = syncKick
        ? "Starting Sync on your x.com tab…"
        : syncSnap.syncProgressLabel || "Syncing…";
      if (!syncKick && backingOff && Sync && Sync.backoffStatusText) {
        label = Sync.backoffStatusText({
          resumeAt: Number(syncSnap.syncBackoffUntil),
          now: now,
          count: syncSnap.syncProgressCount,
          side: syncSnap.syncProgressSide
        });
      }
      syncStatus.textContent = label;
      if (syncAge && Sync && Sync.lastUpdateText) {
        syncAge.textContent = syncKick
          ? ""
          : Sync.lastUpdateText(syncSnap.lastSyncProgressAt, now);
      }
      runSyncBtn.textContent = "Syncing…";
      runSyncBtn.disabled = true;
      runSyncBtn.classList.add("is-syncing");
    } else {
      var stuck = !!(Sync && Sync.isStuck && Sync.isStuck(ui));
      runSyncBtn.classList.remove("is-syncing");
      if (syncAge) syncAge.textContent = "";
      if (lastStartError) {
        syncStatus.textContent = lastStartError;
      } else if (!signedIn) {
        syncStatus.textContent = "Sign in on x.com in this browser, then come back.";
      } else if (syncSnap.syncStatus === "error" && syncSnap.syncError) {
        syncStatus.textContent = syncSnap.syncError;
      } else if (stuck) {
        syncStatus.textContent = "Sync looks stuck — tap Retry sync.";
      } else if (!hasStoredSync) {
        syncStatus.textContent = "Signed in. Run Sync on that tab.";
      } else {
        syncStatus.textContent = "Last sync is saved on this device.";
      }
      runSyncBtn.textContent = stuck ? "Retry sync" : "Sync now";
      runSyncBtn.disabled = !signedIn;
    }
  }

  async function refresh() {
    var session = await findSession();
    var stored = await storedState();
    signedIn = session.signedIn;
    hasStoredSync = !!stored.lastSyncAt;
    syncSnap = stored.sync || {};
    if (syncSnap.syncStatus === "syncing" || syncSnap.syncStatus === "ok") {
      lastStartError = "";
    }
    mark(stepSignIn, signedIn);
    mark(stepSync, hasStoredSync);
    runSyncBtn.dataset.tabId = session.tabId ? String(session.tabId) : "";
    renderSyncFace();
  }

  document.getElementById("open-x").addEventListener("click", function () {
    api.tabs.create({ url: "https://x.com" });
  });

  async function startSyncOnTab() {
    var tabId = Number(runSyncBtn.dataset.tabId);
    if (!tabId) {
      lastStartError = "Open x.com and sign in first.";
      renderSyncFace();
      return;
    }
    lastStartError = "";
    var alreadyRunning = syncSnap.syncStatus === "syncing";
    if (!alreadyRunning) {
      syncKick = true;
      renderSyncFace();
    }
    try {
      var res = await api.tabs.sendMessage(tabId, { type: "XFO_RUN_SYNC" });
      if (res && res.ok === false && res.error) {
        syncKick = false;
        lastStartError = res.error;
        renderSyncFace();
        return;
      }
    } catch (e) {
      syncKick = false;
      lastStartError = "Couldn’t reach x.com. Reload that tab and try again.";
      renderSyncFace();
      return;
    }
    syncKick = false;
    refresh();
  }

  runSyncBtn.addEventListener("click", function () {
    startSyncOnTab();
  });

  if (api.storage && api.storage.onChanged) {
    api.storage.onChanged.addListener(function (changes, area) {
      if (area !== "local") return;
      if (
        changes.syncStatus ||
        changes.syncProgressLabel ||
        changes.lastSyncProgressAt ||
        changes.syncBackoffUntil ||
        changes.syncProgressCount ||
        changes.syncProgressSide ||
        changes.syncError ||
        changes.lastSyncAt
      ) {
        refresh();
      }
    });
  }

  setInterval(function () {
    if (syncKick || syncSnap.syncStatus === "syncing") renderSyncFace();
  }, 1000);
  refresh();
})();
