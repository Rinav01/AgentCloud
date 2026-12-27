/**
 * The current year for the footer. Cache Components forbids reading the clock
 * during prerendering (on the server *and* in Client Components), so the value is
 * computed inside a `use cache` scope and baked into the static shell at build time.
 */
export async function CopyrightYear() {
  "use cache";
  return <>{new Date().getFullYear()}</>;
}
