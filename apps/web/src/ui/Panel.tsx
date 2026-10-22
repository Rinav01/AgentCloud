import type { ReactNode } from "react";

/** A titled region of a page. `wide` panels span the full grid width. */
export function Panel({
  title,
  hint,
  aside,
  children,
  wide,
  className = "",
}: {
  title: string;
  hint?: string;
  aside?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  return (
    <section className={`panel ${wide ? "panel--wide" : ""} ${className}`}>
      <header className="panel__head">
        <div>
          <h2>{title}</h2>
          {hint && <p className="panel__hint">{hint}</p>}
        </div>
        {aside && <div className="panel__aside">{aside}</div>}
      </header>
      {children}
    </section>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <div className="note note--error" role="alert">
      {children}
    </div>
  );
}

export function Note({ children }: { children: ReactNode }) {
  return <div className="note">{children}</div>;
}
