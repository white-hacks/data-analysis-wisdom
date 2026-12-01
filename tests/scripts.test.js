/**
 * tests/scripts.test.js
 * ----------------------------------------------------------------------------
 * Unit tests for the maintenance scripts' building blocks: command-line
 * options (lib/cli.js), the YAML loader, the quote checker's verdicts,
 * the viz gallery records and the list of links to check. Nothing here goes
 * online. Run with `npm test`.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseOptions, UsageError } = require("../lib/cli");
const { parseYaml, loadContent } = require("../lib/load-content");
const { judgeQuote } = require("../scripts/verify-quotes");
const { toViz } = require("../scripts/fetch-vizzes");
const { collectUrls } = require("../scripts/check-links");

test("parseOptions reads flags, lists, repeated paths and counts", () => {
  const spec = { "--json": "flag", "--only": "list", "--text-dir": "paths", "--limit": "count" };
  assert.deepEqual(parseOptions([], spec), { json: false, "text-dir": [] });
  assert.deepEqual(parseOptions(["--json", "--only", "a, b", "--text-dir", "x", "--text-dir", "y", "--limit", "3"], spec), {
    json: true,
    only: ["a", "b"],
    "text-dir": ["x", "y"],
    limit: 3,
  });
});

test("parseOptions rejects unknown options, missing values and bad counts", () => {
  const spec = { "--only": "list", "--limit": "count" };
  for (const argv of [["--jsn"], ["--only"], ["--only", "--limit"], ["--limit", "0"], ["--limit", "2.5"], ["--limit", "ten"]]) {
    assert.throws(() => parseOptions(argv, spec), UsageError, argv.join(" "));
  }
});

test("parseYaml treats empty and comment-only files as having no data", () => {
  assert.deepEqual(parseYaml("", "quotes.yaml", []), []);
  assert.deepEqual(parseYaml("# nothing yet\n\n  # still nothing\n", "quotes.yaml", []), []);
  assert.throws(() => parseYaml("# nothing", "articles.yaml"), /content\/articles\.yaml is empty/);
  assert.throws(() => parseYaml("- summary: a: b", "articles.yaml"), /content\/articles\.yaml is not valid YAML/);
  assert.deepEqual(parseYaml("- id: x  # a comment", "articles.yaml"), [{ id: "x" }]);
});

test("judgeQuote: found anywhere passes; gone or absent fails; unreadable is left to a person", () => {
  const page = "x".repeat(2000) + " the quote is here ";
  assert.equal(judgeQuote("the quote is here", [{ text: "nothing" }, { text: page }]).status, "found");
  assert.equal(judgeQuote("absent", [{ text: page }]).status, "missing");
  assert.equal(judgeQuote("absent", [{ text: null, gone: true, note: "HTTP 404" }]).status, "missing");
  assert.equal(judgeQuote("absent", [{ text: null, note: "PDF" }]).status, "unchecked");
  // A short downloaded page may be drawn by JavaScript…
  assert.equal(judgeQuote("absent", [{ text: "short" }]).status, "unchecked");
  // …but a short --text-dir file is the article itself.
  assert.equal(judgeQuote("absent", [{ text: "short", local: true }]).status, "missing");
});

test("toViz builds the viz page and thumbnail addresses", () => {
  assert.deepEqual(toViz("a.b", { title: "T", defaultViewRepoUrl: "Workbook/sheets/View", viewCount: 5 }), {
    title: "T",
    url: "https://public.tableau.com/app/profile/a.b/viz/Workbook/View",
    thumbnail: "https://public.tableau.com/static/images/Wo/Workbook/View/4_3.png",
    views: 5,
    favorites: 0,
  });
});

test("check-links covers every article, alternate, profile and website", () => {
  const content = loadContent();
  const urls = collectUrls(content);
  const alternates = content.articles.reduce((n, a) => n + (a.alternates || []).length, 0);
  const websites = content.people.filter((p) => p.website).length;
  assert.equal(urls.length, content.articles.length + alternates + content.people.length + websites);
  for (const target of urls.filter((u) => u.label.startsWith("person:") && !u.label.endsWith(":website"))) {
    assert.match(target.apiUrl, /^https:\/\/public\.tableau\.com\/profile\/api\//);
  }
});
