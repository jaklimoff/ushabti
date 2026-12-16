import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(k: string) {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

/* Each test takes a fresh module, as a new page load would. */
async function load() {
  vi.resetModules();
  return import("@/lib/read-mode");
}

describe("read mode", () => {
  let session: MemoryStorage;
  beforeEach(() => {
    session = new MemoryStorage();
    vi.stubGlobal("window", { sessionStorage: session });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("starts off in a new tab", async () => {
    const m = await load();
    expect(m.readModeOn()).toBe(false);
  });

  it("is kept in sessionStorage, so a reload reads it again", async () => {
    const first = await load();
    first.setReadMode(true);
    expect(session.getItem(first.READ_MODE_KEY)).toBe("1");
    const again = await load();
    expect(again.readModeOn()).toBe(true);
  });

  it("off leaves nothing behind", async () => {
    const m = await load();
    m.setReadMode(true);
    m.setReadMode(false);
    expect(session.getItem(m.READ_MODE_KEY)).toBeNull();
    expect(m.readModeOn()).toBe(false);
  });

  it("reads only its own word as on", async () => {
    const m = await load();
    session.setItem(m.READ_MODE_KEY, "true");
    expect(m.readModeOn()).toBe(false);
  });

  it("tells every listener, and stops telling one that left", async () => {
    const m = await load();
    const a = vi.fn();
    const b = vi.fn();
    const leave = m.onReadMode(a);
    m.onReadMode(b);
    m.setReadMode(true);
    leave();
    m.setReadMode(false);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });

  it("keeps the switch for the page when storage refuses", async () => {
    vi.stubGlobal("window", {
      get sessionStorage(): Storage {
        throw new Error("denied");
      },
    });
    const m = await load();
    m.setReadMode(true);
    expect(m.readModeOn()).toBe(true);
  });

  it("is off on the server", async () => {
    vi.unstubAllGlobals();
    const m = await load();
    expect(m.readModeOn()).toBe(false);
    expect(m.readModeOnServer()).toBe(false);
  });
});
