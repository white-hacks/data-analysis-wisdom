#!/usr/bin/env node
/**
 * scripts/check-site.js
 * ----------------------------------------------------------------------------
 * Checks the BUILT website in _site/ for problems a visitor would notice.
 * Works offline and needs no extra packages.
 *
 * WHEN TO RUN
 *   After `npm run build` (CI runs it on every push):
 *     npm run check:site
 *
 * WHAT IT CHECKS, on every HTML page
 *   - internal links point to a page that exists, and "#anchors" to an id
 *     that exists on that page; images, stylesheets, icons and scripts
 *     point to files that exist;
 *   - the page has a <title>, a meta description and exactly one <h1>;
 *   - no id is used twice; every <img> has an alt attribute;
 *   - links that open a new tab carry rel="noopener";
 *   - no template leftovers such as "undefined", "NaN" or "[object Object]",
 *     in the text or in attributes people see or hear (alt, title,
 *     aria-label, meta content).
 *
 * Exits with code 1 when anything is wrong, listing each problem.
 */

const fs = require("node:fs");
const { SITE_DIR, listHtmlFiles, urlPathFor, fileForUrlPath } = require("../lib/site-files");

/**
 * Reads one attribute from a tag's source ('<a href="/x/">' → "/x/"),
 * with double or single quotes. Returns undefined when it is absent.
 * Called by attributeValues() and checkPage().
 * @param {string} tagSource
 * @param {string} attribute
 * @returns {string|undefined}
 */
function attributeOf(tagSource, attribute) {
  const match = tagSource.match(new RegExp(`\\s${attribute}=("|')(.*?)\\1`, "is"));
  return match ? match[2] : undefined;
}

/**
 * Collects the values of one attribute for every matching tag.
 * Deliberately simple: the site's own HTML is regular and generated.
 * Called for ids (duplicate and #anchor checks) and for the attributes
 * searched for template leftovers.
 * @param {string} html
 * @param {string} tag
 * @param {string} attribute
 * @returns {string[]}
 */
function attributeValues(html, tag, attribute) {
  const values = [];
  const tagPattern = new RegExp(`<${tag}\\b[^>]*>`, "gi");
  for (const match of html.matchAll(tagPattern)) {
    const value = attributeOf(match[0], attribute);
    if (value !== undefined) values.push(value);
  }
  return values;
}

/**
 * Strips scripts, styles and tags to get the visible text of a page.
 * Called by checkPage() for the template-leftover check.
 * @param {string} html
 * @returns {string}
 */
function visibleText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

/** References to files outside the site, checked by `npm run check:links` instead. */
const EXTERNAL = /^(https?:|mailto:|tel:|data:|\/\/)/i;

/**
 * Checks one internal reference (a link, image, stylesheet or script) from a
 * page: the file must exist and, for links with a "#fragment", the id must
 * exist on the target page. Called by checkPage() for every reference;
 * external ones are skipped.
 *
 * @param {object} context  { siteDir, file, where, idsByFile } for the page.
 * @param {string} ref      The attribute's value.
 * @param {string} kind     "link", "image", "stylesheet"… (used in messages).
 * @returns {string|null} A problem, or null.
 */
function checkReference({ siteDir, file, where, idsByFile }, ref, kind) {
  if (!ref || EXTERNAL.test(ref)) return null;
  try {
    // Resolve relative to the current page, as a browser would.
    const resolved = new URL(ref, `https://site.local${where}`);
    const pathname = decodeURIComponent(resolved.pathname);
    const target = pathname === where || ref.startsWith("#") ? file : fileForUrlPath(siteDir, pathname);
    if (!target) return `${where}: broken internal ${kind} ${ref}`;
    const fragment = decodeURIComponent(resolved.hash.slice(1));
    if (fragment && target.endsWith(".html") && !(idsByFile.get(target) || new Set()).has(fragment)) {
      return `${where}: ${kind} ${ref} points to a missing anchor`;
    }
    return null;
  } catch {
    return `${where}: malformed URL ${ref}`;
  }
}

