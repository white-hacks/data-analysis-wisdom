/**
 * tests/e2e/browser.test.js
 * ----------------------------------------------------------------------------
 * End-to-end tests in a real browser (Chromium, driven by Playwright) against
 * the BUILT site in _site/.
 *
 * Run with:   npm run build && npm run test:e2e
 * Chromium must be installed once: npx playwright install chromium (CI runs
 * npx playwright install --with-deps chromium).
 *
 * The tests are hermetic: a tiny local web server serves _site/, and every
 * request to another host (Google Fonts, Tableau Public thumbnails) is
 * blocked, so results never depend on the network.
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { SITE_DIR, listHtmlFiles, urlPathFor, fileForUrlPath } = require("../../lib/site-files");

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".xml": "application/xml", ".txt": "text/plain" };

/** Widths covering small phones up to wide desktops. */
const WIDTHS = [320, 390, 768, 1024, 1440];

/**
 * Starts a static file server for _site/ on a free port, finding files the
 * way GitHub Pages does (lib/site-files.js) and answering unknown paths
 * with 404.html. Called once, before the tests.
 * @returns {Promise<{server: http.Server, base: string}>}
 */
function startServer() {
  const server = http.createServer((req, res) => {
    let file = null;
    try {
      file = fileForUrlPath(SITE_DIR, decodeURIComponent(new URL(req.url, "http://x").pathname));
    } catch {
      // A malformed %-escape finds nothing.
    }
    if (!file) {
      res.writeHead(404, { "Content-Type": TYPES[".html"] });
      res.end(fs.readFileSync(path.join(SITE_DIR, "404.html")));
      return;
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(fs.readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

/**
 * Lists every page of the built site as a URL path ("/articles/", …),
 * leaving out 404.html. Called by tests that visit every page.
 * @returns {string[]}
 */
function allPagePaths() {
  return listHtmlFiles(SITE_DIR)
    .map((file) => urlPathFor(SITE_DIR, file))
    .filter((urlPath) => urlPath.endsWith("/"));
}

/**
 * Opens a browser context that blocks external requests and records
 * JavaScript errors and console errors for the given page. Called at the
 * start of each test; close the context at its end.
 * @returns {Promise<{context: import("playwright").BrowserContext, page: import("playwright").Page, errors: string[]}>}
 */
async function openPage(browser, options = {}) {
  const context = await browser.newContext(options);
  await context.route("**/*", (route) => {
    const host = new URL(route.request().url()).hostname;
    return host === "127.0.0.1" ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(`JS error: ${error.message}`));
  page.on("console", (message) => {
    // Blocked external resources log "Failed to load resource"; those are expected here.
    if (message.type() === "error" && !/Failed to load resource/.test(message.text())) errors.push(`console: ${message.text()}`);
  });
  return { context, page, errors };
}

/** Reads whether the menu panel is currently shown to the user. Called by the menu tests. */
function panelIsVisible(page) {
  return page.locator("#menu-panel").isVisible();
}

let server;
let base;
let browser;

test.before(async () => {
  assert.ok(fs.existsSync(path.join(SITE_DIR, "index.html")), "Build the site first: npm run build");
  ({ server, base } = await startServer());
  browser = await chromium.launch();
});

test.after(async () => {
  await browser?.close();
  server?.close();
});

/**
 * CSS added to every page in a second pass to imitate a wider fallback font
 * (fonts differ between computers), so layouts that only just fit fail here
 * rather than on a visitor's phone.
 */
const WIDE_TEXT = "* { letter-spacing: 0.1em !important; word-spacing: 0.1em !important; }";

test("every page loads without errors and never scrolls sideways", async () => {
  const pages = allPagePaths();
  assert.ok(pages.length > 40, `expected the full site, found ${pages.length} pages`);
  for (const width of WIDTHS) {
    const { context, page, errors } = await openPage(browser, { viewport: { width, height: 900 } });
    for (const urlPath of pages) {
      const response = await page.goto(base + urlPath, { waitUntil: "load" });
      assert.equal(response.status(), 200, `${urlPath} returned ${response.status()}`);
      for (const pass of ["normal text", "wide text"]) {
        if (pass === "wide text") await page.addStyleTag({ content: WIDE_TEXT });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        assert.ok(overflow <= 0, `${urlPath} overflows by ${overflow}px at ${width}px wide (${pass})`);
      }
    }
    assert.deepEqual(errors, [], `errors at ${width}px`);
    await context.close();
  }
});

test("header: the design system's logo, on the dark ground, links to the home page", async () => {
  for (const [viewport, height] of [[{ width: 1280, height: 800 }, 44], [{ width: 390, height: 844 }, 40]]) {
    const { context, page } = await openPage(browser, { viewport });
    await page.goto(base + "/articles/visualization/");
    const header = page.locator(".site-header");
    assert.equal(await header.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(31, 44, 40)"); // tableaurepo-ink
    const home = page.getByRole("link", { name: "The Tableau Repository, home" });
    assert.equal(await home.count(), 1);
    const logo = home.locator("img");
    assert.match(await logo.getAttribute("src"), /\/assets\/img\/logo\/tableau-repository-logo-horizontal-dark-bg\.svg$/);
    const box = await logo.boundingBox();
    assert.equal(Math.round(box.height), height, `logo height at ${viewport.width}px`);
    // Top left, with at least 16px of clear space (design system rule).
    const headerBox = await header.boundingBox();
    assert.ok(box.x >= 16 && box.y - headerBox.y >= 16 && headerBox.y + headerBox.height - (box.y + box.height) >= 16, JSON.stringify({ box, headerBox }));
    assert.ok(await logo.evaluate((img) => img.complete && img.naturalWidth > 0), "logo did not load");
    await home.click();
    await page.waitForURL(base + "/");
    await context.close();
  }
});

/**
 * Lists text whose colour contrast against its background is below WCAG AA
 * (4.5:1, or 3:1 for large text). Runs in the page.
 */
function lowContrastText() {
  /** "rgb(31, 44, 40)" → [31, 44, 40]. */
  const parse = (c) => (c.match(/[\d.]+/g) || []).map(Number);
  /** WCAG relative luminance of an [r, g, b] colour. */
  const lum = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  /** The first opaque background behind an element. */
  const backgroundOf = (el) => {
    for (let node = el; node; node = node.parentElement) {
      const bg = parse(getComputedStyle(node).backgroundColor);
      if (bg.length >= 3 && (bg.length < 4 || bg[3] > 0.5)) return bg;
    }
    return [255, 255, 255];
  };
  const problems = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement;
    if (!node.textContent.trim() || el.closest(".visually-hidden, [aria-hidden='true'], script, style, noscript")) continue;
    const style = getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none" || !el.getClientRects().length) continue;
    const fg = parse(style.color);
    const [a, b] = [lum(fg), lum(backgroundOf(el))].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const size = parseFloat(style.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) problems.push(`${ratio.toFixed(2)}: "${node.textContent.trim().slice(0, 40)}"`);
  }
  return problems;
}

test("every text colour passes WCAG AA contrast on its background", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 900 } });
  for (const urlPath of allPagePaths()) {
    await page.goto(base + urlPath);
    assert.deepEqual(await page.evaluate(lowContrastText), [], urlPath);
  }
  // The open menu panel (white) on the dark header.
  await page.hover(".menu__trigger");
  await page.locator("#menu-panel").waitFor({ state: "visible" });
  assert.deepEqual(await page.evaluate(lowContrastText), [], "open menu");
  await context.close();
});

test("desktop: the menu is hidden until hovered, and fly-outs show sub-pages", async () => {
  const { context, page, errors } = await openPage(browser, { viewport: { width: 1440, height: 900 } });
  await page.goto(base + "/articles/tableau-basics/data-relationships/");

  assert.equal(await panelIsVisible(page), false, "menu should start hidden");
  await page.hover(".menu__trigger");
  await page.locator("#menu-panel").waitFor({ state: "visible" });

  const articles = page.locator(".menu__list--level-1 > .menu__item", { hasText: "Articles" }).first();
  await articles.locator(":scope > .menu__link").hover();
  const categories = articles.locator(":scope > .menu__list");
  await categories.waitFor({ state: "visible" });
  assert.equal(await categories.locator(":scope > .menu__item").count(), 6);

  const basics = categories.locator(":scope > .menu__item", { hasText: "Tableau basics" }).first();
  await basics.locator(":scope > .menu__link").hover();
  const topics = basics.locator(":scope > .menu__list");
  await topics.waitFor({ state: "visible" });
  assert.ok(await topics.getByRole("link", { name: "Data cleaning" }).isVisible());

  // The fly-outs stay inside the window.
  for (const box of [await categories.boundingBox(), await topics.boundingBox()]) {
    assert.ok(box.x >= 0 && box.x + box.width <= 1440, `fly-out off screen: ${JSON.stringify(box)}`);
  }

  // Clicking a sub-page link navigates there.
  await topics.getByRole("link", { name: "Data cleaning" }).click();
  await page.waitForURL("**/articles/tableau-basics/data-cleaning/");

  // Moving the mouse away hides the menu again.
  await page.mouse.move(700, 800);
  await page.locator("#menu-panel").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("desktop: the Visualizations and Short quotes entries list their sub-pages", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 900 } });
  await page.goto(base + "/");
  await page.hover(".menu__trigger");
  for (const [entry, expected] of [["Visualizations", "Andy Kriebel"], ["Short quotes", "Data career tips"]]) {
    const item = page.locator(".menu__list--level-1 > .menu__item", { hasText: entry }).first();
    await item.locator(":scope > .menu__link").hover();
    await item.locator(":scope > .menu__list").waitFor({ state: "visible" });
    assert.ok(await item.locator(":scope > .menu__list").getByRole("link", { name: expected }).isVisible());
  }
  await context.close();
});

