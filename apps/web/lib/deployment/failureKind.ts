/**
 * Which fixes fit a failed deployment, so the failure card only offers actions
 * that can help (no "Fix database" for a missing Python package).
 *
 * Failure classes come from the backend's `FailureClass` (failure_classifier.py).
 */

interface FailureInput {
  failureClass?: string | null;
  error?: string | null;
}

/** Build and packaging failures: neither the database nor a secret can fix these. */
const BUILD_FAILURE_CLASSES = new Set([
  "BUILD_OOM",
  "NPM_ENGINE_MISMATCH",
  "NATIVE_BINARY_MISMATCH",
  "PACKAGE_MANAGER_INTERNAL_ERROR",
  "DEPENDENCY_CONFLICT",
  "LOCKFILE_ERROR",
  "BUILD_OUTPUT_DIR_MISSING",
  "DOCKERFILE_ERROR",
]);

const DATABASE_ERROR_RE =
  /p1001|pg_isready|cannot reach postgres|cannot reach database|econnrefused.*5432|database.*unreachable/;

/** A package the app imports isn't installed (Python or Node). */
const MISSING_MODULE_RE =
  /modulenotfounderror|no module named|cannot find module|err_module_not_found/;

export function isMissingModuleError(error?: string | null): boolean {
  return MISSING_MODULE_RE.test((error || "").toLowerCase());
}

/**
 * True when fixing the database connection could plausibly help.
 * An explicit database error always counts. Otherwise a detected database is
 * only a guess, and it is dropped when the failure has a known other cause.
 */
export function isDatabaseFailure({
  failureClass,
  error,
  hasDetectedDatabase,
}: FailureInput & { hasDetectedDatabase: boolean }): boolean {
  const errorLower = (error || "").toLowerCase();
  if (failureClass === "INFRA_DB_UNREACHABLE" || DATABASE_ERROR_RE.test(errorLower)) {
    return true;
  }
  if (failureClass === "MISSING_SECRET") return false;
  if (failureClass && BUILD_FAILURE_CLASSES.has(failureClass)) return false;
  if (isMissingModuleError(error)) return false;
  return hasDetectedDatabase;
}

/** False when the failure has a known cause that no secret can fix. */
export function canSecretsHelp({ failureClass, error }: FailureInput): boolean {
  if (failureClass && BUILD_FAILURE_CLASSES.has(failureClass)) return false;
  if (isMissingModuleError(error)) return false;
  return true;
}

/**
 * The missing package's import name from a missing-module error, e.g. "stripe".
 * Null when there is none, or when the error names a file path ("./config"),
 * which is a missing file rather than a missing package.
 */
export function missingModuleName(error?: string | null): string | null {
  const text = error || "";
  const match =
    /no module named ['"]([^'"]+)['"]/i.exec(text) ||
    /cannot find (?:module|package) ['"]([^'"]+)['"]/i.exec(text);
  if (!match) return null;
  const name = match[1];
  if (name.startsWith(".") || name.startsWith("/")) return null;
  // npm scoped packages keep their scope ("@scope/pkg/sub" -> "@scope/pkg").
  if (name.startsWith("@")) return name.split("/").slice(0, 2).join("/");
  // Python reports the import path ("google.cloud"); Node may add a subpath ("lodash/fp").
  return name.split(/[./]/)[0];
}
