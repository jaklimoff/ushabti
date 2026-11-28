import { beforeEach, describe, expect, it, vi } from "vitest";

/* The two pages that carry a way back: the board, which sends a person with
   no session to sign in, and the sign-in page, which sends a signed-in person
   on. Both read the path through `readNextPath`. */

const user = { current: null as { id: string } | null };
const went: string[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (href: string) => {
    went.push(href);
    throw new Error(`NEXT_REDIRECT ${href}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => user.current,
  requireMembership: async () => ({ role: "member", projectName: "Moon" }),
  signupIsOpen: () => true,
  HttpError: class extends Error {},
}));
vi.mock("@/lib/forgot", () => ({ forgotIsOn: () => false }));
vi.mock("@/lib/queries", () => ({ loadBoard: async () => ({}) }));
vi.mock("@/components/board/BoardApp", () => ({ BoardApp: () => null }));
vi.mock("@/components/auth/AuthForm", () => ({ AuthForm: () => null }));

const { default: BoardPage } = await import("@/app/(app)/p/[projectId]/page");
const { default: LoginPage } = await import("@/app/(auth)/login/page");

async function boardFor(query: { task?: string; view?: string }) {
  await expect(
    BoardPage({
      params: Promise.resolve({ projectId: "abc" }),
      searchParams: Promise.resolve(query),
    }),
  ).rejects.toThrow("NEXT_REDIRECT");
  return went.at(-1);
}

beforeEach(() => {
  went.length = 0;
  user.current = null;
});

describe("The board with no session", () => {
  it("sends the person to sign in with the way back", async () => {
    expect(await boardFor({})).toBe(`/login?next=${encodeURIComponent("/p/abc")}`);
  });

  it("keeps the task and the view it was given", async () => {
    expect(await boardFor({ task: "X-1", view: "v1" })).toBe(
      `/login?next=${encodeURIComponent("/p/abc?task=X-1&view=v1")}`,
    );
  });
});

describe("The sign-in page for somebody signed in", () => {
  async function loginFor(next?: string) {
    user.current = { id: "u1" };
    await expect(LoginPage({ searchParams: Promise.resolve({ next }) })).rejects.toThrow(
      "NEXT_REDIRECT",
    );
    return went.at(-1);
  }

  it("goes on to the path it was given", async () => {
    expect(await loginFor("/p/abc?task=X-1")).toBe("/p/abc?task=X-1");
  });

  it("goes to the list with no path, or one to another site", async () => {
    expect(await loginFor()).toBe("/projects");
    expect(await loginFor("//evil.example")).toBe("/projects");
    expect(await loginFor("https://evil.example")).toBe("/projects");
  });
});
