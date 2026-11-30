import { cn } from "@/lib/utils";

/**
 * Status pills for orders, tickets, events, plans and seats. Colour is NEVER the only cue: every pill has an icon and a
 * word (blueprint section 9 accessibility). Pills are the only element with a fully round radius.
 */
type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const TONES: Record<Tone, string> = {
  success: "bg-success text-on-primary",
  warning: "bg-warning text-on-primary",
  danger: "bg-danger text-on-primary",
  info: "bg-lapis text-on-primary",
  neutral: "bg-sand text-ink",
};

const ICON: Record<Tone, string> = {
  success: "M5 12.5l4.5 4.5L19 7.5",
  warning: "M12 7v6M12 17h.01",
  danger: "M7 7l10 10M17 7L7 17",
  info: "M12 8h.01M11 12h1v5h1",
  neutral: "M6 12h12",
};

const MAP: Record<string, { label: string; tone: Tone }> = {
  // tickets
  valid: { label: "Valid", tone: "success" }, used: { label: "Used", tone: "neutral" }, refunded: { label: "Refunded", tone: "danger" }, cancelled: { label: "Cancelled", tone: "danger" },
  // orders
  pending: { label: "Awaiting payment", tone: "warning" }, paid: { label: "Paid", tone: "success" }, failed: { label: "Failed", tone: "danger" }, expired: { label: "Expired", tone: "neutral" },
  refund_required: { label: "Refund in progress", tone: "warning" }, partially_refunded: { label: "Partly refunded", tone: "warning" },
  // events
  draft: { label: "Draft", tone: "neutral" }, published: { label: "Live", tone: "success" }, completed: { label: "Completed", tone: "neutral" }, sold_out: { label: "Sold out", tone: "danger" },
  // plans and seats
  open: { label: "Open", tone: "info" }, partially_completed: { label: "Partially completed", tone: "warning" },
  invited: { label: "Open seat", tone: "neutral" }, claimed: { label: "Joined", tone: "info" }, paying: { label: "Paying", tone: "warning" }, payment_failed: { label: "Payment failed", tone: "danger" },
  released: { label: "Released", tone: "neutral" }, removed: { label: "Removed", tone: "neutral" }, declined: { label: "Left", tone: "neutral" },
};

export function StatusBadge({ status, className, label }: { status: string; className?: string; label?: string }) {
  const m = MAP[status] ?? { label: status.replace(/_/g, " "), tone: "neutral" as Tone };
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-pill px-2.5 py-0.5 text-xs font-semibold", TONES[m.tone], className)}>
      <svg aria-hidden viewBox="0 0 24 24" className="size-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={ICON[m.tone]} />
      </svg>
      {label ?? m.label}
    </span>
  );
}
