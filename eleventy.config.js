/**
 * eleventy.config.js
 * ----------------------------------------------------------------------------
 * Configuration for Eleventy (https://www.11ty.dev), the static site
 * generator that turns /src templates + /content data into the HTML in /_site.
 *
 *   npm start       → local preview with live reload (http://localhost:8080)
 *   npm run build   → production build into /_site
 *
 * Eleventy reads this file itself on every build; nothing else imports it.
 * The template filters live in lib/filters.js.
 */

const { loadContent } = require("./lib/load-content");
const { validateContent } = require("./lib/validate");
const { FILTERS } = require("./lib/filters");

/**
 * Configures a build: content validation before it starts, the folders to
 * watch and copy, and the template filters. Eleventy calls it at the start
 * of every `npm run build` and `npm start`.
 *
 * @param {object} eleventyConfig  Eleventy's configuration API.
 * @returns {object} Where the templates, includes, data and output live.
 */
module.exports = function (eleventyConfig) {
  // Stop the build with a readable list of problems if the content is broken.
  eleventyConfig.on("eleventy.before", () => {
    const { errors } = validateContent(loadContent());
    if (errors.length) {
      throw new Error(`Content has ${errors.length} error(s):\n- ${errors.join("\n- ")}\nRun "npm run validate" for details.`);
    }
  });

  // Rebuild when content files or the data logic change during `npm start`.
  eleventyConfig.addWatchTarget("./content/");
  eleventyConfig.addWatchTarget("./lib/");

  // Static files copied as-is.
  eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
  eleventyConfig.addPassthroughCopy({ "src/CNAME": "CNAME" });

  // Template helpers ({{ value | filterName }}), all from lib/filters.js.
  for (const [name, filter] of Object.entries(FILTERS)) eleventyConfig.addFilter(name, filter);

  return {
    dir: {
      input: "src",
      includes: "_includes",
      data: "_data",
      output: "_site",
    },
    templateFormats: ["njk"],
    htmlTemplateEngine: "njk",
  };
};
