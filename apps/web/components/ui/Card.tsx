import React from "react";
import { cn } from "@/lib/utils";

export type CardVariant = "default" | "elevated" | "interactive" | "danger";
export type CardPadding = "none" | "sm" | "md" | "lg";

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  padding?: CardPadding;
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default:
    "rounded-xl border border-[#24262f] bg-[#111216] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]",
  elevated:
    "rounded-xl border border-[#2b2e3a] bg-[#181920] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]",
  interactive:
    "rounded-xl border border-[#24262f] bg-[#111216] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-[border-color,background-color] duration-150 hover:border-[#3b3e4c] hover:bg-[#15161c]",
  danger:
    "rounded-xl border border-rose-500/30 bg-rose-950/15",
};

const PADDING_CLASSES: Record<CardPadding, string> = {
  none: "",
  sm: "p-4",
  md: "p-5",
  lg: "p-6",
};

export function Card({
  variant = "default",
  padding = "md",
  className,
  children,
  ...props
}: CardProps) {
  return (
    <div
      className={cn(
        VARIANT_CLASSES[variant],
        PADDING_CLASSES[padding],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-start justify-between gap-3 border-b border-[#1e2029] pb-4",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardTitle({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h3
      className={cn("font-heading text-sm font-semibold text-zinc-100", className)}
      {...props}
    >
      {children}
    </h3>
  );
}

export function CardDescription({
  className,
  children,
  ...props
}: React.HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn("mt-1 text-xs leading-relaxed text-zinc-400", className)}
      {...props}
    >
      {children}
    </p>
  );
}

export default Card;
