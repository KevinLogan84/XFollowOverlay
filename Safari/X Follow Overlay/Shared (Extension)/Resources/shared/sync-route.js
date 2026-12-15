/**
 * Picks how Sync runs.
 * No signed-in tab → refuse.
 * Signed-in tab → free web GraphQL on that tab.
 * Stored handles, ids, caches, and snapshots are not a session.
 */
(function (root) {
  var NO_SESSION_REASON = "Sign in on x.com in this tab, then run Sync.";
  /** Pause between session GraphQL pages so a free sync stays polite. */
  var SESSION_PAGE_GAP_MS = 1200;

  function clean(value) {
    return value == null ? "" : String(value).trim();
  }

  function userIdFromTwid(twid) {
    if (
      root.XFOSyncIdentity &&
      typeof root.XFOSyncIdentity.parseSelfUserIdFromTwid === "function"
    ) {
      return root.XFOSyncIdentity.parseSelfUserIdFromTwid(twid);
    }
    if (!twid) return null;
    var match = String(twid).match(/u\s*=\s*(\d{3,})/);
    return match ? match[1] : null;
  }

  /**
   * A session is the ct0 CSRF cookie plus the twid user id from this tab.
   * A saved username, user id, or follow snapshot does not count.
   */
  function sessionFromCookies(ct0, twid) {
    var csrf = clean(ct0);
    var userId = userIdFromTwid(twid);
    if (!csrf || !userId) return null;
    return { csrf: csrf, userId: String(userId) };
  }

  function chooseSyncRoute(input) {
    input = input || {};
    var session = sessionFromCookies(input.ct0, input.twid);
    if (!session) {
      return {
        ok: false,
        path: null,
        userId: null,
        reason: NO_SESSION_REASON
      };
    }
    return { ok: true, path: "session", userId: session.userId, reason: "" };
  }

  var XFOSyncRoute = {
    NO_SESSION_REASON: NO_SESSION_REASON,
    SESSION_PAGE_GAP_MS: SESSION_PAGE_GAP_MS,
    sessionFromCookies: sessionFromCookies,
    chooseSyncRoute: chooseSyncRoute
  };

  root.XFOSyncRoute = XFOSyncRoute;
  if (typeof module !== "undefined" && module.exports) {
    module.exports = XFOSyncRoute;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