/**
 * Moves the mouse in a straight line from the centre of one element to the
 * centre of another in `steps` steps of about 16ms, like a real pointer.
 * Called by the menu-aim tests.
 */
async function glide(page, fromLocator, toLocator, steps) {
  const a = await fromLocator.boundingBox();
  const b = await toLocator.boundingBox();
  const start = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const end = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(start.x + ((end.x - start.x) * i) / steps, start.y + ((end.y - start.y) * i) / steps);
    await page.waitForTimeout(16);
  }
}

test("desktop: moving diagonally to a fly-out never lets a neighbour take over (menu aim)", async () => {
  const { context, page, errors } = await openPage(browser, { viewport: { width: 1280, height: 800 } });
  await page.goto(base + "/");
  /** The top-level menu entry named `name`. */
  const level1 = (name) => page.locator(".menu__list--level-1 > .menu__item", { hasText: name }).first();
  const cases = [
    ["Visualizations", "Jonathan Drummey", 8],
    ["Visualizations", "Jonathan Drummey", 30],
    ["Articles", "Miscellaneous", 8],
    ["Articles", "Miscellaneous", 30],
    ["Short quotes", "Tableau basics", 12],
  ];
  for (const [entry, target, steps] of cases) {
    await page.mouse.move(5, 5);
    await page.locator("#menu-panel").waitFor({ state: "hidden" });
    await page.hover(".menu__trigger");
    const item = level1(entry);
    await item.locator(":scope > .menu__link").hover();
    const link = item.locator(":scope > .menu__list").getByRole("link", { name: target });
    await link.waitFor({ state: "visible" });
    await glide(page, item.locator(":scope > .menu__link"), link, steps);
    await page.waitForTimeout(450);
    assert.ok(await link.isVisible(), `${entry} → ${target} in ${steps} steps: the fly-out closed on the way`);
  }

  // Three levels: Articles → Data manipulation → its last topic.
  await page.mouse.move(5, 5);
  await page.locator("#menu-panel").waitFor({ state: "hidden" });
  await page.hover(".menu__trigger");
  const articles = level1("Articles");
  await articles.locator(":scope > .menu__link").hover();
  const manipulation = articles.locator(":scope > .menu__list > .menu__item", { hasText: "Data manipulation" }).first();
  await glide(page, articles.locator(":scope > .menu__link"), manipulation.locator(":scope > .menu__link"), 15);
  const lastTopic = manipulation.locator(":scope > .menu__list").getByRole("link", { name: "Sets vs. parameters" });
  await lastTopic.waitFor({ state: "visible" });
  await glide(page, manipulation.locator(":scope > .menu__link"), lastTopic, 15);
  await page.waitForTimeout(450);
  assert.ok(await lastTopic.isVisible(), "third-level fly-out closed on the way");
  await lastTopic.click();
  await page.waitForURL("**/articles/data-manipulation/sets-vs-parameters/");
  assert.deepEqual(errors, []);
  await context.close();
});

