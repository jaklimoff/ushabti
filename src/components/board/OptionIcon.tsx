"use client";

import { lazy, Suspense } from "react";
import type { OptionIcon as IconName } from "@/lib/option-icons";
import { ready } from "./ready";

type IconMap = typeof import("./option-icon-map").ICON_OF;

type IconProps = {
  name: IconName;
  size?: number;
  className?: string;
  color?: string;
};

/* The map, once it is here. A lazy component suspends once even when its
   chunk was fetched, so a map that is already here is handed over through
   `ready` and the icon draws in the same render, with no fallback. The server
   resolves it as it draws, so a board's first paint carries its icons. */
let iconMap: IconMap | undefined;

function Drawn({ name, size = 12, className, color }: IconProps) {
  const Icon = iconMap?.[name];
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

/** Fetches the icons, so an icon mounted after this draws at once. */
export function loadIcons() {
  return import("./option-icon-map").then((m) => {
    iconMap = m.ICON_OF;
    return { default: Drawn };
  });
}

const LazyIcon = lazy(() => (iconMap ? ready({ default: Drawn }) : loadIcons()));

/**
 * The icon a person picked for an option, in the colour of what holds it.
 * Decorative: the name beside it, or the tooltip, says which value it is.
 * Until the icons arrive an empty box of the same size holds the place, so
 * nothing beside it moves when the icon lands.
 */
export function OptionIcon(props: IconProps) {
  const size = props.size ?? 12;
  return (
    <Suspense
      fallback={
        <span
          aria-hidden="true"
          className={props.className}
          style={{ display: "inline-block", width: size, height: size, flexShrink: 0 }}
          data-icon-pending={props.name}
        />
      }
    >
      <LazyIcon {...props} />
    </Suspense>
  );
}
