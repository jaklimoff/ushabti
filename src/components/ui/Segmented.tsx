"use client";

import styles from "./ui.module.css";

/**
 * A row of words where one is picked. It has no tray: the picked word sits on
 * the chip ground and the others read in the meta grey, which still reads as
 * a choice. The board draws the same row with its own CSS, so a change to the
 * board cannot move a page off it.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
  ...rest
}: Omit<React.HTMLAttributes<HTMLDivElement>, "onChange"> & {
  options: readonly { id: T; label: React.ReactNode }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" {...rest} className={[styles.seg, className ?? ""].filter(Boolean).join(" ")}>
      {options.map((option) => {
        const on = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            className={on ? `${styles.segItem} ${styles.segItemOn}` : styles.segItem}
            aria-pressed={on}
            onClick={() => onChange(option.id)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