test("desktop: without JavaScript the menu still opens on hover (CSS fallback)", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 800 }, javaScriptEnabled: false });
  // Playwright's hover() waits for animation frames, which never come with
  // JavaScript off, so move the mouse to the element's centre directly.
  const pointAt = async (locator) => {
    const box = await locator.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  };
  await page.goto(base + "/");
  await pointAt(page.locator(".menu__trigger"));
  await page.locator("#menu-panel").waitFor({ state: "visible" });
  const articles = page.locator(".menu__list--level-1 > .menu__item", { hasText: "Articles" }).first();
  await pointAt(articles.locator(":scope > .menu__link"));
  await articles.locator(":scope > .menu__list").waitFor({ state: "visible" });
  await page.mouse.move(5, 700);
  await page.locator("#menu-panel").waitFor({ state: "hidden" });
  await context.close();
});

test("desktop: stopping on a neighbouring entry switches to it promptly", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 800 } });
  await page.goto(base + "/");
  await page.hover(".menu__trigger");
  const viz = page.locator(".menu__list--level-1 > .menu__item", { hasText: "Visualizations" }).first();
  const quotes = page.locator(".menu__list--level-1 > .menu__item", { hasText: "Short quotes" }).first();
  await viz.locator(":scope > .menu__link").hover();
  await viz.locator(":scope > .menu__list").waitFor({ state: "visible" });
  // Straight down onto "Short quotes", then rest there.
  await glide(page, viz.locator(":scope > .menu__link"), quotes.locator(":scope > .menu__link"), 6);
  await quotes.locator(":scope > .menu__list").waitFor({ state: "visible", timeout: 1000 });
  await viz.locator(":scope > .menu__list").waitFor({ state: "hidden", timeout: 1000 });
  await context.close();
});

