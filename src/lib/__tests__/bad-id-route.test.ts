import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/db", () => import("@/test/db"));
vi.mock("next/headers", () => import("@/test/headers"));

const { agent, api, ok, person, project, task } = await import("@/test/route");

/*
 * Every id on the board is a UUID. Postgres refuses to cast anything else, and
 * the refusal used to reach the caller as `500 Something went wrong on the
 * server.` — our fault, for a request that was merely wrong. One helper reads
 * the shape first, so every route that takes an id answers the same way.
 *
 * `readId` itself has unit tests; these say each door asks it. They were
 * `e2e/bad-id.spec.ts`, and carry its names.
 */

const BAD = "not-a-uuid";

/** The status and the sentence, as a caller reads them. */
async function said(answer: Promise<Response>): Promise<[number, string]> {
  const res = await answer;
  const { error } = (await res.json()) as { error: string };
  return [res.status, error];
}

describe("An id that is not a UUID", () => {
  it("is refused with a sentence, wherever it is in the path", async () => {
    const me = await person();
    const p = await project(me);
    const r = api(me);

    // A task.
    expect(await said(r.get(`/api/tasks/${BAD}`))).toEqual([400, "That is not a task id."]);

    // A run.
    expect(await said(r.get(`/api/runs/${BAD}`))).toEqual([400, "That is not a run id."]);

    // A view.
    expect(await said(r.patch(`/api/views/${BAD}`, { name: "Anything" }))).toEqual([
      400,
      "That is not a view id.",
    ]);

    /* A run's control word. This route reads the run by hand rather than
       through `runContext`, which is how it kept its 500 the first time. */
    expect(await said(r.post(`/api/runs/${BAD}/control`, { control: "pause" }))).toEqual([
      400,
      "That is not a run id.",
    ]);

    /* A lens. This route reads the view in one go, for the project and the
       rules at once, so it reads the id above that read rather than through
       `viewProjectId`. */
    expect(await said(r.put(`/api/views/${BAD}/lens`, { filters: null }))).toEqual([
      400,
      "That is not a view id.",
    ]);

    // And the project itself, which every project route reads through `guard`.
    expect(await said(r.get(`/api/projects/${BAD}/board`))).toEqual([
      400,
      "That is not a project id.",
    ]);

    /* The second id in a path is read the same way. This is the main agent
       write, and it is the one the API page promises 400 for. */
    const made = await task(me, p.id, "Read the id first");
    expect(await said(r.put(`/api/tasks/${made.id}/values/${BAD}`, {}))).toEqual([
      400,
      "That is not a property id.",
    ]);
  });

  /* A body is a path the long way round. The bulk write names its tasks in
     one, so it reads them by the same shape and refuses the whole call. */
  it("is refused in a body as well", async () => {
    const me = await person();
    const p = await project(me);
    const r = api(me);
    const made = await task(me, p.id, "Pick me");

    expect(
      await said(
        r.post(`/api/projects/${p.id}/tasks/values`, {
          taskIds: [made.id, BAD],
          propertyId: BAD,
          value: null,
        }),
      ),
    ).toEqual([400, "Name the tasks as a list of ids."]);

    // And the property it names, which is one id rather than a list.
    expect(
      await said(
        r.post(`/api/projects/${p.id}/tasks/values`, {
          taskIds: [made.id],
          propertyId: BAD,
          value: null,
        }),
      ),
    ).toEqual([400, "That is not a property id."]);
  });
});

/*
 * A deleted task is out of reach as a bad id is: an agent's run on it, and a
 * link to or from it, answer 404. The run row is only hidden, so a put back
 * gives it back as it was.
 */
describe("A task that is deleted", () => {
  it("hides its run from a read, a report and a control word, until it is put back", async () => {
    const owner = await person();
    const p = await project(owner);
    const bot = await agent(owner, p.id);
    const made = await task(owner, p.id, "Deleted under the agent");
    const { run } = await ok<{ run: { id: string } }>(
      bot.api.post(`/api/tasks/${made.id}/run`, { goal: "Work on it" }),
    );
    await ok(bot.api.patch(`/api/runs/${run.id}`, { step: "Halfway" }));

    await ok(api(owner).del(`/api/tasks/${made.id}`));
    const gone: [number, string] = [404, "Run not found."];
    expect(await said(bot.api.get(`/api/runs/${run.id}`))).toEqual(gone);
    expect(await said(api(owner).get(`/api/runs/${run.id}`))).toEqual(gone);
    expect(await said(bot.api.patch(`/api/runs/${run.id}`, { step: "Still here" }))).toEqual(gone);
    expect(await said(bot.api.patch(`/api/runs/${run.id}`, { beat: true }))).toEqual(gone);
    expect(
      await said(api(owner).post(`/api/runs/${run.id}/control`, { control: "pause" })),
    ).toEqual(gone);

    await ok(api(owner).post(`/api/tasks/${made.id}/restore`));
    const back = (await ok(bot.api.get(`/api/runs/${run.id}`))).run;
    expect(back).toMatchObject({ id: run.id, step: "Halfway", control: null, endedAt: null });
    expect(back.status).toBe("running");
  });

  it("takes no blocker link, from it or to it", async () => {
    const owner = await person();
    const p = await project(owner);
    const r = api(owner);
    const gone = await task(owner, p.id, "Deleted");
    const here = await task(owner, p.id, "Still here");
    await ok(r.del(`/api/tasks/${gone.id}`));

    expect((await r.post(`/api/tasks/${gone.id}/blockers`, { blockerId: here.id })).status).toBe(
      404,
    );
    expect(await said(r.post(`/api/tasks/${here.id}/blockers`, { blockerId: gone.id }))).toEqual([
      404,
      "That task is not on this board.",
    ]);
  });
});

/*
 * The pages under `/p/{id}` ask `requireMembership` and draw the not-found
 * page on an `HttpError`, but rethrow anything else. A project id that is
 * not a UUID used to reach Postgres and come back as a 500.
 */
describe("A page under a project id that is not an id", () => {
  it("answers 404 from the membership check, before any read", async () => {
    const me = await person();
    const { requireMembership, HttpError } = await import("@/lib/auth");
    const refused = await requireMembership(me.id, BAD).catch((err: unknown) => err);
    expect(refused).toBeInstanceOf(HttpError);
    expect((refused as InstanceType<typeof HttpError>).status).toBe(404);
  });

  it("draws the not-found page on the board", async () => {
    const me = await person();
    vi.doMock("next/navigation", () => ({
      notFound: () => {
        throw new Error("NEXT_NOT_FOUND");
      },
      redirect: (to: string) => {
        throw new Error(`redirect ${to}`);
      },
    }));
    vi.doMock("@/components/board/BoardApp", () => ({ BoardApp: () => null }));
    const { default: BoardPage } = await import("@/app/(app)/p/[projectId]/page");
    const { requests } = await import("@/test/headers");
    const req = new Request("http://localhost/p/not-a-uuid", { headers: me.headers });
    await expect(
      requests.run(req, () =>
        BoardPage({
          params: Promise.resolve({ projectId: BAD }),
          searchParams: Promise.resolve({}),
        }),
      ),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
