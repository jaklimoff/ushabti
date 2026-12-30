import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { OptionIcon } from "./OptionIcon";

/*
 * An icon draws in the first render, with nothing to wait for. A boundary
 * round each icon made a big board hydrate one icon at a time (USH-745).
 */

describe("The icon of an option", () => {
  test("is in the first render, at the size and colour asked", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    flushSync(() => root.render(<OptionIcon name="Star" size={13} color="rgb(255, 0, 0)" />));
    const svg = host.querySelector('svg[data-icon="Star"]');
    expect(svg).not.toBeNull();
    expect(host.children).toHaveLength(1);
    expect(svg!.getAttribute("width")).toBe("13");
    expect(svg!.getAttribute("height")).toBe("13");
    expect(svg!.getAttribute("stroke-width")).toBe("2.5");
    expect(svg!.getAttribute("aria-hidden")).toBe("true");
    expect((svg as SVGElement).style.color).toBe("rgb(255, 0, 0)");
    expect(svg!.getBoundingClientRect().width).toBe(13);
    root.unmount();
    host.remove();
  });

  test("is in the HTML the server sends", () => {
    const html = renderToString(<OptionIcon name="Heart" />);
    expect(html).toMatch(/^<svg[^>]*data-icon="Heart"/);
    expect(html).toContain('width="12"');
  });
});
