/**
 * True when the server says the thing doesn't exist (404, 410) or isn't yours
 * (403). Anything else, like a network error or a 500, means "couldn't check",
 * which must not be reported as "not found".
 *
 * Reads the HTTP status that ApiError carries without `instanceof`, so it can
 * never throw inside an error handler.
 */
export function isMissingResource(err: unknown): boolean {
  const status = typeof err === "object" && err !== null ? (err as { status?: unknown }).status : undefined;
  return status === 404 || status === 410 || status === 403;
}
