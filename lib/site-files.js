/**
 * lib/site-files.js
 * ----------------------------------------------------------------------------
 * Maps between the built site's files (in _site/) and the addresses they are
 * served at, the way GitHub Pages does: a folder is served as its
 * index.html, and "/articles" also finds "/articles/index.html".
 *
 * Used by scripts/check-site.js (which reads every page) and by the browser
 * tests (which serve _site/ locally), so both agree on what exists.
 */

const fs = require("node:fs");
const path = require("node:path");

/** The built site, as produced by `npm run build`. */
const SITE_DIR = path.join(__dirname, "..", "_site");

/**
 * Lists every .html file under a folder, recursively. Call it to visit
 * every page of a built site.
 *
 * @param {string} dir
 * @returns {string[]} Absolute file paths.
 */
function listHtmlFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return listHtmlFiles(full);
    return entry.name.endsWith(".html") ? [full] : [];
  });
}

/**
 * Converts a file path in the site folder to the address it is served at
 * ("_site/articles/index.html" → "/articles/"). Call it to name a page in
 * reports, or to list the pages to visit.
 *
 * @param {string} siteDir
 * @param {string} file
 * @returns {string}
 */
function urlPathFor(siteDir, file) {
  const relative = "/" + path.relative(siteDir, file).split(path.sep).join("/");
  return relative.endsWith("/index.html") ? relative.slice(0, -"index.html".length) : relative;
}

/**
 * Finds the file that serves an address ("/articles/" →
 * "_site/articles/index.html"), or null when there is none. Addresses that
 * would climb out of the site folder ("/../x") find nothing. Call it to
 * check an internal link or to answer a request for a page.
 *
 * @param {string} siteDir
 * @param {string} urlPath  A decoded path, without query string or #fragment.
 * @returns {string|null}
 */
function fileForUrlPath(siteDir, urlPath) {
  const root = path.resolve(siteDir);
  const target = path.join(root, urlPath);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  const candidates = urlPath.endsWith("/")
    ? [path.join(target, "index.html")]
    : [target, path.join(target, "index.html"), `${target}.html`];
  return candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()) || null;
}

module.exports = { SITE_DIR, listHtmlFiles, urlPathFor, fileForUrlPath };
