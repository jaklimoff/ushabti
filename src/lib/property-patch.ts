import type { OptionIcon } from "./option-icons";
import type { PropertyConfig, PropertyDTO, When } from "./types";
import { withWhen } from "./when";

/** What the store may change on a property in one write. */
export type PropertyPatch = {
  name?: string;
  dated?: boolean;
  cadence?: { length?: number };
  /** A checkbox's icon. Null clears it. */
  icon?: OptionIcon | null;
  /** A checkbox's colour. Null takes it off. */
  color?: string | null;
  /** Null clears the rule, so the property always shows. */
  when?: When | null;
  /** A Tasks property's name on the other side. Null takes it off. */
  reverseName?: string | null;
};

/**
 * The property as the browser draws it once a patch is sent. Each key is laid
 * on the config the key before it left, so a patch of two keys keeps both:
 * each one built from the property's old config kept only the last.
 */
export function patchedProperty(property: PropertyDTO, patch: PropertyPatch): PropertyDTO {
  let config: PropertyConfig = property.config;
  if (patch.dated !== undefined) config = { ...config, dated: patch.dated };
  if (patch.cadence) config = { ...config, cadence: { ...config.cadence, ...patch.cadence } };
  if (patch.icon !== undefined) config = { ...config, icon: patch.icon };
  if (patch.color !== undefined) config = { ...config, color: patch.color };
  if (patch.when !== undefined) config = withWhen({ ...property, config }, patch.when);
  if (patch.reverseName !== undefined) config = withReverseName(config, patch.reverseName);
  return {
    ...property,
    ...(patch.name ? { name: patch.name } : {}),
    ...(config === property.config ? {} : { config }),
  };
}

function withReverseName(config: PropertyConfig, said: string | null): PropertyConfig {
  const { reverseName: _, ...rest } = config;
  return said?.trim() ? { ...rest, reverseName: said.trim() } : rest;
}
