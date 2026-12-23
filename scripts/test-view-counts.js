/**
 * Post view counts: passive GraphQL harvesting in page-hook.js and action-bar
 * rendering in content.js.
 * Run: node scripts/test-view-counts.js
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const root = path.join(__dirname, "..");

// ---------------------------------------------------------------------------
// Part 1: page-hook.js harvesting, guards, and XFO_HOOK_SYNC replay
// ---------------------------------------------------------------------------
async function testPageHook() {
  const src = fs.readFileSync(path.join(root, "content/page-hook.js"), "utf8");
  const messages = [];
  const targets = [];
  const listeners = [];
  let responder = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve("{}"),
      clone() {
        return this;
      },
      json: () => Promise.resolve({})
    });

  const fakeWindow = {
    fetch(url, init) {
      return responder(url, init);
    },
    postMessage(data, target) {
      messages.push(data);
      targets.push(target);
    },
    addEventListener(type, fn) {
      if (type === "message") listeners.push(fn);
    },
    removeEventListener() {},
    __INITIAL_STATE__: {
      entities: {
        tweets: {
          entities: {
            "9001": { id_str: "9001", views: { count: "777", state: "EnabledWithCount" } }
          }
        }
      }
    }
  };

  const xhrProto = { open() {}, send() {}, addEventListener() {} };
  const context = {
    window: fakeWindow,
    document: {
      cookie: "ct0=csrf-token; twid=u%3D123456789",
      documentElement: { setAttribute() {}, getAttribute: () => null }
    },
    location: { origin: "https://x.com" },
    XMLHttpRequest: function () {},
    Promise,
    WeakSet,
    Date,
    URL,
    URLSearchParams,
    encodeURIComponent,
    JSON,
    String,
    Number,
    Math,
    Object,
    Array,
    RegExp,
    Error,
    isFinite
  };
  context.XMLHttpRequest.prototype = xhrProto;
  fakeWindow.document = context.document;
  fakeWindow.location = context.location;

  vm.createContext(context);
  vm.runInContext(src, context);

  // Timeline response with standard Tweet, TweetWithVisibilityResults,
  // legacy-only id_str, retweet, quote tweet, and a tweet with no count.
  const timelinePayload = {
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              entries: [
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: "Tweet",
                          rest_id: "1001",
                          views: { count: "1234", state: "EnabledWithCount" },
                          quoted_status_result: {
                            result: {
                              __typename: "Tweet",
                              rest_id: "1002",
                              views: { count: "23000000", state: "EnabledWithCount" }
                            }
                          }
                        }
                      }
                    }
                  }
                },
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: "TweetWithVisibilityResults",
                          tweet: {
                            __typename: "Tweet",
                            rest_id: "1003",
                            views: { count: "45678", state: "EnabledWithCount" },
                            legacy: {
                              retweeted_status_result: {
                                result: {
                                  __typename: "Tweet",
                                  legacy: { id_str: "1004" },
                                  views: { count: "89", state: "EnabledWithCount" }
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                },
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: "Tweet",
                          rest_id: "1005",
                          views: { state: "Enabled" }
                        }
                      }
                    }
                  }
                }
              ]
            }
          ]
        }
      }
    }
  };

  responder = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(JSON.stringify(timelinePayload)),
      clone() {
        return this;
      },
      json: () => Promise.resolve(timelinePayload)
    });

  await fakeWindow.fetch("https://x.com/i/api/graphql/abc123/HomeTimeline?variables=%7B%7D");
  await new Promise((r) => setTimeout(r, 20));

  const viewMsg = messages.find((m) => m.type === "XFO_VIEW_COUNTS");
  assert(viewMsg && Array.isArray(viewMsg.views), "HomeTimeline emits XFO_VIEW_COUNTS");
  const byId = new Map(viewMsg.views.map((v) => [v.id, v.views]));
  assert(byId.get("1001") === 1234, "harvests standard Tweet rest_id + views.count");
  assert(byId.get("1002") === 23000000, "harvests quoted Tweet views.count");
  assert(byId.get("1003") === 45678, "harvests TweetWithVisibilityResults.tweet");
  assert(byId.get("1004") === 89, "harvests retweeted Tweet with legacy.id_str");
  assert(!byId.has("1005"), "skips tweets with no views.count");
  assert(
    targets.every((t) => t === "https://x.com"),
    "XFO_VIEW_COUNTS targets page origin, never *"
  );

  // Oversized response guard (> 4MB)
  messages.length = 0;
  responder = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: {
        get(name) {
          return String(name).toLowerCase() === "content-length" ? String(5 * 1024 * 1024) : null;
        }
      },
      text: () => Promise.resolve(JSON.stringify(timelinePayload)),
      clone() {
        return this;
      },
      json: () => Promise.resolve(timelinePayload)
    });
  await fakeWindow.fetch("https://x.com/i/api/graphql/abc123/HomeTimeline?variables=%7B%7D");
  await new Promise((r) => setTimeout(r, 20));
  assert(!messages.some((m) => m.type === "XFO_VIEW_COUNTS"), "respects responseTooBig guard");

  // Own follow-list sync guard
  messages.length = 0;
  responder = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve(JSON.stringify(timelinePayload)),
      clone() {
        return this;
      },
      json: () => Promise.resolve(timelinePayload)
    });
  listeners[0]({
    source: fakeWindow,
    data: {
      source: "xfo-content",
      type: "XFO_GQL",
      id: 99,
      queryId: "qGZZDF3mp91q7X22s3HxpA",
      operationName: "Following",
      variables: { userId: "1", count: 50 },
      features: {}
    }
  });
  await new Promise((r) => setTimeout(r, 20));
  assert(
    !messages.some((m) => m.type === "XFO_VIEW_COUNTS"),
    "own Following sync is not re-harvested for view counts"
  );

  // XFO_HOOK_SYNC replays cached counts + __INITIAL_STATE__ tweets
  messages.length = 0;
  listeners[0]({ source: fakeWindow, data: { source: "xfo-content", type: "XFO_HOOK_SYNC" } });
  await new Promise((r) => setTimeout(r, 20));
  const replay = messages.find((m) => m.type === "XFO_VIEW_COUNTS");
  assert(replay && Array.isArray(replay.views), "XFO_HOOK_SYNC replays XFO_VIEW_COUNTS");
  const replayed = new Map(replay.views.map((v) => [v.id, v.views]));
  assert(replayed.get("1001") === 1234, "replays harvested GraphQL counts");
  assert(replayed.get("9001") === 777, "seeds from window.__INITIAL_STATE__");
}

// ---------------------------------------------------------------------------
// Part 2: content.js DOM rendering, formatting, dedup, recycling, cap, cleanup
// ---------------------------------------------------------------------------
function makeMiniDom() {
  function splitSelectors(sel) {
    return String(sel)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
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
      } else {
        return false;
      }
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
      get textContent() {
        return this.nodeValue;
      },
      set textContent(v) {
        this.nodeValue = String(v);
      },
      parentNode: null
    };
  }

  function createElement(tag) {
    const attrs = new Map();
    const el = {
      nodeType: 1,
      tagName: String(tag).toUpperCase(),
      childNodes: [],
      parentNode: null,
      style: {},
      dataset: {},
      hidden: false,
      get parentElement() {
        return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
      },
      get nextSibling() {
        if (!this.parentNode) return null;
        const idx = this.parentNode.childNodes.indexOf(this);
        return idx >= 0 ? this.parentNode.childNodes[idx + 1] || null : null;
      },
      get id() {
        return attrs.get("id") || "";
      },
      set id(v) {
        attrs.set("id", String(v));
      },
      get className() {
        return attrs.get("class") || "";
      },
      set className(v) {
        attrs.set("class", String(v));
      },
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
          const has = this.contains(c);
          const next = force === undefined ? !has : !!force;
          if (next) this.add(c);
          else this.remove(c);
        }
      },
      setAttribute(k, v) {
        attrs.set(String(k), String(v));
      },
      getAttribute(k) {
        return attrs.has(String(k)) ? attrs.get(String(k)) : null;
      },
      removeAttribute(k) {
        attrs.delete(String(k));
      },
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
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === this) return true;
          cur = cur.parentNode;
        }
        return false;
      },
      matches(sel) {
        return matches(this, sel);
      },
      closest(sel) {
        let cur = this;
        while (cur && cur.nodeType === 1) {
          if (matches(cur, sel)) return cur;
          cur = cur.parentNode;
        }
        return null;
      },
      querySelector(sel) {
        return queryAll(this, sel)[0] || null;
      },
      querySelectorAll(sel) {
        return queryAll(this, sel);
      },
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
  return doc;
}

function buildTweetArticle(doc, { id, handle = "alice", quotedId = null, nativeViews = null }) {
  const article = doc.createElement("article");
  article.setAttribute("data-testid", "tweet");

  const header = doc.createElement("div");
  header.setAttribute("data-testid", "User-Name");
  const timeLink = doc.createElement("a");
  timeLink.setAttribute("href", `/${handle}/status/${id}`);
  const timeEl = doc.createElement("time");
  timeEl.setAttribute("datetime", "2026-12-15T12:00:00.000Z");
  timeEl.textContent = "2h";
  timeLink.appendChild(timeEl);
  header.appendChild(timeLink);
  article.appendChild(header);

  if (quotedId) {
    const quoteBox = doc.createElement("div");
    quoteBox.setAttribute("role", "link");
    const qLink = doc.createElement("a");
    qLink.setAttribute("href", `/quoted/status/${quotedId}`);
    const qTime = doc.createElement("time");
    qTime.setAttribute("datetime", "2026-12-15T10:00:00.000Z");
    qTime.textContent = "4h";
    qLink.appendChild(qTime);
    quoteBox.appendChild(qLink);
    article.appendChild(quoteBox);
  }

  const group = doc.createElement("div");
  group.setAttribute("role", "group");

  const analytics = doc.createElement("a");
  analytics.setAttribute("href", `/${handle}/status/${id}/analytics`);
  analytics.setAttribute("aria-label", "View post analytics");
  analytics.setAttribute("role", "link");

  const row = doc.createElement("div");
  row.setAttribute("dir", "ltr");
  const iconWrap = doc.createElement("div");
  const svg = doc.createElement("svg");
  iconWrap.appendChild(svg);
  row.appendChild(iconWrap);

  if (nativeViews != null) {
    const nativeSpan = doc.createElement("span");
    nativeSpan.textContent = nativeViews;
    row.appendChild(nativeSpan);
  }

  analytics.appendChild(row);
  group.appendChild(analytics);
  article.appendChild(group);

  return { article, timeLink, analytics, row, iconWrap };
}

async function testContentScript() {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const isolated = manifest.content_scripts.find((s) => !s.world);
  const doc = makeMiniDom();
  const msgListeners = [];
  const store = {};

  const storage = {
    local: {
      get: async (keys) => {
        const out = {};
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => {
          if (k in store) out[k] = store[k];
        });
        return out;
      },
      set: async (obj) => Object.assign(store, obj),
      remove: async (keys) =>
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => delete store[k])
    },
    onChanged: { addListener() {}, removeListener() {} }
  };

  const ctx = {
    console,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms || 0, 5)),
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    requestIdleCallback: (fn) => setTimeout(fn, 1),
    cancelIdleCallback: (id) => clearTimeout(id),
    requestAnimationFrame: (fn) => setTimeout(fn, 1),
    Promise,
    Date,
    Math,
    JSON,
    Intl,
    URL,
    URLSearchParams,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    BigInt,
    Symbol,
    isNaN,
    isFinite,
    parseInt,
    encodeURIComponent,
    decodeURIComponent,
    AbortController,
    document: doc,
    location: { origin: "https://x.com", pathname: "/home", href: "https://x.com/home" },
    localStorage: { getItem: () => null },
    performance: { getEntriesByType: () => [] },
    MutationObserver: function () {
      return { observe() {}, disconnect() {} };
    },
    IntersectionObserver: function () {
      return { observe() {}, disconnect() {}, unobserve() {} };
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    fetch: async () => ({
      ok: false,
      status: 0,
      text: async () => "",
      json: async () => ({}),
      headers: { get: () => null }
    }),
    chrome: {
      storage,
      runtime: {
        getURL: (p) => p,
        id: "x",
        onMessage: { addListener() {}, removeListener() {} }
      }
    },
    addEventListener(type, fn) {
      if (type === "message") msgListeners.push(fn);
    },
    removeEventListener() {},
    postMessage() {},
    innerHeight: 800,
    scrollY: 0
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);

  // Add timeline articles before loading content.js
  const t1 = buildTweetArticle(doc, { id: "1001" });
  const t2 = buildTweetArticle(doc, { id: "1002", quotedId: "1001" });
  const t3 = buildTweetArticle(doc, { id: "1003", nativeViews: "45.6K" });
  const t4 = buildTweetArticle(doc, { id: "1004" });
  const t5 = buildTweetArticle(doc, { id: "1005" });
  const t6 = buildTweetArticle(doc, { id: "1006" });
  doc.body.appendChild(t1.article);
  doc.body.appendChild(t2.article);
  doc.body.appendChild(t3.article);
  doc.body.appendChild(t4.article);
  doc.body.appendChild(t5.article);
  doc.body.appendChild(t6.article);

  for (const file of isolated.js) {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), ctx, { filename: file });
  }
  await new Promise((r) => setTimeout(r, 30));

  const vmWindow = vm.runInContext("window", ctx);

  function postViews(views) {
    for (const fn of msgListeners) {
      fn({
        source: vmWindow,
        data: { source: "xfo-page-hook", type: "XFO_VIEW_COUNTS", views }
      });
    }
  }

  postViews([
    { id: "1001", views: 1234 },
    { id: "1002", views: 23000000 },
    { id: "1003", views: 45678 },
    { id: "1004", views: 42 },
    { id: "1005", views: 250400 },
    { id: "1006", views: 1200000000 }
  ]);
  await new Promise((r) => setTimeout(r, 40));

  const s1 = t1.analytics.querySelector(".xfo-views");
  assert(s1 && s1.textContent === "1.2K", "formats 1234 -> 1.2K, got " + (s1 && s1.textContent));
  assert(s1.getAttribute("data-xfo-id") === "1001", "sets data-xfo-id on span");
  assert(s1.parentNode === t1.row, "inserts span inside div[dir=ltr] row");
  assert(t1.iconWrap.nextSibling === s1, "inserts span right after icon wrapper");

  const s2 = t2.analytics.querySelector(".xfo-views");
  assert(
    s2 && s2.textContent === "23M" && s2.getAttribute("data-xfo-id") === "1002",
    "uses main post id (not quoted tweet id) and formats 23M"
  );

  assert(
    !t3.analytics.querySelector(".xfo-views"),
    "skips analytics button that already shows native digits"
  );

  const s4 = t4.analytics.querySelector(".xfo-views");
  assert(s4 && s4.textContent === "42", "formats small count 42");

  const s5 = t5.analytics.querySelector(".xfo-views");
  assert(s5 && s5.textContent === "250K", "formats 250400 -> 250K");


  // Dec 2026 timeline bar: reply, repost, like, "Grok actions" button, bookmark, share.
  function ctl(testid, label) {
    const w = doc.createElement("div");
    const b = doc.createElement("button");
    if (testid) b.setAttribute("data-testid", testid);
    b.setAttribute("aria-label", label);
    const row = doc.createElement("div");
    row.setAttribute("dir", "ltr");
    const iw = doc.createElement("div");
    iw.appendChild(doc.createElement("svg"));
    row.appendChild(iw);
    b.appendChild(row);
    w.appendChild(b);
    return { w, b, row };
  }
  const g = buildTweetArticle(doc, { id: "2001" });
  const grp = g.analytics.parentNode;
  grp.childNodes.length = 0;
  const lk = ctl("like", "8.2K Likes. Like");
  const grok = ctl(null, "Grok actions");
  const bm = ctl("bookmark", "Bookmark");
  [ctl("reply", "932 Replies. Reply"), ctl("retweet", "935 reposts. Repost"), lk, grok, bm, ctl(null, "Share post")]
    .forEach((c) => grp.appendChild(c.w));
  doc.body.appendChild(g.article);
  postViews([{ id: "2001", views: 45678 }]);
  await new Promise((r) => setTimeout(r, 60));
  const gs = grok.b.querySelector(".xfo-views");
  assert(gs && gs.textContent === "45.6K", "Dec 2026 bar: label placed on Grok actions slot, got " + (gs && gs.textContent));
  assert(!lk.b.querySelector(".xfo-views") && !bm.b.querySelector(".xfo-views"), "Dec 2026 bar: not placed on like/bookmark");

  const s6 = t6.analytics.querySelector(".xfo-views");
  assert(s6 && s6.textContent === "1.2B", "formats 1200000000 -> 1.2B");

  // Idempotent on rescans (no duplicate spans)
  postViews([{ id: "1001", views: 1234 }, { id: "1001", views: 1500 }]);
  await new Promise((r) => setTimeout(r, 40));
  assert(t1.analytics.querySelectorAll(".xfo-views").length === 1, "never duplicates .xfo-views");
  assert(t1.analytics.querySelector(".xfo-views").textContent === "1.5K", "updates changed count");

  // Recycled article: switches from 1001 to 1004, then to unknown 9999
  t1.timeLink.setAttribute("href", "/alice/status/1004");
  t1.analytics.setAttribute("href", "/alice/status/1004/analytics");
  postViews([{ id: "1004", views: 43 }]);
  await new Promise((r) => setTimeout(r, 40));
  assert(
    t1.analytics.querySelectorAll(".xfo-views").length === 1 &&
      t1.analytics.querySelector(".xfo-views").getAttribute("data-xfo-id") === "1004" &&
      t1.analytics.querySelector(".xfo-views").textContent === "43",
    "updates recycled article cleanly"
  );

  t1.timeLink.setAttribute("href", "/alice/status/9999");
  t1.analytics.setAttribute("href", "/alice/status/9999/analytics");
  postViews([{ id: "7777", views: 10 }]);
  await new Promise((r) => setTimeout(r, 40));
  assert(
    !t1.analytics.querySelector(".xfo-views"),
    "removes stale span when recycled article has no known count"
  );

  // If X later renders native digits inside the button, remove our span
  const nativeLater = doc.createElement("span");
  nativeLater.textContent = "23M";
  t2.row.appendChild(nativeLater);
  postViews([{ id: "7778", views: 11 }]);
  await new Promise((r) => setTimeout(r, 40));
  assert(
    !t2.analytics.querySelector(".xfo-views"),
    "removes .xfo-views when X later renders native digits"
  );

  // Cap at 5000 entries: oldest entry gets evicted
  const batch = [];
  for (let i = 1; i <= 5010; i++) {
    batch.push({ id: String(200000 + i), views: i });
  }
  postViews(batch);
  await new Promise((r) => setTimeout(r, 40));
  // 1004 was inserted before the 5010 batch so it should have been evicted
  t4.timeLink.setAttribute("href", "/alice/status/1004");
  postViews([{ id: "205011", views: 5011 }]);
  await new Promise((r) => setTimeout(r, 40));
  assert(!t4.analytics.querySelector(".xfo-views"), "evicts oldest entries past 5000 cap");

  // Gap mode: Bookmark sits right after Like, so the count is inserted
  // between them. Recycle and updates must keep working after that insert.
  const gap = buildTweetArticle(doc, { id: "13" });
  const gapGrp = gap.analytics.parentNode;
  gapGrp.childNodes.length = 0;
  const gapLike = ctl("like", "Like");
  const gapBm = ctl("bookmark", "Bookmark");
  [ctl("reply", "Reply"), ctl("retweet", "Repost"), gapLike, gapBm, ctl(null, "Share post")]
    .forEach((c) => gapGrp.appendChild(c.w));
  doc.body.appendChild(gap.article);
  postViews([{ id: "13", views: 50 }]);
  await new Promise((r) => setTimeout(r, 60));
  let gapSpan = gap.article.querySelector(".xfo-views");
  assert(gapSpan && gapSpan.textContent === "50" && gapSpan.getAttribute("data-xfo-id") === "13", "gap mode paints 50 on post 13");
  assert(gapSpan.parentNode === gapGrp, "gap mode inserts the count in the action bar");
  assert(gapSpan.nextSibling === gapBm.w, "gap mode places the count immediately before Bookmark");

  postViews([{ id: "13", views: 99 }]);
  await new Promise((r) => setTimeout(r, 60));
  gapSpan = gap.article.querySelector(".xfo-views");
  assert(
    gap.article.querySelectorAll(".xfo-views").length === 1 &&
      gapSpan &&
      gapSpan.textContent === "99" &&
      gapSpan.getAttribute("data-xfo-id") === "13",
    "gap mode updates the same post from 50 to 99"
  );

  gap.timeLink.setAttribute("href", "/alice/status/77");
  postViews([{ id: "77", views: 9 }]);
  await new Promise((r) => setTimeout(r, 60));
  gapSpan = gap.article.querySelector(".xfo-views");
  assert(
    gap.article.querySelectorAll(".xfo-views").length === 1 &&
      gapSpan &&
      gapSpan.getAttribute("data-xfo-id") === "77" &&
      gapSpan.textContent === "9",
    "gap mode recycle to another post shows 77:9"
  );

  gap.timeLink.setAttribute("href", "/alice/status/88");
  postViews([{ id: "1", views: 1 }]);
  await new Promise((r) => setTimeout(r, 60));
  assert(!gap.article.querySelector(".xfo-views"), "gap mode recycle to an unknown post clears the count");

  gap.timeLink.setAttribute("href", "/alice/status/90");
  postViews([{ id: "90", views: 0 }]);
  await new Promise((r) => setTimeout(r, 60));
  gapSpan = gap.article.querySelector(".xfo-views");
  assert(
    gapSpan && gapSpan.textContent === "0" && gapSpan.getAttribute("data-xfo-id") === "90",
    "gap mode paints an explicit 0"
  );

  const zeroTweet = buildTweetArticle(doc, { id: "3100" });
  doc.body.appendChild(zeroTweet.article);
  postViews([{ id: "3100", views: 0 }]);
  await new Promise((r) => setTimeout(r, 40));
  const zeroBar = zeroTweet.analytics.querySelector(".xfo-views");
  assert(zeroBar && zeroBar.textContent === "0", "analytics bar paints an explicit 0");

  // Detail page already shows its own "N Views" analytics line outside the
  // action bar. Do not add a second count there.
  const detail = buildTweetArticle(doc, { id: "3001" });
  const viewsLine = doc.createElement("a");
  viewsLine.setAttribute("href", "/alice/status/3001/analytics");
  viewsLine.textContent = "1,234 Views";
  detail.article.appendChild(viewsLine);
  doc.body.appendChild(detail.article);
  postViews([{ id: "3001", views: 1234 }]);
  await new Promise((r) => setTimeout(r, 60));
  assert(
    !detail.article.querySelector(".xfo-views"),
    "detail page with its own Views line does not get a second count"
  );

  // Recycle from a Like→Bookmark bar onto a bar with a Grok slot. The old
  // gap count must leave, and only the new slot count may remain.
  gap.timeLink.setAttribute("href", "/alice/status/90");
  const grokSlot = ctl(null, "Grok actions");
  gapGrp.insertBefore(grokSlot.w, gapBm.w);
  gap.timeLink.setAttribute("href", "/alice/status/4242");
  postViews([{ id: "4242", views: 321 }]);
  await new Promise((r) => setTimeout(r, 60));
  const afterShape = gap.article.querySelectorAll(".xfo-views");
  assert(afterShape.length === 1, "gap-to-Grok recycle leaves one count, got " + afterShape.length);
  assert(
    afterShape[0].getAttribute("data-xfo-id") === "4242" && afterShape[0].textContent === "321",
    "gap-to-Grok recycle paints the new post"
  );
  assert(grokSlot.b.contains(afterShape[0]), "gap-to-Grok recycle moves the count into the Grok slot");

  gap.timeLink.setAttribute("href", "/alice/status/4343");
  postViews([{ id: "4343", views: 5 }]);
  await new Promise((r) => setTimeout(r, 60));
  const afterAgain = gap.article.querySelectorAll(".xfo-views");
  assert(
    afterAgain.length === 1 &&
      afterAgain[0].getAttribute("data-xfo-id") === "4343" &&
      afterAgain[0].textContent === "5",
    "a later Grok recycle still shows only the current post"
  );

  // Cleanup removes .xfo-views
  postViews([{ id: "1005", views: 5000 }]);
  await new Promise((r) => setTimeout(r, 40));
  assert(doc.querySelectorAll(".xfo-views").length > 0, "has .xfo-views before cleanup");
  ctx.__xfoCleanup();
  assert(doc.querySelectorAll(".xfo-views").length === 0, "cleanup removes all .xfo-views");
}

async function testFiberHarvest() {
  const src = fs.readFileSync(path.join(root, "content/page-hook.js"), "utf8");
  const messages = [];
  const listeners = [];
  const intervals = [];
  const articles = [];

  function fiberArticle(tweet) {
    const article = { nodeType: 1 };
    article["__reactFiber$xfo"] = { memoizedProps: { tweet: tweet }, return: null };
    articles.push(article);
    return article;
  }

  fiberArticle({
    id_str: "9000",
    views: { count: "1", state: "EnabledWithCount" },
    retweeted_status: { id_str: "9001", views: { count: "555", state: "EnabledWithCount" } }
  });
  fiberArticle({
    rest_id: "8000",
    views: { count: "2", state: "EnabledWithCount" },
    legacy: {
      retweeted_status_result: {
        result: { rest_id: "8001", views: { count: "7777", state: "EnabledWithCount" } }
      }
    }
  });
  fiberArticle({
    rest_id: "8100",
    views: { count: "3", state: "EnabledWithCount" },
    legacy: {
      retweeted_status_results: {
        result: {
          __typename: "TweetWithVisibilityResults",
          tweet: { rest_id: "8101", views: { count: "8888", state: "EnabledWithCount" } }
        }
      }
    }
  });
  fiberArticle({
    rest_id: "8200",
    views: { count: "4", state: "EnabledWithCount" },
    legacy: {
      retweeted_status_results: {
        result: {
          withVisibility: {
            tweet: {
              rest_id: "8201",
              views: { count: "42", state: "EnabledWithCount" }
            }
          }
        }
      }
    }
  });

  const fakeWindow = {
    fetch() {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve("{}"),
        clone() {
          return this;
        },
        json: () => Promise.resolve({})
      });
    },
    postMessage(data) {
      messages.push(data);
    },
    addEventListener(type, fn) {
      if (type === "message") listeners.push(fn);
    },
    removeEventListener() {}
  };
  const context = {
    window: fakeWindow,
    document: {
      cookie: "ct0=csrf-token; twid=u%3D123456789",
      documentElement: { setAttribute() {}, getAttribute: () => null },
      querySelectorAll(sel) {
        return String(sel).indexOf("article") !== -1 ? articles : [];
      }
    },
    location: { origin: "https://x.com" },
    XMLHttpRequest: function () {},
    Promise,
    WeakSet,
    Date,
    URL,
    URLSearchParams,
    encodeURIComponent,
    JSON,
    String,
    Number,
    Math,
    Object,
    Array,
    RegExp,
    Error,
    isFinite,
    setTimeout,
    clearTimeout,
    setInterval(fn) {
      intervals.push(fn);
      return intervals.length;
    },
    MutationObserver: function () {
      return { observe() {}, disconnect() {} };
    }
  };
  context.XMLHttpRequest.prototype = { open() {}, send() {}, addEventListener() {} };
  fakeWindow.document = context.document;
  fakeWindow.location = context.location;
  vm.createContext(context);
  vm.runInContext(src, context);

  intervals.forEach((fn) => fn());
  await new Promise((r) => setTimeout(r, 450));
  const hits = [];
  messages
    .filter((m) => m.type === "XFO_VIEW_COUNTS")
    .forEach((m) => (m.views || []).forEach((v) => hits.push(v)));
  const byId = new Map(hits.map((v) => [v.id, v.views]));
  assert(byId.get("9001") === 555 && !byId.has("9000"), "REST fiber stores the original post, not the repost wrapper");
  assert(byId.get("8001") === 7777 && !byId.has("8000"), "GraphQL retweeted_status_result stores the original post");
  assert(
    byId.get("8101") === 8888 && !byId.has("8100"),
    "live x-web retweeted_status_results unwraps TweetWithVisibilityResults"
  );
  assert(
    byId.get("8201") === 42 && !byId.has("8200"),
    "live x-web retweeted_status_results unwraps withVisibility.tweet"
  );
}

async function testFiberCountDoesNotFlicker() {
  const src = fs.readFileSync(path.join(root, "content/page-hook.js"), "utf8");
  const messages = [];
  const intervals = [];
  const articles = [];

  function fiberArticle(tweet) {
    const article = { nodeType: 1 };
    article["__reactFiber$xfo"] = { memoizedProps: { tweet: tweet }, return: null };
    articles.push(article);
    return article;
  }

  fiberArticle({
    rest_id: "7001",
    views: { count: "100", state: "EnabledWithCount" }
  });
  fiberArticle({
    rest_id: "7000",
    views: { count: "1", state: "EnabledWithCount" },
    legacy: {
      retweeted_status_result: {
        result: { rest_id: "7001", views: { count: "90", state: "EnabledWithCount" } }
      }
    }
  });

  const fakeWindow = {
    fetch() {
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve("{}"),
        clone() {
          return this;
        },
        json: () => Promise.resolve({})
      });
    },
    postMessage(data) {
      messages.push(data);
    },
    addEventListener() {},
    removeEventListener() {}
  };
  const context = {
    window: fakeWindow,
    document: {
      cookie: "ct0=csrf-token; twid=u%3D123456789",
      documentElement: { setAttribute() {}, getAttribute: () => null },
      querySelectorAll(sel) {
        return String(sel).indexOf("article") !== -1 ? articles : [];
      }
    },
    location: { origin: "https://x.com" },
    XMLHttpRequest: function () {},
    Promise,
    WeakSet,
    Date,
    URL,
    URLSearchParams,
    encodeURIComponent,
    JSON,
    String,
    Number,
    Math,
    Object,
    Array,
    RegExp,
    Error,
    isFinite,
    setTimeout,
    clearTimeout,
    setInterval(fn) {
      intervals.push(fn);
      return intervals.length;
    },
    MutationObserver: function () {
      return { observe() {}, disconnect() {} };
    }
  };
  context.XMLHttpRequest.prototype = { open() {}, send() {}, addEventListener() {} };
  fakeWindow.document = context.document;
  fakeWindow.location = context.location;
  vm.createContext(context);
  vm.runInContext(src, context);

  const posted = [];
  for (let n = 0; n < 4; n++) {
    messages.length = 0;
    intervals.forEach((fn) => fn());
    await new Promise((r) => setTimeout(r, 450));
    messages
      .filter((m) => m.type === "XFO_VIEW_COUNTS")
      .forEach((m) => (m.views || []).forEach((v) => {
        if (v.id === "7001") posted.push(v.views);
      }));
  }
  assert(posted.length >= 1, "fiber scan posts the shared original id");
  assert(
    posted.every((views) => views === 100),
    "same post on screen twice keeps the higher count, got " + posted.join(",")
  );
}

(async () => {
  await testPageHook();
  await testFiberHarvest();
  await testFiberCountDoesNotFlicker();
  await testContentScript();
  console.log("All view-counts tests passed.");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
