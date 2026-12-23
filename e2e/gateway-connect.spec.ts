import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createProject, gotoSettings, register, unique } from "./helpers";

const BOARD_MJS = path.resolve(process.cwd(), "examples/skill/ushabti/board.mjs");

/*
 * The test server names two gateway headers in USHABTI_GATEWAY_HEADERS, as a
 * board behind Cloudflare Access would. Connect then starts with a headers
 * file, sends it with every curl of the install, and checks with board.mjs.
 * The screens with the setting unset are PeoplePanel.test.tsx and
 * Account.test.tsx.
 */
test.describe("Connect behind a gateway", () => {
  test("starts with a headers file that is made once, and checks with board.mjs", async ({
    page,
  }, testInfo) => {
    await register(page, "Gate Owner");
    const projectId = await createProject(page, unique("Gated"));

    const made = await page.request.post(`/api/projects/${projectId}/agents`, {
      data: { name: "Gatekeeper" },
    });
    expect(made.ok()).toBeTruthy();
    await gotoSettings(page, projectId, "people");
    const agentBox = page.getByTestId("agent-box").filter({ hasText: "Gatekeeper" });
    // An agent made before the page opened is folded.
    await agentBox.locator("button[aria-expanded]").first().click();
    await agentBox.getByRole("button", { name: "Connect" }).click();
    await agentBox.getByRole("button", { name: "Make token" }).click();
    const secret = page.getByTestId("agent-secret").first();
    await expect(secret).toBeVisible();

    // The token is still the first thing to copy.
    const token = ((await secret.locator("code").first().textContent()) ?? "").trim();
    expect(token).toMatch(/^ush_/);

    await expect(secret).toContainText("Make the headers file the gateway asks for");
    const install = secret.locator("code").filter({ hasText: "skills/ushabti/SKILL.md" });
    await expect(install).toContainText(`curl -fsSL --max-redirs 0 -H @"$USHABTI_HEADERS_FILE"`);
    await expect(secret.locator("code").filter({ hasText: /^node .*board\.mjs me$/ })).toHaveText(
      "node ~/.claude/skills/ushabti/board.mjs me",
    );
    await page.screenshot({ path: testInfo.outputPath("seen-connect-gateway.png") });

    /* ---- the printed lines, run as a person would paste them ----------- */

    const lines =
      (await secret
        .locator("code")
        .filter({ hasText: "USHABTI_HEADERS_FILE=" })
        .first()
        .textContent()) ?? "";
    const home = mkdtempSync(path.join(tmpdir(), "gateway-home-"));
    const paste = () =>
      execFileSync("sh", ["-c", `${lines}\nprintf %s "$USHABTI_HEADERS_FILE"`], {
        env: { ...process.env, HOME: home, USHABTI_HEADERS_FILE: "" },
        encoding: "utf8",
      });
    const file = paste();
    expect(file).toBe(path.join(home, ".config/ushabti/localhost.headers"));
    expect(readFileSync(file, "utf8")).toBe("CF-Access-Client-Id: \nCF-Access-Client-Secret: \n");
    expect(statSync(file).mode & 0o777).toBe(0o600);

    // Filled in, and pasted again: the values stay.
    const filled = "CF-Access-Client-Id: id.access\nCF-Access-Client-Secret: not-a-secret\n";
    writeFileSync(file, filled);
    expect(paste()).toBe(file);
    expect(readFileSync(file, "utf8")).toBe(filled);

    /* ---- the check step, with the file ---------------------------------- */

    const base = testInfo.project.use.baseURL!.replace(/\/$/, "");
    const me = execFileSync(process.execPath, [BOARD_MJS, "me"], {
      env: {
        ...process.env,
        USHABTI_URL: base,
        USHABTI_TOKEN: token,
        USHABTI_HEADERS_FILE: file,
      },
      encoding: "utf8",
    });
    expect(me).toContain("Gatekeeper");
  });
});
