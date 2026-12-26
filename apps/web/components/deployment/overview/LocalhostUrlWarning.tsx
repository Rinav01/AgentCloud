/** A saved secret points at localhost, which the app can't reach from its container. */
export default function LocalhostUrlWarning({
  warnings,
}: {
  warnings: ReadonlyArray<{ id: string; message: string }>;
}) {
  if (warnings.length === 0) return null;
  return (
    <div
      data-testid="localhost-url-warning"
      role="status"
      className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200 space-y-1"
    >
      <div className="font-semibold text-amber-300">A saved address points to localhost</div>
      {warnings.map((w) => (
        <p key={w.id} className="text-xs leading-relaxed text-amber-100/90">
          {w.message}
        </p>
      ))}
    </div>
  );
}
