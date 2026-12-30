import { describe, expect, it } from "vitest";
import { opensOnlyHere } from "@/lib/local-link";

describe("a link that opens only on this computer", () => {
  it.each([
    "http://localhost:3000/invite/ushi_abc",
    "http://localhost/invite/ushi_abc",
    "https://LOCALHOST:8443/invite/ushi_abc",
    "http://127.0.0.1:3000/invite/ushi_abc",
    "http://127.0.0.1/invite/ushi_abc",
  ])("is %s", (link) => {
    expect(opensOnlyHere(link)).toBe(true);
  });

  it.each([
    // A name on the local network.
    "http://ushabti.local:3000/invite/ushi_abc",
    "http://nas:3000/invite/ushi_abc",
    "http://192.168.1.20:3000/invite/ushi_abc",
    // Another address of this computer is not the one the rule names.
    "http://127.0.0.2:3000/invite/ushi_abc",
    "http://0.0.0.0:3000/invite/ushi_abc",
    // A host that only starts or ends like one.
    "http://localhost.example.com/invite/ushi_abc",
    "http://my-localhost/invite/ushi_abc",
    // A tunnel and a public address.
    "https://quiet-fox.trycloudflare.com/invite/ushi_abc",
    "https://board.example.com/invite/ushi_abc",
    "https://203.0.113.9/invite/ushi_abc",
    "not a link",
  ])("is not %s", (link) => {
    expect(opensOnlyHere(link)).toBe(false);
  });
});
