/**
 * lib/tableau-public.js
 * ----------------------------------------------------------------------------
 * Every Tableau Public address the project uses, in one place: profile
 * pages, the (unofficial) JSON endpoints behind them, viz pages and
 * thumbnails. If Tableau Public changes its URLs, this is the file to update.
 *
 * Used by scripts/fetch-vizzes.js (galleries), scripts/check-links.js
 * (profile checks) and lib/validate.js (profile URL format). No network
 * access here: these functions only build and read URLs.
 */

/** Where every Tableau Public page, image and endpoint lives. */
const ORIGIN = "https://public.tableau.com";

/**
 * Reads the profile name from a Tableau Public profile URL
 * ("https://public.tableau.com/app/profile/andy.kriebel" → "andy.kriebel").
 * Call it on a people.yaml `tableauPublic` value before building any of the
 * URLs below.
 *
 * @param {string} url
 * @returns {string|null} The profile name, or null when `url` is not a profile URL.
 */
function profileNameFromUrl(url) {
  const match = /^https:\/\/public\.tableau\.com\/(?:app\/)?profile\/([^/?#]+)/.exec(String(url || ""));
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

/**
 * The JSON endpoint describing a profile (name, avatar, follower count).
 * It answers 404 for a name that doesn't exist, unlike the profile page,
 * which answers 200 for any name. Called by fetch-vizzes and check-links.
 *
 * @param {string} profileName
 * @returns {string}
 */
function profileApiUrl(profileName) {
  return `${ORIGIN}/profile/api/${encodeURIComponent(profileName)}`;
}

/**
 * The JSON endpoint listing one page of a profile's public workbooks.
 * Called by fetch-vizzes for each page while scanning a profile.
 *
 * @param {string} profileName
 * @param {number} start  Index of the first workbook (0, 50, 100…).
 * @param {number} count  Workbooks per page (Tableau Public accepts up to 50).
 * @returns {string}
 */
function workbooksApiUrl(profileName, start, count) {
  const name = encodeURIComponent(profileName);
  return `${ORIGIN}/public/apis/workbooks?profileName=${name}&start=${start}&count=${count}&visibility=NON_HIDDEN`;
}

/**
 * The page of one viz, opened when a visitor clicks its card.
 * Called by fetch-vizzes when it saves a gallery.
 *
 * @param {string} profileName
 * @param {string} repo   Workbook id, e.g. "TheTableauChartCatalog".
 * @param {string} sheet  View id, e.g. "TableauChartExamples".
 * @returns {string}
 */
function vizUrl(profileName, repo, sheet) {
  return `${ORIGIN}/app/profile/${encodeURIComponent(profileName)}/viz/${repo}/${sheet}`;
}

/**
 * The 736×454 preview image of a viz, the size Tableau Public's own
 * galleries use (".../1.png" would be the full-size render, often several
 * MB). Called by fetch-vizzes when it saves a gallery.
 *
 * @param {string} repo
 * @param {string} sheet
 * @returns {string}
 */
function thumbnailUrl(repo, sheet) {
  return `${ORIGIN}/static/images/${repo.slice(0, 2)}/${repo}/${sheet}/4_3.png`;
}

module.exports = { profileNameFromUrl, profileApiUrl, workbooksApiUrl, vizUrl, thumbnailUrl };
