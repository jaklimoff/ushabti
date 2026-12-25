"use client";

import type { OptionIcon as IconName } from "@/lib/option-icons";
import { ICON_OF } from "./option-icon-map";

type IconProps = {
  name: IconName;
  size?: number;
  className?: string;
  color?: string;
};

/**
 * The icon a person picked for an option, in the colour of what holds it.
 * Decorative: the name beside it, or the tooltip, says which value it is.
 * It draws in the same render, with no Suspense boundary: a boundary on each
 * card or row made a page hydrate one icon at a time, and start over each time
 * (docs/rules/cards.md).
 */
export function OptionIcon({ name, size = 12, className, color }: IconProps) {
  const Icon = ICON_OF[name];
  if (!Icon) return null;
  return (
    <Icon
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      strokeWidth={2.5}
      className={className}
      style={color ? { color, flexShrink: 0 } : { flexShrink: 0 }}
      data-icon={name}
    />
  );
}
