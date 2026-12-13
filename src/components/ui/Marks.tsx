import type { ViewKind } from "@/lib/types";
import styles from "./ui.module.css";

/** The U of `src/app/icon.svg`, so the bar and the browser tab draw one mark. */
const BRAND_U = "M11.6 8.7v7.6a4.4 4.4 0 0 0 8.8 0V8.7";

/**
 * Ushabti's own mark: the teal U. It means the app and always leads Home, so
 * it never stands for a project. A project wears `ProjectMark`.
 */
export function BrandMark({ size = 18 }: { size?: 16 | 18 | 22 | 32 }) {
  // The icon is drawn on 32 units. Its 2.6 stroke would be 1.3 px at 16, too
  // thin to read as a U, so the stroke never falls under 1.4 px.
  const unit = size / 32;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={styles.brandMark}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      data-brand-mark=""
    >
      <rect width="32" height="32" rx={Math.ceil(size / 4) / unit} fill="var(--accent)" />
      <path
        d={BRAND_U}
        fill="none"
        stroke="var(--accent-ink)"
        strokeWidth={Math.max(2.6, 1.4 / unit)}
      />
    </svg>
  );
}

/**
 * A project's square: its whole key on a wash of its own colour, inside a
 * ring of that colour, in a light tint of it. The same project reads the same on Home, on the board,
 * in settings and in the sidebar. The teal is Ushabti's, never a project's.
 */
export function ProjectMark({
  projectKey,
  color,
  size = 18,
  className,
  ...rest
}: Omit<React.ComponentProps<"span">, "color"> & {
  projectKey: string;
  color: string;
  size?: 16 | 18 | 22;
}) {
  return (
    <span
      aria-hidden
      {...rest}
      className={[styles.projectMark, className ?? ""].filter(Boolean).join(" ")}
      style={
        {
          height: size,
          minWidth: size,
          borderRadius: Math.ceil(size / 4),
          "--project": color,
          "--mark-ring": size < 22 ? "1px" : "1.5px",
          ...rest.style,
        } as React.CSSProperties
      }
    >
      {projectKey}
    </span>
  );
}

/**
 * The caret of a menu. The ▾ glyph falls back to a dot at 9 px in IBM Plex,
 * so it is drawn. It takes the colour of the text it sits in.
 */
export function Chevron({ size = 10, className }: { size?: number; className?: string }) {
  return (
    <svg
      aria-hidden
      className={className}
      width={size}
      height={size}
      viewBox="0 0 10 10"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.5 4l2.5 2.5L7.5 4" />
    </svg>
  );
}

/**
 * What a kind of view looks like: a dot for a board, three lines for a list,
 * three staggered bars for a roadmap, three short steps for a timeline, whose
 * bars are tasks and so are short and many. Drawn here rather than taken from an
 * icon set, like the comment bubble on a card. The strip above the board and
 * Settings → Views both draw this one, so a kind reads the same in both.
 */
const KIND_PATH: Record<Exclude<ViewKind, "board">, string> = {
  list: "M0.5 1.5h7M0.5 4h7M0.5 6.5h7",
  roadmap: "M0.5 1.5h3.5M2.5 4h4M4 6.5h3.5",
  timeline: "M0.5 1.5h2.5M2.75 4h2.5M5 6.5h2.5",
};

export function ViewKindMark({
  kind,
  on = true,
  color = "currentColor",
}: {
  kind: ViewKind;
  on?: boolean;
  color?: string;
}) {
  const opacity = on ? 1 : 0.45;
  if (kind === "board") {
    return <span aria-hidden className={styles.kindDot} style={{ background: color, opacity }} />;
  }
  return (
    <svg
      viewBox="0 0 8 8"
      width="8"
      height="8"
      aria-hidden="true"
      focusable="false"
      style={{ flex: "0 0 8px", opacity }}
    >
      <path d={KIND_PATH[kind]} stroke={color} strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Edit: a comment's and a link's. Drawn, because a glyph sits off centre at
 * 12 px.
 */
export function PencilIcon() {
  return (
    <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none">
      <path
        d="M7.6 2.4l2 2M2 10l.5-2.4L8.3 1.8a.9.9 0 011.3 0l.6.6a.9.9 0 010 1.3L4.4 9.5 2 10z"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Read mode: shut when the description is locked, open when it is not. */
export function LockIcon({ shut }: { shut: boolean }) {
  return (
    <svg aria-hidden width="12" height="12" viewBox="0 0 12 12" fill="none">
      <rect x="2.4" y="5.4" width="7.2" height="5" rx="1" stroke="currentColor" strokeWidth="1.2" />
      <path
        d={shut ? "M4 5.4V3.8a2 2 0 014 0v1.6" : "M4 5.4V3.8a2 2 0 013.9-.6"}
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}
