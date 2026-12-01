#!/usr/bin/env node
/**
 * scripts/fetch-vizzes.js
 * ----------------------------------------------------------------------------
 * Downloads each featured person's Tableau Public profile and their most
 * favourited vizzes, and saves them to content/vizzes.json for the
 * Visualizations pages.
 *
 * WHEN TO RUN
 *   After adding someone to content/people.yaml, or every few months to
 *   refresh the galleries:
 *     npm run fetch:vizzes                     (everyone)
 *     npm run fetch:vizzes -- --only shreya-arya
 *   Behind a proxy:  NODE_USE_ENV_PROXY=1 npm run fetch:vizzes
 *
 * OPTIONS
 *   --only <slug,...>  Only refresh these people (others are kept as they are).
 *   --limit <n>        Vizzes kept per person (default 12).
 *   --scan <n>         Workbooks scanned per person before picking the most
 *                      favourited (default: all of them; Tableau Public
 *                      serves 50 per request).
 *
 * It uses the public JSON endpoints behind public.tableau.com profile pages. They are
 * not an official API; their addresses are built in lib/tableau-public.js,
 * the one place to update if Tableau changes them. The website build never
 * calls Tableau Public: it reads the saved JSON, and thumbnails are loaded
 * from Tableau Public by the visitor's browser.
 */

const fs = require("node:fs");
const path = require("node:path");
const { loadContent, CONTENT_DIR } = require("../lib/load-content");
const { request, getJson } = require("../lib/http");
const { readOptions } = require("../lib/cli");
const { profileNameFromUrl, profileApiUrl, workbooksApiUrl, vizUrl, thumbnailUrl } = require("../lib/tableau-public");

const PAGE_SIZE = 50; // Maximum page size Tableau Public accepts.

/**
 * Thumbnails smaller than this are Tableau Public's grey "no preview"
 * placeholder (about 1.2 KB), not a picture of the viz.
 */
const PLACEHOLDER_MAX_BYTES = 2000;

/**
 * Converts one workbook record from Tableau Public into the shape the site
 * uses: title, viz page URL, thumbnail URL (see thumbnailUrl() in
 * lib/tableau-public.js) and popularity counts. Called by fetchPerson() for
 * every workbook.
 *
 * @param {string} profileName
 * @param {object} workbook  Record from the workbooks endpoint.
 * @returns {{title: string, url: string, thumbnail: string, views: number, favorites: number}}
 */
function toViz(profileName, workbook) {
  // defaultViewRepoUrl looks like "Workbook/sheets/Sheet".
  const [repo, , sheet] = workbook.defaultViewRepoUrl.split("/");
  return {
    title: workbook.title,
    url: vizUrl(profileName, repo, sheet),
    thumbnail: thumbnailUrl(repo, sheet),
    views: workbook.viewCount || 0,
    favorites: workbook.numberOfFavorites || 0,
  };
}

/**
 * Checks that a viz's thumbnail is a real picture. Tableau Public answers
 * 200 with a tiny grey placeholder when it has no preview for a viz; the
 * site then shows a titled tile instead (vizCard in macros/components.njk).
 * Called by fetchPerson() for each viz kept in a gallery.
 *
 * @param {{thumbnail: string|null}} viz  Updated in place: thumbnail becomes null.
 */
async function checkThumbnail(viz) {
  try {
    const response = await request(viz.thumbnail);
    const bytes = (await response.arrayBuffer()).byteLength;
    if (!response.ok || bytes < PLACEHOLDER_MAX_BYTES) viz.thumbnail = null;
  } catch {
    // Network trouble: keep the URL; the next refresh checks it again.
  }
}

/**
 * Downloads one person's profile and picks their most favourited vizzes
 * (ties broken by view count).
 * Called by main() for each person being refreshed.
 *
 * @param {object} person  Entry from people.yaml.
 * @param {{limit: number, scan: number}} options
 * @returns {Promise<object>} The record stored in vizzes.json.
 */
async function fetchPerson(person, { limit, scan }) {
  const profileName = profileNameFromUrl(person.tableauPublic);
  if (!profileName) throw new Error(`Not a Tableau Public profile URL: ${person.tableauPublic}`);
  const profile = await getJson(profileApiUrl(profileName));

  // Page through the workbooks, never asking for more than `scan` in all.
  const workbooks = [];
  for (let start = 0; start < scan; start += PAGE_SIZE) {
    const count = Math.min(PAGE_SIZE, scan - start);
    const page = await getJson(workbooksApiUrl(profileName, start, count));
    workbooks.push(...(page.contents || []).slice(0, count));
    if (!page.contents || page.contents.length < count) break;
  }

  const vizzes = workbooks
    .filter((wb) => wb.defaultViewRepoUrl)
    .map((wb) => toViz(profileName, wb))
    .sort((a, b) => b.favorites - a.favorites || b.views - a.views)
    .slice(0, limit);
  for (const viz of vizzes) await checkThumbnail(viz);

  // profileName and displayName are kept for people reading vizzes.json;
  // the site itself uses the rest.
  return {
    profileName,
    displayName: profile.name || person.name,
    avatarUrl: profile.avatarUrl || null,
    workbookCount: profile.visibleWorkbookCount || workbooks.length,
    followers: profile.totalNumberOfFollowers || 0,
    fetchedAt: new Date().toISOString().slice(0, 10),
    vizzes,
  };
}

/** Command-line options (see OPTIONS above). */
const OPTION_SPEC = { "--only": "list", "--limit": "count", "--scan": "count" };

/** Entry point: refreshes vizzes.json. Stops before any request on a bad option. */
async function main() {
  const { people, vizzes: existing } = loadContent();
  const slugs = people.map((p) => p.slug);
  const { only, limit = 12, scan = Infinity } = readOptions("fetch-vizzes", OPTION_SPEC, ({ only: wanted }) => {
    const unknown = (wanted || []).filter((slug) => !slugs.includes(slug));
    if (unknown.length) return `unknown person slug(s): ${unknown.join(", ")} (see content/people.yaml)`;
  });
  const output = { ...existing };

  for (const person of people) {
    if (only && !only.includes(person.slug)) continue;
    try {
      output[person.slug] = await fetchPerson(person, { limit, scan });
      console.log(`✓ ${person.name}: ${output[person.slug].vizzes.length} vizzes`);
    } catch (error) {
      console.error(`✗ ${person.name}: ${error.message} (kept previous data)`);
      process.exitCode = 1;
    }
  }

  // Drop people who were removed from people.yaml.
  for (const key of Object.keys(output)) if (!slugs.includes(key)) delete output[key];

  fs.writeFileSync(path.join(CONTENT_DIR, "vizzes.json"), JSON.stringify(output, null, 2) + "\n");
  console.log("Saved content/vizzes.json");
}

if (require.main === module) main();

module.exports = { toViz };