test("desktop: every fly-out fits inside a short laptop window", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1024, height: 600 } });
  await page.goto(base + "/");
  await page.hover(".menu__trigger");
  const parents = page.locator(".menu__list--level-1 > .menu__item--parent");
  for (let i = 0; i < (await parents.count()); i++) {
    const item = parents.nth(i);
    await item.locator(":scope > .menu__link").hover();
    const list = item.locator(":scope > .menu__list");
    await list.waitFor({ state: "visible" });
    const box = await list.boundingBox();
    assert.ok(box.x >= 0 && box.y + box.height <= 600, `fly-out ${i + 1} leaves the window: ${JSON.stringify(box)}`);
    const subParents = list.locator(":scope > .menu__item--parent");
    for (let j = 0; j < (await subParents.count()); j++) {
      const sub = subParents.nth(j);
      await sub.locator(":scope > .menu__link").hover();
      const subList = sub.locator(":scope > .menu__list");
      await subList.waitFor({ state: "visible" });
      const subBox = await subList.boundingBox();
      assert.ok(subBox.x >= 0 && subBox.y + subBox.height <= 600, `fly-out ${i + 1}.${j + 1} leaves the window: ${JSON.stringify(subBox)}`);
    }
  }
  await context.close();
});

test("keyboard: Enter opens the menu, Tab reaches its links, Escape closes it", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 900 } });
  await page.goto(base + "/quotes/");
  await page.focus(".menu__trigger");
  await page.keyboard.press("Enter");
  assert.equal(await page.getAttribute(".menu__trigger", "aria-expanded"), "true");
  assert.ok(await panelIsVisible(page));
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), "Home");
  await page.keyboard.press("Escape");
  await page.locator("#menu-panel").waitFor({ state: "hidden" });
  assert.equal(await page.getAttribute(".menu__trigger", "aria-expanded"), "false");
  // Focus returns to the Menu button so keyboard users keep their place.
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains("menu__trigger")));
  // Enter on the Menu button opens it again.
  await page.keyboard.press("Enter");
  assert.ok(await panelIsVisible(page));
  assert.equal(await page.getAttribute(".menu__trigger", "aria-expanded"), "true");
  await context.close();
});

