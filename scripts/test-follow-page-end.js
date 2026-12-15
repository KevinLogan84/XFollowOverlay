/**
 * Follow-list pagination must use the shared end rule.
 * Run: node scripts/test-follow-page-end.js
 */
const fs = require("fs");
const path = require("path");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const FIX =
  "Delete the inline follow-list end condition in paginateFollowGraph (`done: !parsed.cursor || parsed.cursor === cursor || !pageCount`). One empty page then marks the crawl exhausted and saves a short list. 5a4c759 left that fallback beside FollowRest.followPageEnd, which retries one empty page and stops on a 0| cursor. Call FollowRest.followPageEnd only.";

function functionSource(source, name) {
  const start = source.indexOf("function " + name);
  if (start < 0) throw new Error("content.js is missing " + name + ". " + FIX);
  const rest = source.slice(start);
  const next = rest.slice(1).search(/\n  (?:async )?function /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

const content = fs.readFileSync(path.join(__dirname, "../content/content.js"), "utf8");
const paginate = functionSource(content, "paginateFollowGraph");

assert(/FollowRest\.followPageEnd\(/.test(paginate), FIX);
assert(!/!\s*pageCount/.test(paginate), FIX);

console.log("All follow-page-end tests passed.");
