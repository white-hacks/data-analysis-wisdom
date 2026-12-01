/**
 * lib/cli.js
 * ----------------------------------------------------------------------------
 * Reads command-line options for the maintenance scripts in /scripts, so
 * they all accept, reject and report options the same way: an unknown
 * option, a missing value or a bad number stops the script with a one-line
 * message and exit code 2, before it touches anything.
 */

/** An option the user typed wrongly; its message is shown as is. */
class UsageError extends Error {}

/**
 * Parses command-line arguments against a description of the options a
 * script accepts. Call it from a script's main() through readOptions(); the
 * tests call it directly.
 *
 * `spec` maps each option to its kind:
 *   "flag"    --json              → true when present, false otherwise
 *   "list"    --only a,b          → ["a", "b"]  (one comma-separated value)
 *   "paths"   --text-dir x        → ["x", …]    (may be given several times)
 *   "count"   --limit 12          → 12          (a whole number of at least 1)
 * Options not given are left undefined (flags: false; paths: []).
 *
 * @param {string[]} argv  The arguments after the script name.
 * @param {Record<string, "flag"|"list"|"paths"|"count">} spec
 * @returns {Record<string, any>} Values keyed by option name without "--".
 * @throws {UsageError}
 */
function parseOptions(argv, spec) {
  const options = {};
  for (const [name, kind] of Object.entries(spec)) {
    const key = name.replace(/^--/, "");
    if (kind === "flag") options[key] = false;
    if (kind === "paths") options[key] = [];
  }
  for (let i = 0; i < argv.length; i++) {
    const name = argv[i];
    const kind = spec[name];
    if (!kind) throw new UsageError(`unknown option ${name} (accepted: ${Object.keys(spec).join(", ") || "none"})`);
    const key = name.replace(/^--/, "");
    if (kind === "flag") {
      options[key] = true;
      continue;
    }
    const value = argv[++i];
    if (value === undefined || value.startsWith("--")) throw new UsageError(`${name} needs a value`);
    if (kind === "list") options[key] = value.split(",").map((item) => item.trim()).filter(Boolean);
    else if (kind === "paths") options[key].push(value);
    else if (kind === "count") {
      const number = Number(value);
      if (!Number.isInteger(number) || number < 1) throw new UsageError(`${name} needs a whole number of at least 1 (got "${value}")`);
      options[key] = number;
    }
  }
  return options;
}

/**
 * Reads this process's options with parseOptions(), or prints the problem as
 * "<script>: <message>" and exits with code 2. Call it at the start of a
 * script's main(). Pass `check` to reject values the spec can't judge on its
 * own (e.g. an unknown person slug): it returns an error message, or nothing.
 *
 * @param {string} scriptName  Shown before error messages, e.g. "fetch-vizzes".
 * @param {Record<string, "flag"|"list"|"paths"|"count">} spec
 * @param {(options: Record<string, any>) => string|void} [check]
 * @returns {Record<string, any>}
 */
function readOptions(scriptName, spec, check) {
  try {
    const options = parseOptions(process.argv.slice(2), spec);
    const problem = check ? check(options) : undefined;
    if (problem) throw new UsageError(problem);
    return options;
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`${scriptName}: ${error.message}`);
    process.exit(2);
  }
}

module.exports = { UsageError, parseOptions, readOptions };
