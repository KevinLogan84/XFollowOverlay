/**
 * Profile totals are parsed in one place: XFOFollowRest.countsFromProfileDom.
 * Run: node scripts/test-profile-count-parser.js
 */
const fs = require("fs");
const path = require("path");
const Rest = require("../shared/follow-rest.js");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const FIX =
  "Delete the local countsFromProfileDom parser in content.js (the querySelectorAll loop). It only matches relative /handle/verified_followers paths, so an absolute https://x.com/handle/verified_followers link — the total X shows in the profile header — is missed. e89c54b copied that loop after a60d671 fixed XFOFollowRest.countsFromProfileDom. Call that helper only.";

function functionSource(source, name) {
  const start = source.indexOf("function " + name);
  if (start < 0) throw new Error("content.js is missing " + name + ". " + FIX);
  const rest = source.slice(start);
  const next = rest.slice(1).search(/\n  (?:async )?function /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

const content = fs.readFileSync(path.join(__dirname, "../content/content.js"), "utf8");
const local = functionSource(content, "countsFromProfileDom");

assert(/FollowRest\.countsFromProfileDom\(document,\s*screenName\)/.test(local), FIX);
assert(!/querySelectorAll/.test(local), FIX);

const absolute = Rest.countsFromProfileDom(
  {
    querySelectorAll() {
      return [
        {
          getAttribute() {
            return "https://x.com/viewer/verified_followers";
          },
          textContent: "2,306 Followers"
        }
      ];
    }
  },
  "viewer"
);
assert(
  absolute.followers === 2306,
  "XFOFollowRest.countsFromProfileDom must read absolute https://x.com/<handle>/verified_followers links. That is the profile-header total. Do not reintroduce a second parser in content.js."
);

console.log("All profile-count parser tests passed.");
