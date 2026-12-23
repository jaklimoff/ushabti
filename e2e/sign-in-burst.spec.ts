import { expect, test, type APIRequestContext, type PlaywrightWorkerArgs } from "@playwright/test";
import { unique } from "./helpers";

/* Sign-in under load, against the real server and database: a try is held
   before the password is checked, and a sign-in or a token that crossed a
   change of password leaves nothing that works. Each test calls from an
   address of its own, so no test spends another's tries. */

type Playwright = PlaywrightWorkerArgs["playwright"];

const octet = () => Math.floor(Math.random() * 250) + 1;
const address = () => `100.${octet()}.${octet()}.${octet()}`;

async function caller(
  playwright: Playwright,
  from = address(),
  headers: Record<string, string> = {},
) {
  return playwright.request.newContext({
    baseURL: test.info().project.use.baseURL,
    storageState: undefined,
    extraHTTPHeaders: { "x-forwarded-for": from, ...headers },
  });
}

async function account(playwright: Playwright) {
  const email = `${unique("burst")}@example.com`;
  const password = "the first one";
  const api = await caller(playwright);
  const res = await api.post("/api/auth/register", { data: { email, password, name: "Burst" } });
  expect(res.status()).toBe(200);
  return { email, password, api };
}

const signIn = (api: APIRequestContext, email: string, password: string) =>
  api.post("/api/auth/login", { data: { email, password } });

test.describe("Sign-in under a burst", () => {
  test("checks at most ten of 200 wrong passwords sent at once", async ({ playwright }) => {
    const { email, api: owner } = await account(playwright);
    const api = await caller(playwright);
    const answers = await Promise.all(
      Array.from({ length: 200 }, () => signIn(api, email, "a wrong guess")),
    );
    const statuses = answers.map((res) => res.status());
    // A 401 is a password that was checked; a 429 was refused before it.
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(10);
    expect(statuses.filter((s) => s !== 401 && s !== 429)).toEqual([]);
    await api.dispose();
    await owner.dispose();
  });

  test("lets 20 right sign-ins sent at once from one address all through", async ({
    playwright,
  }) => {
    const { email, password, api: owner } = await account(playwright);
    const from = address();
    const callers = await Promise.all(Array.from({ length: 20 }, () => caller(playwright, from)));
    const answers = await Promise.all(callers.map((api) => signIn(api, email, password)));
    expect(answers.map((res) => res.status())).toEqual(Array(20).fill(200));
    for (const api of callers) {
      expect((await api.get("/api/auth/me")).status()).toBe(200);
      await api.dispose();
    }
    await owner.dispose();
  });

  test("a sign-in that crosses a password change leaves no working session", async ({
    playwright,
  }) => {
    const { email, api: owner } = await account(playwright);
    /* A change checks the old password and hashes the new one, two hashes;
       a sign-in checks one. So a sign-in that starts about one hash after
       the change ends its check as the change commits. One wrong sign-in
       says how long a hash takes here, and the rounds walk across it. */
    const timer = await caller(playwright);
    const started = Date.now();
    await signIn(timer, email, "a wrong guess");
    const hash = Date.now() - started;
    await timer.dispose();

    let current = "the first one";
    for (let round = 0; round < 16; round += 1) {
      const next = `password round ${round}`;
      const late = await caller(playwright);
      const changed = owner.post("/api/auth/password", { data: { current, next } });
      await new Promise((done) => setTimeout(done, (round * hash) / 8));
      const signed = await signIn(late, email, current);
      expect((await changed).status()).toBe(200);
      expect([200, 401]).toContain(signed.status());
      // Whatever the sign-in answered, the old password opens nothing now.
      expect((await late.get("/api/auth/me")).status()).toBe(401);
      await late.dispose();
      current = next;
    }
    expect((await owner.get("/api/auth/me")).status()).toBe(200);
    await owner.dispose();
  });

  test("a token made across a password change does not work", async ({ playwright }) => {
    const { email, api: owner } = await account(playwright);
    let current = "the first one";
    for (let round = 0; round < 8; round += 1) {
      const next = `password round ${round}`;
      const other = await caller(playwright);
      expect((await signIn(other, email, current)).status()).toBe(200);
      const [made, changed] = await Promise.all([
        other.post("/api/auth/tokens", { data: { name: `round ${round}`, days: 30 } }),
        new Promise((done) => setTimeout(done, round * 2)).then(() =>
          owner.post("/api/auth/password", { data: { current, next } }),
        ),
      ]);
      expect(changed.status()).toBe(200);
      expect([201, 401]).toContain(made.status());
      // A token made just before the change is revoked with the rest; one after it is never made.
      const secret =
        made.status() === 201 ? ((await made.json()) as { secret: string }).secret : "";
      const bearer = await caller(playwright, address(), { authorization: `Bearer ${secret}` });
      expect((await bearer.get("/api/auth/me")).status()).toBe(401);
      await bearer.dispose();
      await other.dispose();
      current = next;
    }
    await owner.dispose();
  });
});
