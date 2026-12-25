// The command line every kit command shares: a table of options, the binding it names, and the exit
// code. Exit: what the command answers (0 pass, 1 a case failed, 2 nothing asserted), 2 for a usage
// error, 3 for a preflight failure, 4 for anything else.
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PreflightError } from "@argusvane/datum-conformance-suite/binding-check";
import { resolveBinding } from "./binding-package.mjs";

/** A mistake in how a command was called: its message and exit code 2. */
export class UsageError extends Error {}

// What an option takes. One without a reader is a flag.
export const text = (value) => value;
export const folder = (value) => resolve(value);
export const list = (value) =>
  value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
export const port = (value) => {
  if (!/^\d+$/.test(value)) throw new UsageError(`--port must be a number, not "${value}"`);
  return Number(value);
};

/** `argv` read by `options` (`{ "--port": ["port", port], "--list": ["list"] }`), into an object by the names given. */
export function parseArgs(argv, options) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (!Object.hasOwn(options, arg)) throw new UsageError(`unknown option ${arg}`);
    const [name, read] = options[arg];
    if (read && i + 1 >= argv.length) throw new UsageError(`${arg} needs a value`);
    args[name] = read ? read(argv[(i += 1)]) : true;
  }
  return args;
}

/**
 * Runs a command on `argv` and resolves to its exit code.
 *   usage           printed for --help, and under a usage error
 *   options         the options beside --binding and --help
 *   withoutBinding  optional: `(args) => code`, asked first; undefined goes on to the binding
 *   run             `(pkg, args) => code`
 */
export async function runCommand({ usage, options = {}, withoutBinding, run }, argv) {
  try {
    const args = parseArgs(argv, { "--binding": ["binding", text], ...options });
    if (args.help) {
      console.log(usage);
      return 0;
    }
    const answered = withoutBinding?.(args);
    if (answered !== undefined) return answered;
    if (!args.binding) throw new UsageError("--binding is required");
    let pkg;
    try {
      pkg = resolveBinding(args.binding);
    } catch (error) {
      console.error(error.message);
      return 2;
    }
    return await run(pkg, args);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${usage}`);
      return 2;
    }
    if (error instanceof PreflightError) {
      console.error(error.message);
      return 3;
    }
    throw error;
  }
}

/** Runs `main` when `moduleUrl` is the script node was started with, and sets the exit code; what it throws is `name`'s internal error (4). */
export function runAsScript(moduleUrl, name, main) {
  if (!process.argv[1] || moduleUrl !== pathToFileURL(process.argv[1]).href) return;
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`${name}: ${error?.stack ?? error}`);
      process.exitCode = 4;
    }
  );
}
