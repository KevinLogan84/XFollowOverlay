/**
 * Sync lock recovery, same-tab retry, and capped id caches.
 * Run: node scripts/test-sync-resume.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const root = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const isolated = manifest.content_scripts.find((s) => !s.world);

function makeMiniDom() {
  function splitSelectors(sel) {
    return String(sel).split(",").map((s) => s.trim()).filter(Boolean);
  }
  function matchSimple(el, part) {
    if (!el || el.nodeType !== 1) return false;
    let rest = part;
    const tagMatch = rest.match(/^[a-zA-Z0-9_-]+/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0].toUpperCase()) return false;
      rest = rest.slice(tagMatch[0].length);
    }
    while (rest.length) {
      if (rest[0] === ".") {
        const m = rest.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!m || !el.classList.contains(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === "#") {
        const m = rest.match(/^#([a-zA-Z0-9_-]+)/);
        if (!m || el.getAttribute("id") !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest[0] === "[") {
        const m = rest.match(/^\[([a-zA-Z0-9_-]+)(?:([*^$]?=)"([^"]*)")?\]/);
        if (!m) return false;
        const val = el.getAttribute(m[1]);
        if (!m[2]) {
          if (val == null) return false;
        } else if (m[2] === "=") {
          if (val !== m[3]) return false;
        } else if (m[2] === "*=") {
          if (val == null || val.indexOf(m[3]) === -1) return false;
        } else if (m[2] === "$=") {
          if (val == null || !val.endsWith(m[3])) return false;
        } else if (m[2] === "^=") {
          if (val == null || !val.startsWith(m[3])) return false;
        }
        rest = rest.slice(m[0].length);
      } else return false;
    }
    return true;
  }
  function matches(el, selector) {
    const groups = splitSelectors(selector);
    for (const group of groups) {
      const tokens = group.split(/\s+/).filter(Boolean);
      if (!tokens.length) continue;
      if (!matchSimple(el, tokens[tokens.length - 1])) continue;
      let ok = true;
      let cur = el.parentNode;
      for (let i = tokens.length - 2; i >= 0; i--) {
        while (cur && !matchSimple(cur, tokens[i])) cur = cur.parentNode;
        if (!cur) {
          ok = false;
          break;
        }
        cur = cur.parentNode;
      }
      if (ok) return true;
    }
    return false;
  }
  function queryAll(rootNode, selector) {
    const out = [];
    function walk(node) {
      for (const child of node.childNodes || []) {
        if (child.nodeType === 1) {
          if (matches(child, selector)) out.push(child);
          walk(child);
        }
      }
    }
    walk(rootNode);
    return out;
  }
  function createText(text) {
    return {
      nodeType: 3,
      nodeValue: String(text),
      get textContent() { return this.nodeValue; },
      set textContent(v) { this.nodeValue = String(v); },
      parentNode: null
    };
  }
  function createElement(tag) {
    const attrs = new Map();
    const styleProps = {};
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      childNodes: [],
      parentNode: null,
      style: {
        setProperty(k, v) { styleProps[k] = String(v); },
        removeProperty(k) { delete styleProps[k]; },
        getPropertyValue(k) { return styleProps[k] || ""; }
      },
      dataset: {},
      hidden: false,
      get parentElement() {
        return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
      },
      get className() { return attrs.get("class") || ""; },
      set className(v) { attrs.set("class", String(v)); },
      get id() { return attrs.get("id") || ""; },
      set id(v) { attrs.set("id", String(v)); },
      get textContent() {
        return this.childNodes.map((c) => c.textContent || "").join("");
      },
      set textContent(v) {
        for (const c of this.childNodes) c.parentNode = null;
        this.childNodes.length = 0;
        if (v !== "" && v != null) {
          const t = createText(v);
          t.parentNode = this;
          this.childNodes.push(t);
        }
      },
      classList: {
        add(c) {
          const set = new Set((attrs.get("class") || "").split(/\s+/).filter(Boolean));
          set.add(c);
          attrs.set("class", Array.from(set).join(" "));
        },
        remove(c) {
          const set = new Set((attrs.get("class") || "").split(/\s+/).filter(Boolean));
          set.delete(c);
          attrs.set("class", Array.from(set).join(" "));
        },
        contains(c) {
          return (attrs.get("class") || "").split(/\s+/).filter(Boolean).includes(c);
        },
        toggle(c, force) {
          const next = force === undefined ? !this.contains(c) : !!force;
          if (next) this.add(c);
          else this.remove(c);
        }
      },
      setAttribute(k, v) { attrs.set(String(k), String(v)); },
      getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
      removeAttribute(k) { attrs.delete(String(k)); },
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.childNodes.indexOf(child);
        if (idx >= 0) {
          this.childNodes.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = this;
        const idx = ref ? this.childNodes.indexOf(ref) : -1;
        if (idx < 0) this.childNodes.push(child);
        else this.childNodes.splice(idx, 0, child);
        return child;
      },
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      matches(sel) { return matches(this, sel); },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) { return queryAll(this, sel)[0] || null; },
      querySelectorAll(sel) { return queryAll(this, sel); },
      addEventListener() {},
      removeEventListener() {},
      getBoundingClientRect() {
        return { top: 100, bottom: 260, left: 0, right: 600, width: 600, height: 160 };
      }
    };
    return el;
  }
  const doc = createElement("document");
  doc.documentElement = createElement("html");
  doc.head = createElement("head");
  doc.body = createElement("body");
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);
  doc.appendChild(doc.documentElement);
  doc.createElement = createElement;
  doc.createTextNode = createText;
  doc.getElementById = (id) => doc.querySelector("#" + id);
  doc.cookie = "";
  doc.hidden = false;
  doc.readyState = "complete";
  doc.visibilityState = "visible";
  return doc;
}

function makeLocks(initiallyHeld) {
  const state = { held: !!initiallyHeld, token: 0, requests: 0 };
  return {
    state,
    query: async () => ({
      held: state.held ? [{ name: "xfo-sync", mode: "exclusive" }] : [],
      pending: []
    }),
    request: async (name, opts, cb) => {
      state.requests += 1;
      if (opts && opts.steal) state.held = false;
      if (opts && opts.ifAvailable && state.held) return cb(null);
      const mine = ++state.token;
      state.held = true;
      try {
        const result = await cb({ name: name, mode: "exclusive" });
        if (state.throwAfter) throw new Error("lock request failed after sync");
        return result;
      } finally {
        if (state.token === mine) state.held = false;
      }
    }
  };
}

function boot(options) {
  const doc = options.doc || makeMiniDom();
  const store = options.store || {};
  const writes = [];
  const runtimeListeners = [];
  const msgListeners = [];
  const intervalFns = [];
  const storage = {
    local: {
      get: async (keys) => {
        const out = {};
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => {
          if (k in store) out[k] = store[k];
        });
        return out;
      },
      set: async (obj) => {
        writes.push(Object.assign({}, obj));
        Object.assign(store, obj);
      },
      remove: async (keys) => (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete store[k])
    },
    onChanged: { addListener() {}, removeListener() {} }
  };
  const ctx = {
    console,
    setTimeout: (fn, ms) => setTimeout(fn, options.capTimers === false ? ms || 0 : Math.min(ms || 0, 5)),
    clearTimeout,
    setInterval(fn) {
      intervalFns.push(fn);
      return intervalFns.length;
    },
    clearInterval() {},
    requestIdleCallback: (fn) => setTimeout(fn, 1),
    cancelIdleCallback: (id) => clearTimeout(id),
    requestAnimationFrame: (fn) => setTimeout(fn, 1),
    Promise, Date: options.Date || Date, Math, JSON, Intl, URL, URLSearchParams, Map, Set, WeakMap, WeakSet,
    Array, Object, String, Number, Boolean, RegExp, Error, BigInt, Symbol, isNaN, isFinite,
    parseInt, encodeURIComponent, decodeURIComponent, AbortController,
    document: doc,
    location: { origin: "https://x.com", pathname: "/home", href: "https://x.com/home" },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: options.navigator || {},
    performance: { getEntriesByType: () => [] },
    MutationObserver: function () { return { observe() {}, disconnect() {} }; },
    IntersectionObserver: function () { return { observe() {}, disconnect() {}, unobserve() {} }; },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    fetch: options.fetch || (async () => ({
      ok: false, status: 0, text: async () => "", json: async () => ({}), headers: { get: () => null }
    })),
    chrome: {
      storage,
      runtime: {
        getURL: (p) => p,
        id: "x",
        onMessage: {
          addListener(fn) { runtimeListeners.push(fn); },
          removeListener() {}
        }
      }
    },
    addEventListener(type, fn) { if (type === "message") msgListeners.push(fn); },
    removeEventListener() {},
    postMessage() {},
    innerHeight: 800,
    scrollY: 0
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);
  for (const file of isolated.js) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), ctx, { filename: file });
  }
  const vmWindow = vm.runInContext("window", ctx);
  ctx.postMessage = (data) => {
    const ev = { source: vmWindow, data: data };
    msgListeners.forEach((fn) => fn(ev));
    if (options.onPageMessage) options.onPageMessage(data, vmWindow, msgListeners);
  };
  return { ctx, doc, store, writes, runtimeListeners, intervalFns };
}

function addProfileLink(doc, handle) {
  const a = doc.createElement("a");
  a.setAttribute("data-testid", "AppTabBar_Profile_Link");
  a.setAttribute("href", "/" + handle);
  doc.body.appendChild(a);
}

function addAuthorArticle(doc, handle, restId) {
  const article = doc.createElement("article");
  const cell = doc.createElement("div");
  cell.setAttribute("data-testid", "Tweet-User-Avatar");
  const link = doc.createElement("a");
  link.setAttribute("href", "/" + handle);
  const av = doc.createElement("div");
  av.setAttribute("data-testid", "UserAvatar-Container-" + restId);
  link.appendChild(av);
  cell.appendChild(link);
  article.appendChild(cell);
  const name = doc.createElement("div");
  name.setAttribute("data-testid", "User-Name");
  const nameLink = doc.createElement("a");
  nameLink.setAttribute("href", "/" + handle);
  nameLink.textContent = handle;
  name.appendChild(nameLink);
  article.appendChild(name);
  doc.body.appendChild(article);
  return link;
}

function followPage(users, cursor) {
  const entries = users.map((u) => ({
    content: {
      itemContent: {
        user_results: {
          result: { __typename: "User", rest_id: String(u.id), core: { screen_name: u.handle } }
        }
      }
    }
  }));
  if (cursor) entries.push({ entryId: "cursor-bottom-0", content: { cursorType: "Bottom", value: cursor } });
  return { data: { user: { result: { timeline: { timeline: { instructions: [{ entries: entries }] } } } } } };
}

function userByScreenName() {
  return {
    data: {
      user: {
        result: {
          rest_id: "123456789",
          core: { screen_name: "viewer" },
          legacy: { friends_count: 2, followers_count: 1, screen_name: "viewer" }
        }
      }
    }
  };
}

function signedInDoc() {
  const doc = makeMiniDom();
  doc.cookie = "ct0=csrf-token; twid=u%3D123456789";
  doc.documentElement.setAttribute("data-xfo-hook", "1");
  addProfileLink(doc, "viewer");
  return doc;
}

function replyOk(data, vmWindow, msgListeners, json) {
  const reply = { source: "xfo-page-hook", type: "XFO_GQL_RESULT", id: data.id, ok: true, json: json };
  msgListeners.forEach((fn) => fn({ source: vmWindow, data: reply }));
}

async function waitFor(pred, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

function runSync(page) {
  return new Promise((resolve) => {
    page.runtimeListeners[0]({ type: "XFO_RUN_SYNC" }, { id: "x" }, resolve);
  });
}

async function testReloadDuringBackoff() {
  const now = Date.now();
  const store = {
    syncStatus: "syncing",
    syncStartedAt: now - 2000,
    lastSyncProgressAt: now - 500,
    syncBackoffUntil: now + 10 * 60 * 1000,
    syncCheckpoint: { path: "graphql", side: "Following", cursor: "keep-me", users: ["ada"], ids: ["11"], updatedAt: now }
  };
  const page = boot({ store, navigator: { locks: makeLocks(false) } });
  await new Promise((r) => setTimeout(r, 80));
  assert(store.syncStatus == null, "reload during backoff clears the orphan syncing marker");
  assert(store.syncCheckpoint && store.syncCheckpoint.cursor === "keep-me", "reload keeps the saved checkpoint");
  page.ctx.__xfoCleanup();
}

async function testHeldLockKeepsLiveSync() {
  const now = Date.now();
  const store = {
    syncStatus: "syncing",
    syncStartedAt: now - 40000,
    lastSyncProgressAt: now - 40000,
    syncBackoffUntil: now + 8 * 60 * 1000
  };
  const page = boot({ store, navigator: { locks: makeLocks(true) } });
  await new Promise((r) => setTimeout(r, 80));
  assert(store.syncStatus === "syncing", "a held sync lock keeps another tab's live crawl");
  page.ctx.__xfoCleanup();
}

async function testRetryStuckRun() {
  const doc = signedInDoc();
  const store = { followingTotal: 2, followersTotal: 1 };
  const locks = makeLocks(false);
  let hangFirst = true;
  let releaseHang = null;
  const hung = new Promise((resolve) => { releaseHang = resolve; });
  let followingCalls = 0;
  const clock = { skew: 0 };
  const RealDate = Date;
  function FakeDate(...args) {
    return args.length ? new RealDate(...args) : new RealDate(RealDate.now() + clock.skew);
  }
  FakeDate.now = () => RealDate.now() + clock.skew;
  FakeDate.parse = RealDate.parse;
  FakeDate.UTC = RealDate.UTC;
  const page = boot({
    doc,
    store,
    capTimers: false,
    Date: FakeDate,
    navigator: { locks },
    onPageMessage(data, vmWindow, msgListeners) {
      if (!data || data.source !== "xfo-content" || data.type !== "XFO_GQL") return;
      if (data.operationName === "UserByScreenName") {
        replyOk(data, vmWindow, msgListeners, userByScreenName());
        return;
      }
      if (data.operationName === "Following") {
        followingCalls += 1;
        if (hangFirst) {
          hangFirst = false;
          hung.then(() => replyOk(data, vmWindow, msgListeners, followPage([{ id: "1", handle: "late" }], "0|done")));
          return;
        }
        replyOk(data, vmWindow, msgListeners, followPage([{ id: "1", handle: "a1" }, { id: "2", handle: "a2" }], "0|done"));
        return;
      }
      if (data.operationName === "Followers") {
        replyOk(data, vmWindow, msgListeners, followPage([{ id: "3", handle: "b1" }], "0|done"));
      }
    }
  });
  await new Promise((r) => setTimeout(r, 40));
  await runSync(page);
  await waitFor(() => followingCalls >= 1, 2000);
  assert(followingCalls >= 1, "the first run starts a Following crawl");
  clock.skew = 30000;
  const writesBeforeRetry = page.writes.length;
  await runSync(page);
  await waitFor(() => store.syncStatus === "ok", 4000);
  assert(store.syncStatus === "ok", "retry on a stuck run finishes with status ok, got " + store.syncStatus + " " + store.syncError);
  assert(Array.isArray(store.following) && store.following.indexOf("a1") !== -1, "retry saves the replacement crawl");
  const savedAt = store.lastSyncAt;
  const writesAfterOk = page.writes.length;
  releaseHang();
  await new Promise((r) => setTimeout(r, 80));
  const lateSyncWrites = page.writes.slice(writesAfterOk).filter((write) =>
    ["syncStatus", "syncError", "following", "followers", "lastSyncAt", "syncCheckpoint", "syncStartedAt"].some(
      (key) => Object.prototype.hasOwnProperty.call(write, key)
    )
  );
  assert(store.syncStatus === "ok", "the replaced run does not change the finished status");
  assert(store.lastSyncAt === savedAt, "the replaced run writes nothing after it is replaced");
  assert(lateSyncWrites.length === 0, "the replaced run makes no later sync write");
  assert(writesBeforeRetry > 0, "the first run had written progress before retry");
  assert(locks.state.held === false, "the finished retry releases the sync lock");
  page.ctx.__xfoCleanup();
}

async function testSyncErrorReleasesLockOnce() {
  const doc = signedInDoc();
  const store = { followingTotal: 2, followersTotal: 1 };
  const locks = makeLocks(false);
  locks.state.throwAfter = true;
  let followingCalls = 0;
  const page = boot({
    doc,
    store,
    navigator: { locks },
    onPageMessage(data, vmWindow, msgListeners) {
      if (!data || data.source !== "xfo-content" || data.type !== "XFO_GQL") return;
      if (data.operationName === "UserByScreenName") {
        replyOk(data, vmWindow, msgListeners, userByScreenName());
        return;
      }
      if (data.operationName === "Following") {
        followingCalls += 1;
        const reply = {
          source: "xfo-page-hook",
          type: "XFO_GQL_RESULT",
          id: data.id,
          ok: false,
          status: 500,
          error: "Following failed"
        };
        msgListeners.forEach((fn) => fn({ source: vmWindow, data: reply }));
      }
    }
  });
  await new Promise((r) => setTimeout(r, 40));
  const onReject = () => {};
  process.on("unhandledRejection", onReject);
  await runSync(page);
  await waitFor(() => store.syncStatus === "error", 4000);
  assert(store.syncStatus === "error", "a failed sync stores an error, got " + store.syncStatus);
  const callsAfterError = followingCalls;
  await new Promise((r) => setTimeout(r, 80));
  const syncStarts = page.writes.filter((w) => w.syncStatus === "syncing").length;
  assert(syncStarts === 1, "a sync error does not start the crawl a second time");
  assert(followingCalls === callsAfterError, "a sync error does not issue another Following crawl");
  assert(locks.state.held === false, "a sync error releases the lock");
  process.removeListener("unhandledRejection", onReject);
  page.ctx.__xfoCleanup();
}

async function testCacheCap() {
  const doc = makeMiniDom();
  const ada = addAuthorArticle(doc, "ada", "10011");
  const dee = addAuthorArticle(doc, "dee", "10044");
  const store = {
    selfUsername: "viewer",
    lastSyncAt: Date.now(),
    following: ["ada", "dee"],
    followers: ["ada"],
    followingIds: ["10011", "10044"],
    followerIds: ["10011"],
    exMutuals: { v: 1, ids: { "10044": "dee" }, handles: { dee: "10044" } }
  };
  const page = boot({ doc, store });
  await new Promise((r) => setTimeout(r, 80));
  assert(ada.querySelector(".xfo-dot") && ada.querySelector(".xfo-dot").dataset.rel === "mutual", "mutual dot paints before cache pressure");
  assert(dee.querySelector(".xfo-dot") && dee.querySelector(".xfo-dot").dataset.rel === "ex_mutual", "was-mutual dot paints before cache pressure");
  for (let i = 0; i < 5100; i++) addAuthorArticle(doc, "u" + i, String(20000 + i));
  page.intervalFns.forEach((fn) => fn());
  const deadline = Date.now() + 4000;
  let sizes = page.ctx.__xfoCacheSizes();
  while (Date.now() < deadline && sizes.userIds < 5000) {
    page.intervalFns.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 40));
    sizes = page.ctx.__xfoCacheSizes();
  }
  assert(ada.querySelector(".xfo-dot").dataset.rel === "mutual", "cache eviction keeps the mutual dot");
  assert(dee.querySelector(".xfo-dot").dataset.rel === "ex_mutual", "cache eviction keeps the was-mutual dot");
  assert(page.ctx.__xfoCacheSizes().userIds === 5000, "user id cache stays capped at 5000");
  page.ctx.__xfoCleanup();
}

(async () => {
  await testReloadDuringBackoff();
  await testHeldLockKeepsLiveSync();
  await testRetryStuckRun();
  await testSyncErrorReleasesLockOnce();
  await testCacheCap();
  console.log("All sync-resume tests passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