/**
 * Runs every check on one page. Called by checkSite() for each HTML file.
 * @param {string} siteDir
 * @param {string} file
 * @param {Map<string, Set<string>>} idsByFile  ids defined on each page (for #anchor checks)
 * @returns {string[]} Problems found.
 */
function checkPage(siteDir, file, idsByFile) {
  const html = fs.readFileSync(file, "utf8");
  const where = urlPathFor(siteDir, file);
  const context = { siteDir, file, where, idsByFile };
  const problems = [];
  /** Records a problem returned by a check, if any. */
  const note = (problem) => problem && problems.push(problem);

  if (!/<title>[^<]+<\/title>/i.test(html)) problems.push(`${where}: missing <title>`);
  if (!/<meta name="description" content="[^"]+"/i.test(html)) problems.push(`${where}: missing meta description`);
  const h1Count = (html.match(/<h1\b/gi) || []).length;
  if (h1Count !== 1) problems.push(`${where}: has ${h1Count} <h1> elements (expected 1)`);

  const seen = new Set();
  for (const id of attributeValues(html, "[a-z0-9]+", "id")) {
    if (seen.has(id)) problems.push(`${where}: duplicate id "${id}"`);
    seen.add(id);
  }

  for (const match of html.matchAll(/<a\b[^>]*>/gi)) {
    const tag = match[0];
    const href = attributeOf(tag, "href");
    if (href === undefined) continue;
    const rel = attributeOf(tag, "rel") || "";
    if (attributeOf(tag, "target") === "_blank" && !/\bnoopener\b/i.test(rel)) problems.push(`${where}: new-tab link without rel="noopener": ${href}`);
    note(checkReference(context, href, "link"));
  }
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    // alt="" is right for decorative images; only a missing alt is wrong.
    if (attributeOf(match[0], "alt") === undefined) problems.push(`${where}: <img> without alt attribute`);
    note(checkReference(context, attributeOf(match[0], "src"), "image"));
  }
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) note(checkReference(context, attributeOf(match[0], "href"), `<link rel="${attributeOf(match[0], "rel") || ""}">`));
  for (const match of html.matchAll(/<script\b[^>]*>/gi)) note(checkReference(context, attributeOf(match[0], "src"), "script"));

  // Template leftovers, in the text and in attributes people see or hear.
  const attributeText = ["alt", "title", "aria-label", "content"].flatMap((name) => attributeValues(html, "[a-z0-9]+", name));
  const text = [visibleText(html), ...attributeText].join(" | ");
  for (const leftover of ["undefined", "[object Object]", "NaN"]) {
    if (new RegExp(`(^|[^A-Za-z])${leftover.replace(/[[\]]/g, "\\$&")}([^A-Za-z]|$)`).test(text)) {
      problems.push(`${where}: page contains "${leftover}"`);
    }
  }
  return problems;
}

/**
 * Checks every page of a built site.
 * Call it from tests with a folder of your own; the command line uses _site/.
 * @param {string} [siteDir]
 * @returns {{pages: number, problems: string[]}}
 */
function checkSite(siteDir = SITE_DIR) {
  const files = listHtmlFiles(siteDir);
  const idsByFile = new Map(files.map((file) => [file, new Set(attributeValues(fs.readFileSync(file, "utf8"), "[a-z0-9]+", "id"))]));
  return { pages: files.length, problems: files.flatMap((file) => checkPage(siteDir, file, idsByFile)) };
}

/** Entry point when run from the command line. */
function main() {
  if (!fs.existsSync(SITE_DIR)) {
    console.error("No _site/ folder: run `npm run build` first.");
    process.exitCode = 1;
    return;
  }
  const { pages, problems } = checkSite();
  for (const problem of problems) console.log(`✗ ${problem}`);
  console.log(`\n${pages} pages checked, ${problems.length} problem(s).`);
  process.exitCode = problems.length ? 1 : 0;
}

if (require.main === module) main();

module.exports = { checkSite };
