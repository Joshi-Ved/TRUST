"use client";

import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info, LoaderCircle, X } from "lucide-react";
import { cn } from "@/lib/utils";

type Look = "primary" | "solid" | "quiet" | "danger";

// Primary is flame, one per view at most. Its text is ink because white on flame is too faint to read.
const LOOKS: Record<Look, string> = {
  primary: "bg-flame text-ink hover:bg-flame-deep",
  solid: "bg-ink text-panel hover:bg-ink/85",
  quiet: "border border-line bg-panel text-ink hover:border-ink-soft",
  danger: "border border-bad/40 bg-panel text-bad hover:border-bad",
};
const button = (look: Look, small?: boolean) =>
  cn(
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50",
    small ? "min-h-[34px] px-3 text-sm" : "min-h-[42px] px-4",
    LOOKS[look]
  );

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  look?: Look;
  small?: boolean;
  busy?: boolean;
}

/** A button. `busy` shows a spinner and blocks clicks. */
export function Button({ look = "quiet", small, busy, disabled, className, children, type = "button", ...rest }: ButtonProps) {
  return (
    <button type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={cn(button(look, small), className)} {...rest}>
      {busy && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

/** A link that looks like a button. */
export function ButtonLink({ href, look = "quiet", small, className, children }: { href: string; look?: Look; small?: boolean; className?: string; children: ReactNode }) {
  return (
    <Link href={href} className={cn(button(look, small), className)}>
      {children}
    </Link>
  );
}

/** Label, control, hint and error, wired together for screen readers. `children` gets the ids to spread on the control. */
export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null; children: (p: { id: string; "aria-describedby"?: string; "aria-invalid"?: boolean }) => ReactNode }) {
  const id = useId();
  const note = error || hint;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold">
        {label}
      </label>
      {children({ id, "aria-describedby": note ? `${id}-note` : undefined, "aria-invalid": error ? true : undefined })}
      {note && (
        <p id={`${id}-note`} className={cn("text-sm", error ? "text-bad" : "text-ink-soft")}>
          {note}
        </p>
      )}
    </div>
  );
}

/** A white box with a border. */
export function Panel({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn("rounded-lg border border-line bg-panel", className)} {...rest}>
      {children}
    </section>
  );
}

/** A number with its label. */
export function Stat({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-sm text-ink-soft">{label}</div>
      <div className="num mt-0.5 truncate text-xl font-bold" style={{ fontStretch: "112%" }}>
        {value}
      </div>
      {note && <div className="text-sm text-ink-soft">{note}</div>}
    </div>
  );
}

const TONES = {
  good: { cls: "border-good/30 bg-good/[0.07] text-good", Icon: CheckCircle2 },
  warn: { cls: "border-warn/30 bg-warn/[0.07] text-warn", Icon: AlertTriangle },
  bad: { cls: "border-bad/30 bg-bad/[0.06] text-bad", Icon: AlertTriangle },
  info: { cls: "border-line bg-well text-ink", Icon: Info },
};
export type Tone = keyof typeof TONES;

/** A message in a box. "bad" is announced to screen readers at once, the others politely. */
export function Notice({ tone = "info", children, onClose, className }: { tone?: Tone; children: ReactNode; onClose?: () => void; className?: string }) {
  const { cls, Icon } = TONES[tone];
  return (
    <div role={tone === "bad" ? "alert" : "status"} className={cn("flex items-start gap-2.5 rounded border px-3.5 py-2.5 text-sm", cls, className)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {onClose && (
        <button type="button" onClick={onClose} aria-label="Dismiss" className="-m-1 rounded p-1">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

/** A spinner with a label. */
export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-2 py-8 text-ink-soft">
      <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> {label}…
    </div>
  );
}

/** Native dialog: the browser handles focus, Escape and the page behind it. */
export function Dialog({ open, onClose, title, wide, children }: { open: boolean; onClose: () => void; title: string; wide?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (open && d && !d.open) d.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
      className={cn("m-auto max-h-[92dvh] w-[calc(100vw-1.5rem)] overflow-y-auto rounded-lg border border-line bg-panel p-0 text-ink", wide ? "max-w-3xl" : "max-w-lg")}
    >
      {open && (
        <div className="p-5 sm:p-7">
          <div className="mb-5 flex items-start justify-between gap-4">
            <h2 id={id}>{title}</h2>
            <button type="button" onClick={onClose} aria-label="Close" className="-mr-1.5 -mt-1 rounded p-1.5 text-ink-soft hover:bg-well hover:text-ink">
              <X className="h-5 w-5" />
            </button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** Page title, introduction and an optional action. */
export function PageHeader({ title, children, aside }: { title: string; children?: ReactNode; aside?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
      <div className="max-w-2xl">
        <h1 className="display text-4xl sm:text-5xl">{title}</h1>
        {children && <p className="mt-3 text-ink-soft">{children}</p>}
      </div>
      {aside}
    </header>
  );
}
