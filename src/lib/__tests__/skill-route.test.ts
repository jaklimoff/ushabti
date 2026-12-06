import { describe, expect, it } from "vitest";
import { GET } from "@/app/skill/[file]/route";

/* The route serves two files by name. A name the object only inherits,
   such as `constructor`, used to be found and then fail to read. */
async function fetchSkill(file: string) {
  const res = await GET(new Request(`http://localhost/skill/${file}`), {
    params: Promise.resolve({ file }),
  });
  return [res.status, await res.text()] as const;
}

describe("the skill route", () => {
  it("answers one 404 for a name it only inherits and for an unknown one", async () => {
    const unknown = await fetchSkill("nothing.md");
    expect(unknown).toEqual([404, "Not found."]);
    for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(await fetchSkill(name), name).toEqual(unknown);
    }
  });

  it("still serves its own files", async () => {
    const [status] = await fetchSkill("SKILL.md");
    expect(status).toBe(200);
  });
});
