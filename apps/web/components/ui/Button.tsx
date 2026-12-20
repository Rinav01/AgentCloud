import React from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type ButtonVariant =
  | "primary"
  | "contrast"
  | "secondary"
  | "ghost"
  | "danger"
  | "success"
  /** Marketing: retro pixel CTA (dashed border, grain, snap hover, lift). */
  | "pixel"
  /** Marketing: dashed outline that snaps to a solid light fill on hover. */
  | "pixel-outline";

export type ButtonSize = "sm" | "md" | "lg" | "xl";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-brand text-white border border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] hover:bg-brand-strong",
  contrast:
    "bg-zinc-100 text-zinc-950 border border-white/20 hover:bg-white",
  secondary:
    "bg-elevated text-zinc-200 border border-line hover:border-line-hover hover:text-white",
  ghost:
    "bg-transparent text-zinc-300 border border-transparent hover:bg-zinc-800/70 hover:text-white",
  danger:
    "bg-rose-500/15 text-rose-300 border border-rose-500/35 hover:bg-rose-500/25 hover:text-rose-200",
  success:
    "bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 hover:bg-emerald-500/25 hover:text-emerald-200",
  // Colour changes snap (no fade) like a pixel display; only the lift/press animates.
  pixel:
    "btn-grain rounded-[2px] border border-dashed border-indigo-300/55 bg-brand font-pixel text-white transition-[transform] duration-150 hover:-translate-y-0.5 hover:border-indigo-200/80 hover:bg-brand-stronger active:translate-y-px active:scale-100 active:bg-brand-stronger motion-reduce:hover:translate-y-0",
  "pixel-outline":
    "rounded-[2px] border border-dashed border-white/20 bg-[#0a0a0e] text-white/75 transition-[transform] duration-150 hover:border-indigo-200 hover:bg-indigo-200 hover:text-[#0b0b1a] active:translate-y-px active:scale-100",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-xs gap-1.5",
  md: "h-9 px-4 text-xs gap-2",
  lg: "h-10 px-5 text-sm gap-2",
  xl: "h-11 px-6 text-sm gap-2",
};

const BASE_CLASSES =
  "inline-flex items-center justify-center rounded-lg font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/60 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas";

export function buttonClasses({
  variant = "primary",
  size = "md",
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}) {
  return cn(BASE_CLASSES, VARIANT_CLASSES[variant], SIZE_CLASSES[size], className);
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  function Button(
    {
      variant = "primary",
      size = "md",
      loading = false,
      disabled = false,
      leftIcon,
      rightIcon,
      className,
      type = "button",
      children,
      ...props
    },
    ref
  ) {
    const isDisabled = disabled || loading;

    return (
      <button
        ref={ref}
        type={type}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        className={buttonClasses({
          variant,
          size,
          className: cn(
            "cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 disabled:active:scale-100",
            className
          ),
        })}
        {...props}
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
        ) : (
          leftIcon
        )}
        {children}
        {!loading && rightIcon}
      </button>
    );
  }
);

export interface ButtonLinkProps
  extends Omit<React.ComponentProps<typeof Link>, "className"> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

/** A Next.js Link styled as a Button — use for navigation CTAs. */
export function ButtonLink({
  variant = "primary",
  size = "md",
  className,
  leftIcon,
  rightIcon,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <Link className={buttonClasses({ variant, size, className })} {...props}>
      {leftIcon}
      {children}
      {rightIcon}
    </Link>
  );
}

export default Button;
