import { ButtonLink } from "./Button";

type IconKind = "bag" | "heart" | "box" | "search" | "pin" | "star" | "inbox";

function EmptyIcon({ kind }: { kind: IconKind }) {
  const props = {
    width: 24,
    height: 24,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (kind === "bag") return <svg {...props}><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z" /><path d="M3 6h18" /><path d="M16 10a4 4 0 0 1-8 0" /></svg>;
  if (kind === "heart") return <svg {...props}><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 1 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" /></svg>;
  if (kind === "box") return <svg {...props}><path d="M21 8 12 3 3 8v8l9 5 9-5Z" /><path d="M3 8l9 5 9-5" /><path d="M12 13v8" /></svg>;
  if (kind === "search") return <svg {...props}><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></svg>;
  if (kind === "pin") return <svg {...props}><path d="M12 21s-6-5.2-6-10a6 6 0 1 1 12 0c0 4.8-6 10-6 10Z" /><circle cx="12" cy="11" r="2" /></svg>;
  if (kind === "star") return <svg {...props}><polygon points="12 2 15 8.5 22 9.3 17 14 18.4 21 12 17.5 5.6 21 7 14 2 9.3 9 8.5 12 2" /></svg>;
  return <svg {...props}><polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></svg>;
}

export default function EmptyState({
  icon = "inbox",
  title,
  description,
  actionLabel,
  actionHref,
  onAction,
  secondaryLabel,
  secondaryHref,
  compact = false,
}: {
  icon?: IconKind;
  title: string;
  description?: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  secondaryHref?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={`surface text-center flex flex-col items-center justify-center ${
        compact ? "px-4 py-8 space-y-2.5" : "px-6 py-12 space-y-3"
      }`}
    >
      <div className="grid h-12 w-12 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink-soft)]">
        <EmptyIcon kind={icon} />
      </div>
      <div className="space-y-1 max-w-sm">
        <p className="font-serif text-lg font-semibold text-[var(--ink)]">{title}</p>
        {description && <p className="text-sm text-[var(--ink-soft)] leading-relaxed">{description}</p>}
      </div>
      {(actionLabel || secondaryLabel) && (
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          {actionLabel && actionHref && (
            <ButtonLink href={actionHref} variant="dark" size="sm">
              {actionLabel}
            </ButtonLink>
          )}
          {actionLabel && !actionHref && onAction && (
            <button type="button" onClick={onAction} className="btn btn-dark btn-sm">
              {actionLabel}
            </button>
          )}
          {secondaryLabel && secondaryHref && (
            <ButtonLink href={secondaryHref} variant="outline" size="sm">
              {secondaryLabel}
            </ButtonLink>
          )}
        </div>
      )}
    </div>
  );
}
