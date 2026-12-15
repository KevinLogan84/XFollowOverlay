/**
 * Days / pace badges are gone. Nothing may start the timeline crawl.
 * b44c002 removed the badges but left pumpMetricsQueue() after an early
 * return. The old status-dot check only looked for any `return`, so it
 * still passed on that commit.
 * Run: node scripts/test-no-timeline-crawl.js
 */
const fs = require("fs");
const path = require("path");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const FIX =
  "Do not call pumpMetricsQueue() from enqueueMetrics or kickVisibleMetrics. That crawl spends X's UserTweets window for Days badges. b44c002 left the call in place after an early return, and a check that only looks for `return` still passes on that commit. Delete the call.";

function functionSource(source, name) {
  const start = source.indexOf("function " + name);
  if (start < 0) {
    throw new Error("content.js is missing " + name + ". " + FIX);
  }
  const rest = source.slice(start);
  const next = rest.slice(1).search(/\n  (?:async )?function /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

const content = fs.readFileSync(path.join(__dirname, "../content/content.js"), "utf8");
const enqueue = functionSource(content, "enqueueMetrics");
const kick = functionSource(content, "kickVisibleMetrics");

assert(!/pumpMetricsQueue\s*\(/.test(enqueue), FIX);
assert(!/pumpMetricsQueue\s*\(/.test(kick), FIX);
assert(!/metricsQueue\.push\(/.test(enqueue), FIX);

console.log("All timeline-crawl guard tests passed.");