test("keyboard: Tab moves between the main entries; a chevron button opens each fly-out", async () => {
  const { context, page, errors } = await openPage(browser, { viewport: { width: 1280, height: 900 } });
  await page.goto(base + "/");
  /** Describes the focused element: its text, or its aria-label for chevron buttons. */
  const focused = () => page.evaluate(() => document.activeElement.getAttribute("aria-label") || document.activeElement.textContent.trim());

  // Focusing the button alone does not open the menu; Enter does.
  await page.focus(".menu__trigger");
  assert.equal(await panelIsVisible(page), false);
  await page.keyboard.press("Enter");
  const order = [];
  for (let i = 0; i < 7; i++) {
    await page.keyboard.press("Tab");
    order.push(await focused());
  }
  assert.deepEqual(order, ["Home", "Articles", "Show the Articles pages", "Visualizations", "Show the Visualizations pages", "Short quotes", "Show the Short quotes pages"]);

  // Open Articles with its chevron button: the next Tab enters the fly-out
  // at once (no animation delay to wait for).
  for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+Tab");
  assert.equal(await focused(), "Show the Articles pages");
  await page.keyboard.press("Enter");
  assert.equal(await page.getAttribute('[aria-label="Show the Articles pages"]', "aria-expanded"), "true");
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "Tableau basics");
  assert.ok(await page.locator(":focus").isVisible());

  // Escape, then an immediate Tab: focus leaves the menu instead of landing
  // on a hidden fly-out link.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.closest("[data-menu]")), null);
  await page.locator("#menu-panel").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
  await context.close();
});

test("keyboard: tabbing past the last entry closes the menu", async () => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 640, height: 600 }]) {
    const { context, page } = await openPage(browser, { viewport });
    await page.goto(base + "/visualizations/");
    await page.focus(".menu__trigger");
    await page.keyboard.press("Enter");
    await page.locator("#menu-panel").waitFor({ state: "visible" });
    // Tab until focus leaves the menu.
    for (let i = 0; i < 80 && (await page.evaluate(() => !!document.activeElement.closest("[data-menu]"))); i++) await page.keyboard.press("Tab");
    await page.locator("#menu-panel").waitFor({ state: "hidden" });
    assert.equal(await page.getAttribute(".menu__trigger", "aria-expanded"), "false");
    assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
    await context.close();
  }
});

test("desktop: clicking the Menu button again closes the menu, even under the pointer", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 900 } });
  await page.goto(base + "/articles/");
  await page.click(".menu__trigger");
  assert.ok(await panelIsVisible(page));
  assert.equal(await page.getAttribute(".menu__trigger", "aria-expanded"), "true");
  await page.click(".menu__trigger");
  await page.locator("#menu-panel").waitFor({ state: "hidden" });
  assert.equal(await page.getAttribute(".menu__trigger", "aria-expanded"), "false");
  // Leaving and coming back opens it on hover again.
  await page.mouse.move(600, 600);
  await page.hover(".menu__trigger");
  await page.locator("#menu-panel").waitFor({ state: "visible" });
  await context.close();
});

test("desktop: a long fly-out fits even in a very short window", async () => {
  for (const viewport of [{ width: 1093, height: 520 }, { width: 1280, height: 480 }]) {
    const { context, page } = await openPage(browser, { viewport });
    await page.goto(base + "/");
    await page.hover(".menu__trigger");
    const viz = page.locator(".menu__list--level-1 > .menu__item", { hasText: "Visualizations" }).first();
    await viz.locator(":scope > .menu__link").hover();
    const list = viz.locator(":scope > .menu__list");
    await list.waitFor({ state: "visible" });
    const box = await list.boundingBox();
    assert.ok(box.y + box.height <= viewport.height, `authors fly-out ends at ${box.y + box.height}px in a ${viewport.height}px window`);
    // Its last entry can be scrolled into view and clicked.
    const last = list.locator(".menu__link").last();
    await last.scrollIntoViewIfNeeded();
    const lastBox = await last.boundingBox();
    assert.ok(lastBox.y + lastBox.height <= viewport.height, "last author out of reach");
    await context.close();
  }
});

test("phones: the Menu button keeps its name, and the header stays put when the sheet opens", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto(base + "/articles/visualization/best-practices/");
  assert.equal(await page.getByRole("button", { name: "Menu" }).count(), 1);
  await page.evaluate(() => window.scrollTo(0, 1500));
  // Tap by coordinates: locator.tap() would scroll the page first.
  const button = await page.locator(".menu__trigger").boundingBox();
  /** Taps the centre of the Menu button. */
  const tapButton = () => page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2);
  await tapButton();
  await page.locator("#menu-panel").waitFor({ state: "visible" });
  const header = await page.locator(".site-header").boundingBox();
  assert.equal(Math.round(header.y), 0, "the header scrolled away");
  const trigger = await page.locator(".menu__trigger").boundingBox();
  assert.ok(trigger.y >= 0 && trigger.y + trigger.height <= header.height, "the close button is off screen");
  // Closing returns to the same place on the page.
  await tapButton();
  await page.locator("#menu-panel").waitFor({ state: "hidden" });
  assert.equal(await page.evaluate(() => window.scrollY), 1500);
  await context.close();
});

