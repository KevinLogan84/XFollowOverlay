/**
 * Isolated-world GraphQL must send the same fieldToggles contract as the
 * page hook. Run: node scripts/test-xgraphql-contract.js
 */
const fs = require("fs");
const path = require("path");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function functionSource(source, name) {
  const start = source.indexOf("function " + name);
  if (start < 0) {
    throw new Error(
      "content.js is missing " +
        name +
        ". xGraphql must send fieldToggles in its POST body. a60d671 patched pageGraphql only, so the isolated-world fallback still 400s UserByScreenName when the page hook is down. Pass toggles from graphqlFollow into xGraphql and set body.fieldToggles."
    );
  }
  const rest = source.slice(start);
  const next = rest.slice(1).search(/\n  function /);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

const content = fs.readFileSync(path.join(__dirname, "../content/content.js"), "utf8");
const xGraphql = functionSource(content, "xGraphql");
const graphqlFollow = functionSource(content, "graphqlFollow");

const FIX =
  "xGraphql must send fieldToggles in its POST body. a60d671 patched pageGraphql only, so the isolated-world fallback still 400s UserByScreenName when the page hook is down. Pass toggles from graphqlFollow into xGraphql, set body.fieldToggles, and retry a contract 400 with adjustContractFromError.";

assert(/if \(toggles\) body\.fieldToggles = toggles/.test(xGraphql), FIX);
assert(
  /xGraphql\(\s*queryId,\s*operationName,\s*variables,\s*feats,\s*toggles,\s*signal\s*\)/.test(
    graphqlFollow
  ),
  FIX
);
assert(/adjustContractFromError\(features,\s*toggles/.test(xGraphql), FIX);
assert(
  !/adjustFeaturesFromError\(features,\s*text\)/.test(xGraphql),
  FIX + " Do not stop at adjustFeaturesFromError; that helper ignores fieldToggles cannot be null."
);

console.log("All xGraphql contract tests passed.");
