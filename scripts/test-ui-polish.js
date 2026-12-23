/**
 * Guardrails for the 1.3.8 panel polish: Escape, signed-out copy, theme match.
 * Run: node scripts/test-ui-polish.js
 */
const fs = require("fs");
const path = require("path");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function read(rel) {
  return fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
}

const content = read("content/content.js");
const css = read("content/styles.css");
const theme = read("shared/theme.js");

assert(content.includes('ev.key !== "Escape"'), "panel listens for Escape");
assert(
  /ev\.key !== "Escape"[\s\S]*closeRailPanel\(\)[\s\S]*railBtn\.focus\(/.test(content),
  "Escape closes the panel and returns focus to the people icon"
);
assert(
  content.includes("setTimeout(() => focusRailPanel(panel), 0)"),
  "opening with the keyboard moves focus into the panel"
);
assert(
  content.includes("tryFocus(12)"),
  "keyboard focus retries while the panel is still becoming visible"
);
assert(!content.includes("aria-modal"), "panel does not trap the page with aria-modal");
assert(
  content.includes("Sign in on x.com in this tab, then run Sync."),
  "signed-out panel names the sign-in step"
);
assert(
  /signedOut[\s\S]*Sign in on x\.com in this tab, then run Sync\./.test(content),
  "signed-out copy is chosen before the empty-state banner"
);
assert(
  /else if \(empty\) \{\s*errEl\.hidden = false;\s*errEl\.classList\.add\("xfo-info"\);/.test(content),
  "empty follow data uses the info style"
);
assert(theme.includes("function pageIsDark"), "theme helper can read the page background");
assert(theme.includes("function surfaceTheme"), "Follow system can match the page");
assert(content.includes("Theme.pageIsDark(document)"), "panel Follow system reads the page");
assert(
  /\.xfo-rail-btn:focus-visible\s*\{[^}]*outline:\s*2px solid currentColor/.test(css),
  "people icon shows a keyboard focus ring"
);
assert(
  /\.xfo-theme button:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--text\)/.test(css),
  "theme radios show a keyboard focus ring"
);
assert(
  /prefers-reduced-motion:\s*reduce[\s\S]*\.xfo-rail-panel\s*\{[^}]*transition:\s*none/.test(css),
  "panel open animation stops under reduced motion"
);
assert(/--primary:\s*#1d9bf0/.test(css), "Sync button blue stays #1d9bf0");
assert(/--dot-follower:\s*#ffe600/.test(css), "follower dot color stays #ffe600");
assert(/--dot-mutual:\s*#68e050/.test(css), "mutual dot color stays #68e050");
assert(content.includes('document.removeEventListener("keydown", window.__xfoRailEscape, true)'), "cleanup removes the Escape listener");
assert(content.includes("pageThemeObserver.disconnect()"), "cleanup disconnects the theme observer");
assert(content.includes('btn.addEventListener("blur"'), "a canceled key press clears the keyboard-open flag");

const { bootPage, panelIsOpen } = require("./test-dot-inert.js");

function escapeEvent() {
  const ev = {
    key: "Escape",
    defaultPrevented: false,
    propagationStopped: false,
    immediateStopped: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
    stopImmediatePropagation() {
      this.immediateStopped = true;
    }
  };
  return ev;
}

const page = bootPage({
  store: {
    following: ["ada"],
    followers: ["ada"],
    followingIds: ["1"],
    followerIds: ["1"],
    followingTotal: 1,
    followersTotal: 1,
    selfUsername: "audituser",
    lastSyncAt: Date.now() - 1000,
    syncStatus: "ok"
  },
  titledDot: false
});
page.doc.cookie = "ct0=csrf-token; twid=u%3D123456789";

setTimeout(() => {
  try {
    if (page.errors.length) throw page.errors[0];
    const closed = escapeEvent();
    page.fireDocKey(closed);
    assert(closed.propagationStopped === false, "Escape is left alone while the panel is closed");
    assert(!panelIsOpen(page.doc), "Escape does not open the panel");

    const btn = page.doc.querySelector(".xfo-rail-btn");
    assert(btn, "people icon exists");
    btn.dispatch("click");
    assert(panelIsOpen(page.doc), "people icon opens the panel");

    const open = escapeEvent();
    page.fireDocKey(open);
    assert(!panelIsOpen(page.doc), "Escape closes the open panel");
    assert(open.defaultPrevented === true, "Escape on the open panel is prevented");
    assert(open.propagationStopped === true, "Escape on the open panel does not reach X");
    assert(page.doc.activeElement === btn, "Escape returns focus to the people icon");

    assert(page.doc.listenerCount("keydown", true) >= 1, "Escape listener is installed");
    page.ctx.__xfoCleanup();
    assert(page.doc.listenerCount("keydown", true) === 0, "cleanup removes the Escape listener");
    console.log("All UI polish tests passed.");
    page.finish();
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    page.finish();
    process.exit(1);
  }
}, 900);