test("resizing while the sheet is open keeps the page from scrolling behind it", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 700, height: 800 } });
  await page.goto(base + "/");
  await page.click(".menu__trigger");
  assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "hidden");
  // The resize event arrives a moment after the window changes size.
  const lockBecomes = (value) => page.waitForFunction((v) => document.documentElement.style.overflow === v, value, { timeout: 2000 });
  await page.setViewportSize({ width: 1200, height: 800 });
  await lockBecomes("");
  await page.setViewportSize({ width: 700, height: 800 });
  assert.ok(await panelIsVisible(page));
  await lockBecomes("hidden");
  await context.close();
});

test("vizzes without a Tableau Public preview get a titled tile instead of a blank image", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 900 } });
  await page.goto(base + "/visualizations/jonathan-drummey/");
  const tiles = page.locator(".viz-card__no-preview");
  assert.ok((await tiles.count()) > 0);
  for (const img of await page.locator(".viz-card img").all()) assert.match(await img.getAttribute("src"), /\/4_3\.png$/);
  // The author's card on /visualizations/ only previews real thumbnails.
  await page.goto(base + "/visualizations/");
  const strip = page.locator(".person-card", { hasText: "Jonathan Drummey" }).locator(".person-card__strip img");
  assert.equal(await strip.count(), 3);
  await context.close();
});

test("printing drops the header and dark footer ground, and prints black text", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1024, height: 900 } });
  await page.goto(base + "/articles/data-manipulation/table-calculations/"); // has a takeaway box
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".site-header").isVisible(), false);
  for (const selector of ["h1", ".callout__title", ".site-footer__note"]) {
    assert.equal(await page.locator(selector).first().evaluate((el) => getComputedStyle(el).color), "rgb(0, 0, 0)", selector);
  }
  assert.equal(await page.locator(".site-footer").evaluate((el) => getComputedStyle(el).backgroundColor), "rgba(0, 0, 0, 0)");
  await context.close();
});

test("desktop: the current section stays highlighted after hovering other entries", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 900 } });
  await page.goto(base + "/articles/data-manipulation/maps/");
  await page.hover(".menu__trigger");
  const articles = page.locator(".menu__list--level-1 > .menu__item", { hasText: "Articles" }).first().locator(":scope > .menu__link");
  for (const entry of ["Visualizations", "Home", "Articles", "Short quotes"]) {
    await page.locator(".menu__list--level-1 > .menu__item", { hasText: entry }).first().locator(":scope > .menu__link").hover();
  }
  assert.match(await articles.getAttribute("class"), /\bis-current\b/);
  assert.equal(await page.locator('#menu-panel a[aria-current="page"]').count(), 1);
  await context.close();
});

test("touch screen: tapping opens a full-screen menu with expandable sections", async () => {
  const { context, page, errors } = await openPage(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto(base + "/");
  assert.equal(await panelIsVisible(page), false);

  await page.tap(".menu__trigger");
  const panel = page.locator("#menu-panel");
  await panel.waitFor({ state: "visible" });
  const box = await panel.boundingBox();
  assert.ok(box.height > 700, `menu sheet should fill the screen, height ${box.height}`);
  assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "hidden");

  // Expand Articles, then Data manipulation, then follow a topic link.
  const articles = page.locator(".menu__list--level-1 > .menu__item", { hasText: "Articles" }).first();
  assert.equal(await articles.locator(":scope > .menu__list").isVisible(), false);
  await articles.locator(":scope > .menu__expand").tap();
  assert.equal(await articles.locator(":scope > .menu__expand").getAttribute("aria-expanded"), "true");
  const manipulation = articles.locator(":scope > .menu__list > .menu__item", { hasText: "Data manipulation" }).first();
  await manipulation.locator(":scope > .menu__expand").tap();
  await manipulation.getByRole("link", { name: "LOD expressions" }).tap();
  await page.waitForURL("**/articles/data-manipulation/lod-expressions/");

  // After navigating, the menu is closed and the page scrolls normally.
  assert.equal(await panelIsVisible(page), false);
  assert.equal(await page.evaluate(() => document.documentElement.style.overflow), "");
  assert.deepEqual(errors, []);
  await context.close();
});

