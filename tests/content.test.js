/**
 * tests/content.test.js
 * ----------------------------------------------------------------------------
 * Checks the real content files and the catalog built from them.
 * Run with `npm test` (uses Node's built-in test runner, no extra packages).
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const { loadContent } = require("../lib/load-content");
const { buildCatalog } = require("../lib/catalog");
const { validateContent } = require("../lib/validate");

const content = loadContent();
const catalog = buildCatalog(content);

/** Finds a topic page in the built catalog by "category/subcategory". */
function topicByKey(key) {
  return catalog.topics.find((t) => t.key === key);
}

/** Lists the article ids shown anywhere on a topic page (main list + sections). */
function articleIdsOnTopic(key) {
  const topic = topicByKey(key);
  const items = [...topic.placements.main, ...topic.placements.sections.flatMap((s) => s.items)];
  return new Set(items.map((item) => item.article.id));
}

test("content files pass validation with no errors", () => {
  const { errors } = validateContent(content);
  assert.deepEqual(errors, []);
});

test("the six categories follow the guide, in order", () => {
  assert.deepEqual(
    catalog.categories.map((c) => c.title),
    ["Tableau basics", "Visualization", "Data manipulation", "Data career tips", "Extra", "Miscellaneous"],
  );
  assert.equal(catalog.categories.find((c) => c.slug === "miscellaneous").topics.length, 0);
});

test("an article re-listed in the guide appears on every topic it belongs to", () => {
  // "33 Ways to Tableau" is listed in Basic charting, then referenced again
  // in Best practices and Dashboard interactivity.
  for (const key of ["tableau-basics/basic-charting", "visualization/best-practices", "visualization/dashboard-interactivity"]) {
    assert.ok(articleIdsOnTopic(key).has("sleeper-33-ways"), `missing on ${key}`);
  }
  // Dimensions and Measures help page: Blue vs. green, then Dimensions vs. measures.
  assert.ok(articleIdsOnTopic("tableau-basics/blue-vs-green").has("tableau-dimensions-measures"));
  assert.ok(articleIdsOnTopic("tableau-basics/dimensions-vs-measures").has("tableau-dimensions-measures"));
});

test("special sections from the guide are populated", () => {
  const tableCalcs = topicByKey("data-manipulation/table-calculations");
  const partitioning = tableCalcs.placements.sections.find((s) => s.slug === "partitioning-vs-addressing");
  assert.ok(partitioning.items.length >= 3);
});

test("every quote is shown on an existing topic page or category", () => {
  const validTargets = new Set([...catalog.topics.map((t) => t.key), ...catalog.categories.map((c) => c.slug)]);
  for (const quote of catalog.quotes) {
    assert.ok(validTargets.has(quote.topic), `quote by ${quote.author} has no valid topic`);
    assert.ok(quote.source, `quote by ${quote.author} has no source article`);
  }
  const shown = catalog.categories.reduce((sum, c) => sum + c.quoteCount, 0);
  assert.equal(shown, catalog.quotes.length);
});

test("the menu lists Home, Articles, Visualizations and Short quotes with their sub-pages", () => {
  const [home, articles, visualizations, quotes] = catalog.navigation;
  assert.deepEqual(catalog.navigation.map((n) => n.title), ["Home", "Articles", "Visualizations", "Short quotes"]);
  assert.equal(home.children.length, 0);
  assert.equal(articles.children.length, catalog.categories.length);
  assert.equal(articles.children.find((c) => c.title === "Tableau basics").children.length, 6);
  assert.equal(articles.children.find((c) => c.title === "Miscellaneous").children.length, 0);
  assert.equal(visualizations.children.length, catalog.people.length);
  assert.equal(quotes.children.length, catalog.categories.length);
});

test("every page URL is unique", () => {
  const urls = [
    ...catalog.categories.flatMap((c) => [c.url, c.quotesUrl]),
    ...catalog.topics.map((t) => t.url),
    ...catalog.people.map((p) => p.url),
  ];
  assert.equal(new Set(urls).size, urls.length);
});

test("featured people link to a Tableau Public profile and have a gallery", () => {
  for (const person of catalog.people) {
    assert.match(person.tableauPublic, /^https:\/\/public\.tableau\.com\/app\/profile\//);
    assert.ok(person.gallery.vizzes.length > 0, `${person.name} has no vizzes`);
    for (const viz of person.gallery.vizzes) assert.match(viz.url, /^https:\/\/public\.tableau\.com\//);
  }
});

test("Playfair originals are listed as alternates instead of duplicate cards", () => {
  const schemas = catalog.articles.find((a) => a.id === "sleeper-psychological-schemas");
  assert.equal(schemas.alternates[0].publisher, "Playfair Data");
  assert.match(schemas.alternates[0].url, /^https:\/\/playfairdata\.com\//);
  const titles = topicByKey("visualization/psychology").placements.main.map((i) => i.article.title.toLowerCase());
  assert.equal(titles.filter((t) => t.includes("psychological schemas")).length, 1);
});

test("no article card is shown twice on the same page", () => {
  // Every topic page, and the category pages that list articles directly.
  const pages = [...catalog.topics, ...catalog.categories.filter((c) => !c.topics.length).map((c) => ({ key: c.slug, placements: c.placements }))];
  for (const page of pages) {
    const items = [...page.placements.main, ...page.placements.sections.flatMap((s) => s.items)];
    const ids = items.map((item) => item.article.id);
    assert.equal(new Set(ids).size, ids.length, `duplicate card on ${page.key}`);
  }
});

test("bylines match the sources (guest posts and single-author posts)", () => {
  const authors = (id) => catalog.articles.find((a) => a.id === id).authors;
  assert.deepEqual(authors("flerlage-include-exclude"), ["Kirk Munroe"]);
  assert.deepEqual(authors("flerlage-playing-with-parameter-actions"), ["Kevin Flerlage"]);
  assert.deepEqual(authors("flerlage-beyond-show-me"), ["Ken Flerlage"]);
  assert.deepEqual(authors("li-three-lod-use-cases"), ["Romy Li"]);
  // A quote's author is one of its article's authors (or "First author et
  // al."), except in interviews, where the interviewee named in the title
  // is quoted.
  for (const quote of catalog.quotes) {
    const source = quote.source;
    const ok =
      source.authors.includes(quote.author) ||
      quote.author === `${source.authors[0]} et al.` ||
      quote.author === source.authors.join(" & ") ||
      source.title.includes(quote.author);
    assert.ok(ok, `"${quote.text.slice(0, 40)}…" is credited to ${quote.author}, but ${source.id} is by ${source.authors.join(", ")}`);
  }
});

test("viz thumbnails use the small preview image, or none when Tableau Public has no preview", () => {
  for (const person of catalog.people) {
    for (const viz of person.gallery.vizzes) {
      if (viz.thumbnail !== null) assert.match(viz.thumbnail, /^https:\/\/public\.tableau\.com\/static\/images\/.+\/4_3\.png$/);
    }
  }
});

test("articles by featured people link to their Visualizations page", () => {
  const article = catalog.articles.find((a) => a.id === "lyons-top-15-lods");
  assert.deepEqual(article.authorLinks, [{ name: "Bethany Lyons", url: "/visualizations/bethany-lyons/" }]);
});
