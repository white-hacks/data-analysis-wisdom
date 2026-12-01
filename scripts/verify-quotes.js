#!/usr/bin/env node
/**
 * scripts/verify-quotes.js
 * ----------------------------------------------------------------------------
 * Confirms that every quote in content/quotes.yaml still appears word for
 * word in its source article.
 *
 * WHEN TO RUN
 *   After adding or editing quotes, and occasionally to catch articles that
 *   were edited or taken down:
 *     npm run verify:quotes
 *   Behind a proxy:  NODE_USE_ENV_PROXY=1 npm run verify:quotes
 *
 * HOW IT MATCHES
 *   Both the quote and the page text are normalised (lower case, curly and
 *   straight quotes unified, dashes unified, ALL whitespace removed) so that
 *   line breaks or HTML formatting inside a sentence don't cause false alarms.
 *   A leading/trailing "…" in the quote marks a cut sentence and is ignored.
 *
 * OPTIONS
 *   --text-dir <dir>   Read "<dir>/<article-id>.txt" instead of fetching the
 *                      page (useful offline, and for PDFs, which this script
 *                      cannot read itself). May be given more than once.
 *   --only <id,...>    Only check quotes from these article ids.
 *
 * A quote passes when it is found in the article or in one of its
 * "alternates" (the same article published elsewhere). Exits with code 1
 * when a quote cannot be found or its source no longer answers (404, 410,
 * server error, no response), so it can run in CI. PDFs, pages that block
 * scripts and pages drawn by JavaScript are listed as "not checked".
 */

const fs = require("node:fs");
const path = require("node:path");
const { loadContent } = require("../lib/load-content");
const { BLOCKED_STATUSES, request, discardBody, mapWithConcurrency } = require("../lib/http");
const { readOptions } = require("../lib/cli");
const { htmlToText, quoteAppearsIn } = require("../lib/text");

/**
 * Downloads one page and returns its plain text. Called by
 * getArticleTexts() for each source of a quoted article (its URL and any
 * alternates).
 *
 * @param {string} url
 * @returns {Promise<{text: string|null, gone?: boolean, note?: string}>}
 *   `gone` marks a source that no longer answers (404, 410, server error or
 *   no response): a failure, unlike PDFs and bot blocks, which a person has
 *   to check by hand.
 */
async function fetchPageText(url) {
  try {
    const response = await request(url, { timeoutMs: 30000 });
    const type = response.headers.get("content-type") || "";
    let result = null;
    if (BLOCKED_STATUSES.has(response.status)) result = { text: null, note: `HTTP ${response.status}: the site blocks scripts, check in a browser` };
    else if (!response.ok) result = { text: null, gone: true, note: `source unreachable: HTTP ${response.status}` };
    else if (type.includes("pdf")) result = { text: null, note: "PDF: check by hand or pass --text-dir" };
    if (result) {
      await discardBody(response);
      return result;
    }
    return { text: htmlToText(await response.text()) };
  } catch (error) {
    return { text: null, gone: true, note: `source unreachable: ${error.message}` };
  }
}

/**
 * Gets the plain text of every version of an article: a --text-dir file for
 * the article itself when available (otherwise its page), plus the pages of
 * its alternates (other places the same article was published).
 * Called by main() once per quoted article.
 *
 * @param {object} article  An entry from articles.yaml.
 * @param {string[]} textDirs
 * @returns {Promise<{text: string|null, local?: boolean, gone?: boolean, note?: string}[]>}
 *   Main source first. `local` marks text read from a --text-dir file.
 */
async function getArticleTexts(article, textDirs) {
  const local = textDirs.map((dir) => path.join(dir, `${article.id}.txt`)).find((file) => fs.existsSync(file));
  const main = local ? { text: fs.readFileSync(local, "utf8"), local: true } : await fetchPageText(article.url);
  const alternates = await Promise.all((article.alternates || []).map((alt) => fetchPageText(alt.url)));
  return [main, ...alternates];
}

/**
 * Decides what to report for one quote, given the texts of its sources:
 * "found" in any source; "missing" when the main source is gone or the
 * text is readable but the quote isn't in it; "unchecked" when nothing
 * could be read or a downloaded page is too short to judge. Called by
 * main() for every selected quote, and by the tests.
 *
 * @param {string} quoteText
 * @param {{text: string|null, local?: boolean, gone?: boolean, note?: string}[]} sources  Main source first.
 * @returns {{status: "found"|"missing"|"unchecked", note?: string}}
 */
function judgeQuote(quoteText, sources) {
  if (sources.some((source) => source.text && quoteAppearsIn(source.text, quoteText))) return { status: "found" };
  const [main] = sources;
  if (main.gone) return { status: "missing", note: main.note };
  const readable = sources.filter((source) => source.text);
  if (!readable.length) return { status: "unchecked", note: main.note };
  // Single-page apps send an almost empty HTML shell and draw the article
  // with JavaScript, so a short downloaded page may simply not contain the
  // text yet. A --text-dir file is the article as a person saved it: trust it.
  if (readable.every((source) => !source.local && source.text.length < 1500)) {
    return { status: "unchecked", note: "page may be drawn by JavaScript: check by hand or pass --text-dir" };
  }
  return { status: "missing", note: "not found in the source" };
}

/** Command-line options (see OPTIONS above). */
const OPTION_SPEC = { "--text-dir": "paths", "--only": "list" };

/** Entry point: checks the selected quotes and prints a report. Stops before any request on a bad option. */
async function main() {
  const { quotes, articles } = loadContent();
  const articlesById = new Map(articles.map((a) => [a.id, a]));
  const { "text-dir": textDirs, only } = readOptions("verify-quotes", OPTION_SPEC, ({ only: wanted }) => {
    const unknown = (wanted || []).filter((id) => !articlesById.has(id));
    if (unknown.length) return `unknown article id(s): ${unknown.join(", ")} (see content/articles.yaml)`;
  });
  const selected = quotes.filter((q) => !only || only.includes(q.article));

  // Download each source article once, even if it has several quotes.
  const neededIds = [...new Set(selected.map((q) => q.article))];
  const texts = new Map();
  await mapWithConcurrency(neededIds, 6, async (id) => {
    const article = articlesById.get(id);
    texts.set(id, article ? await getArticleTexts(article, textDirs) : [{ text: null, gone: true, note: "unknown article id" }]);
  });

  const counts = { found: 0, missing: 0, unchecked: 0 };
  for (const quote of selected) {
    const label = `${quote.author} (${quote.article})`;
    const { status, note } = judgeQuote(quote.text, texts.get(quote.article));
    counts[status]++;
    const mark = { found: "✓", missing: "✗", unchecked: "?" }[status];
    const excerpt = `${quote.text.slice(0, 70)}${quote.text.length > 70 ? "…" : ""}`;
    console.log(`${mark}  ${label}: ${status === "unchecked" ? `not checked: ${note}` : excerpt}${status === "missing" ? `  (${note})` : ""}`);
  }
  console.log(`\n${selected.length} quotes: ${counts.found} verified, ${counts.missing} not found or unreachable, ${counts.unchecked} not checked.`);
  process.exitCode = counts.missing ? 1 : 0;
}

if (require.main === module) main();

module.exports = { judgeQuote };