test("touch screen: the menu opens on the current section", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto(base + "/visualizations/shreya-arya/");
  await page.tap(".menu__trigger");
  const current = page.locator('#menu-panel a[aria-current="page"]');
  assert.equal(await current.count(), 1);
  assert.ok(await current.isVisible(), "the current page's link should be visible in the opened menu");
  await context.close();
});

test("unknown addresses get the 404 page", async () => {
  const { context, page } = await openPage(browser);
  const response = await page.goto(base + "/no-such-page/");
  assert.equal(response.status(), 404);
  assert.match(await page.textContent("h1"), /Page not found/);
  await context.close();
});

test("an article published in two places shows its alternate version", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await page.goto(base + "/articles/visualization/psychology/");
  const card = page.locator(".article-card", { hasText: "psychological schemas" }).first();
  const alternate = card.locator(".article-card__alternate a");
  assert.equal(await alternate.count(), 1);
  assert.match(await alternate.getAttribute("href"), /^https:\/\/playfairdata\.com\//);
  assert.match(await alternate.textContent(), /Playfair Data, 18 Oct 2016/);
  // The ↗ icon stays inline (not styled as a block label).
  assert.equal(await alternate.locator(".external").evaluate((el) => getComputedStyle(el).display), "inline");
  await context.close();
});

test("the ↗ icon never wraps onto a line of its own", async () => {
  for (const width of [390, 1366]) {
    const { context, page } = await openPage(browser, { viewport: { width, height: 900 } });
    for (const urlPath of ["/articles/data-manipulation/lod-expressions/", "/visualizations/ryan-sleeper/", "/quotes/data-manipulation/"]) {
      await page.goto(base + urlPath);
      await page.addStyleTag({ content: WIDE_TEXT });
      const orphans = await page.$$eval(".external", (icons) =>
        icons
          .filter((icon) => {
            // Compare the icon with the last character of the text before it.
            const walker = document.createTreeWalker(icon.parentElement, NodeFilter.SHOW_TEXT);
            let last = null;
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              if (icon.contains(node)) break;
              if (node.textContent.trim() && !node.parentElement.closest(".visually-hidden")) last = node;
            }
            if (!last) return false;
            const range = document.createRange();
            const end = last.textContent.trimEnd().length;
            range.setStart(last, end - 1);
            range.setEnd(last, end);
            return Math.abs(range.getBoundingClientRect().top - icon.getBoundingClientRect().top) > 6;
          })
          .map((icon) => icon.parentElement.textContent.trim().slice(0, 60)),
      );
      assert.deepEqual(orphans, [], `${urlPath} at ${width}px`);
    }
    await context.close();
  }
});

test("cards: the whole card is clickable, but its link is named by the title only", async () => {
  const { context, page } = await openPage(browser, { viewport: { width: 1280, height: 900 } });
  await page.goto(base + "/articles/");
  const link = page.getByRole("link", { name: "Data manipulation", exact: true });
  assert.equal(await link.count(), 1);
  // Click near the bottom-left corner of the card, far from the title.
  const card = page.locator(".link-card", { has: link });
  const box = await card.boundingBox();
  await page.mouse.click(box.x + 30, box.y + box.height - 12);
  await page.waitForURL("**/articles/data-manipulation/");
  // The home page tiles work the same way.
  await page.goto(base + "/");
  assert.equal(await page.getByRole("link", { name: "Short quotes", exact: true }).count(), 2); // tile + footer (the menu is closed)
  await context.close();
});

test("every article link opens the original in a new tab", async () => {
  const { context, page } = await openPage(browser);
  await page.goto(base + "/articles/visualization/best-practices/");
  const links = page.locator(".article-card__title a");
  assert.ok((await links.count()) > 5);
  for (const link of await links.all()) {
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.match(await link.getAttribute("rel"), /noopener/);
    assert.match(await link.getAttribute("href"), /^https:\/\//);
  }
  await context.close();
});
