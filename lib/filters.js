/**
 * lib/filters.js
 * ----------------------------------------------------------------------------
 * The small formatting helpers the page templates use as Nunjucks filters,
 * e.g. {{ article.published | readableDate }}. eleventy.config.js registers
 * every function in FILTERS under its key; the tests import them directly.
 *
 * Each one is a pure function of its arguments (no file or network access),
 * so it can be reused in scripts as well as templates.
 */

/** Month names for readableDate. */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * Formats a "YYYY", "YYYY-MM" or "YYYY-MM-DD" string for display
 * ("2019-11" → "Nov 2019", "2019-11-22" → "22 Nov 2019").
 * Called by the article card for publication dates (lib/validate.js makes
 * sure every date in the content is a real one).
 *
 * @param {string|number|undefined} value
 * @returns {string}
 */
function readableDate(value) {
  if (!value) return "";
  const [year, month, day] = String(value).split("-");
  if (!month) return year;
  const monthName = MONTHS[Number(month) - 1];
  return day ? `${Number(day)} ${monthName} ${year}` : `${monthName} ${year}`;
}

/**
 * Shortens large numbers for viz statistics (9271 → "9.3K", 4399555 → "4.4M").
 * Called by the viz cards and the author pages. Written by hand rather than
 * with Intl's compact notation, whose output ("9.3K" vs "9.3k") varies
 * between Node.js versions.
 *
 * @param {number} value
 * @returns {string}
 */
function compactNumber(value) {
  const n = Number(value) || 0;
  const round = (x) => Number(x.toFixed(1));
  // Compare after rounding, so 999,950 becomes "1M" rather than "1000K".
  if (Math.abs(round(n / 1e3)) >= 1e3) return `${round(n / 1e6)}M`;
  if (Math.abs(n) >= 1e3) return `${round(n / 1e3)}K`;
  return String(n);
}

/**
 * Turns straight quotes and apostrophes into typographic ones
 * (don't → don’t, "x" → “x”), so quotes typed either way look the same.
 * Called by the quote cards; the content files may use either style.
 *
 * @param {string} text
 * @returns {string}
 */
function smartQuotes(text) {
  return String(text ?? "")
    .replace(/'(?=\d)/g, "\u2019") // '90s
    .replace(/(^|[\s(\[{\u2014\u2013-])"/g, "$1\u201C")
    .replace(/"/g, "\u201D")
    .replace(/(^|[\s(\[{\u2014\u2013-])'/g, "$1\u2018")
    .replace(/'/g, "\u2019");
}

/**
 * Returns the bare host name of a URL for display ("https://www.vizwiz.com/x" → "vizwiz.com").
 * Called by the author pages to label a personal website link.
 *
 * @param {string} url
 * @returns {string}
 */
function hostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/**
 * Joins a site-relative path to the site's public address
 * ("/articles/" + "https://thetableaurepo.com" → "https://thetableaurepo.com/articles/").
 * Called by layouts/base.njk (canonical and Open Graph URLs), sitemap.njk
 * and robots.njk.
 *
 * @param {string} path
 * @param {string} base
 * @returns {string}
 */
function absoluteUrl(path, base) {
  return new URL(path, base).href;
}

/**
 * True when `currentUrl` is `itemUrl` or one of its sub-pages
 * ("/articles/maps/" is within "/articles/"; only "/" is within "/").
 * Called by the menu to mark the section the visitor is in.
 *
 * @param {string} currentUrl
 * @param {string} itemUrl
 * @returns {boolean}
 */
function isWithin(currentUrl, itemUrl) {
  return itemUrl === "/" ? currentUrl === "/" : String(currentUrl).startsWith(itemUrl);
}

/**
 * Writes a count with its noun in the right form ({{ 1 | plural("article") }}
 * → "1 article", {{ 3 | plural("article") }} → "3 articles"). Pass the
 * plural when it isn't the word plus "s": {{ n | plural("viz", "vizzes") }}.
 * Called by page headers, cards, buttons and meta descriptions.
 *
 * @param {number} count
 * @param {string} word         Singular form.
 * @param {string} [pluralWord] Plural form (default: word + "s").
 * @returns {string}
 */
function plural(count, word, pluralWord = `${word}s`) {
  return `${count} ${count === 1 ? word : pluralWord}`;
}

/** Every filter, by the name templates use. Registered in eleventy.config.js. */
const FILTERS = { readableDate, compactNumber, smartQuotes, hostname, absoluteUrl, isWithin, plural };

module.exports = { FILTERS, ...FILTERS };
