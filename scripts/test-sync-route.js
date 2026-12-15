/**
 * Sync route: refuse without a signed-in tab, free web-session GraphQL when signed in.
 * No paid API keys, no api.x.com permission, no key-entry frames.
 * Run: node scripts/test-sync-route.js
 */
const fs = require("fs");
const path = require("path");
const Route = require("../shared/sync-route.js");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const ct0 = "csrf-token-value";
const twid = "u=424242";
const snapshot = {
  selfUsername: "viewer",
  following: ["ada"],
  followers: ["bob"],
  userId: "999"
};

{
  const refused = Route.chooseSyncRoute({
    storedUsername: "viewer",
    storedUserId: "999",
    snapshot: snapshot,
    cache: { selfUsername: "viewer" }
  });
  assert(refused.ok === false && refused.path === null, "no cookies refuses sync");
  assert(refused.reason === Route.NO_SESSION_REASON, "refusal tells the user to sign in");
  assert(
    Route.chooseSyncRoute({ ct0: ct0, snapshot: snapshot }).ok === false,
    "csrf without twid is not a session"
  );
  assert(
    Route.chooseSyncRoute({ twid: twid, snapshot: snapshot }).ok === false,
    "twid without csrf is not a session"
  );
}

{
  const session = Route.chooseSyncRoute({ ct0: ct0, twid: twid });
  assert(session.ok === true && session.path === "session", "signed-in tab uses the free session path");
  assert(session.userId === "424242", "user id comes from the twid cookie");
  assert(Route.SESSION_PAGE_GAP_MS >= 1000, "session pages wait at least a second");
}

{
  const root = path.join(__dirname, "..");
  const content = fs.readFileSync(path.join(root, "content/content.js"), "utf8");
  const popup = fs.readFileSync(path.join(root, "popup/popup.html"), "utf8");
  const popupJs = fs.readFileSync(path.join(root, "popup/popup.js"), "utf8");
  const worker = fs.readFileSync(path.join(root, "background/service-worker.js"), "utf8");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const syncState = fs.readFileSync(path.join(root, "shared/sync-state.js"), "utf8");

  assert(!fs.existsSync(path.join(root, "shared/x-api.js")), "shared/x-api.js is removed");
  assert(!fs.existsSync(path.join(root, "shared/key-confirm.js")), "shared/key-confirm.js is removed");
  assert(!fs.existsSync(path.join(root, "popup/keys-frame.html")), "popup/keys-frame.html is removed");
  assert(!fs.existsSync(path.join(root, "popup/keys-frame.js")), "popup/keys-frame.js is removed");

  assert(
    !(manifest.host_permissions || []).some((h) => /api\.x\.com/i.test(h)),
    "manifest has no api.x.com host permission"
  );
  const resources = ((manifest.web_accessible_resources || [])[0] || {}).resources || [];
  assert(
    JSON.stringify(resources) === JSON.stringify(["content/page-hook.js"]),
    "only content/page-hook.js is web accessible"
  );

  assert(!content.includes("api.x.com"), "content.js never calls api.x.com");
  assert(!content.includes("XFO_API_FETCH"), "content.js has no XFO_API_FETCH");
  assert(!content.includes("XFO_TEST_KEYS"), "content.js has no XFO_TEST_KEYS");
  assert(!content.includes("Sync with API keys"), "rail has no paid API button");
  assert(!content.includes("<iframe"), "rail renders no key iframe");
  assert(!content.includes("keys-frame"), "rail has no keys-frame reference");
  assert(content.includes(">Sync now<"), "rail has the single Sync now button");
  assert(content.includes('"Retry sync"'), "a stuck rail offers Retry sync");

  assert(!worker.includes("api.x.com"), "service worker never calls api.x.com");
  assert(!worker.includes("XFO_API_FETCH"), "service worker has no XFO_API_FETCH");
  assert(!worker.includes("XFO_OPEN_KEY_FRAME"), "service worker has no key frame handler");
  assert(worker.includes("RETIRED_API_KEYS"), "service worker cleans up legacy saved API keys");

  assert(popup.includes(">Sync now<"), "popup offers Sync now");
  assert(!popup.includes("Sync with API keys"), "popup has no paid API button");
  assert(!popup.includes("X Bearer Token"), "popup has no bearer input");
  assert(!popup.includes("developer.x.com"), "popup has no developer.x.com instructions");
  assert(!popupJs.includes("XFO_TEST_KEYS"), "popup has no key probe");
  assert(popupJs.includes('"Retry sync"'), "a stuck popup offers Retry sync");
  assert(popupJs.includes("orderXTabs"), "popup prioritizes the active x.com tab");
  assert(popupJs.includes("res.ok === false"), "popup surfaces sync start errors");

  assert(syncState.includes("tap Retry sync"), "a timeout tells the user to tap Retry sync");
  assert(syncState.includes("tap Sync now"), "a rate limit tells the user to tap Sync now");
}

console.log("All sync-route tests passed.");
