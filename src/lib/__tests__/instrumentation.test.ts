import { afterEach, describe, expect, it, vi } from "vitest";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { onRequestError, register } from "@/instrumentation";

vi.mock("server-only", () => ({}));
const looks = vi.hoisted(() => ({ started: 0 }));
vi.mock("@/lib/due-look", () => ({
  startDueLook: () => {
    looks.started += 1;
    return () => {};
  },
}));

/** The server's one word about mail, said once as it starts. */
describe("register", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  function start(env: Record<string, string>) {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("SMTP_URL", env.SMTP_URL ?? "");
    vi.stubEnv("MAIL_FROM", env.MAIL_FROM ?? "");
    vi.stubEnv("USHABTI_URL", env.USHABTI_URL ?? "");
    vi.stubEnv("USHABTI_GATEWAY_HEADERS", env.USHABTI_GATEWAY_HEADERS ?? "");
    vi.stubEnv("USHABTI_TRUSTED_PROXIES", env.USHABTI_TRUSTED_PROXIES ?? "");
    for (const name of ["S3_BUCKET", "S3_ACCESS_KEY", "S3_SECRET_KEY"]) {
      vi.stubEnv(name, env[name] ?? "");
    }
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    return { warn, done: register() };
  }

  it("logs one line that says why when SMTP_URL has no MAIL_FROM", async () => {
    const { warn, done } = start({ SMTP_URL: "smtps://u:p@mail.example.com:465" });
    await done;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toMatchObject({
      level: "warn",
      message: "Mail is off: SMTP_URL is set, but MAIL_FROM is not.",
    });
  });

  it("logs one line that says why when S3_BUCKET has no keys", async () => {
    const { warn, done } = start({ S3_BUCKET: "ushabti" });
    await done;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toMatchObject({
      level: "warn",
      message: "Attachments are off: S3_BUCKET is set, but S3_ACCESS_KEY or S3_SECRET_KEY is not.",
    });
  });

  it("logs one line, without the value, when a gateway header carries a value", async () => {
    const { warn, done } = start({
      USHABTI_GATEWAY_HEADERS: "CF-Access-Client-Id,CF-Access-Client-Secret: s3cr3t",
    });
    await done;
    expect(warn).toHaveBeenCalledTimes(1);
    const line = warn.mock.calls[0][0] as string;
    expect(JSON.parse(line)).toMatchObject({ level: "warn", at: "gateway" });
    expect(line).not.toContain("s3cr3t");
  });

  it("logs one line when the proxy count is not a whole number of 1 or more", async () => {
    const { warn, done } = start({ USHABTI_TRUSTED_PROXIES: "two" });
    await done;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toMatchObject({
      level: "warn",
      at: "proxies",
    });
  });

  it("says nothing about a good proxy count", async () => {
    const { warn, done } = start({ USHABTI_TRUSTED_PROXIES: "2" });
    await done;
    expect(warn).not.toHaveBeenCalled();
  });

  it("says nothing with neither, and nothing with both", async () => {
    const off = start({});
    await off.done;
    expect(off.warn).not.toHaveBeenCalled();
    vi.restoreAllMocks();

    const on = start({
      SMTP_URL: "smtp://127.0.0.1:2525",
      MAIL_FROM: "board@example.com",
      USHABTI_URL: "https://tasks.example.com",
    });
    await on.done;
    expect(on.warn).not.toHaveBeenCalled();
  });

  it("makes the bucket when attachments are on, and not when they are off", async () => {
    const send = vi.spyOn(S3Client.prototype, "send").mockResolvedValue({} as never);
    const looked = looks.started;
    const off = start({});
    await off.done;
    // Due emails and retries are looked for with attachments off too.
    expect(looks.started).toBe(looked + 1);
    await vi.waitFor(() => expect(send).not.toHaveBeenCalled());

    const on = start({ S3_BUCKET: "ushabti", S3_ACCESS_KEY: "k", S3_SECRET_KEY: "s" });
    await on.done;
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toBeInstanceOf(CreateBucketCommand);
  });

  it("logs one line that says the forgot page is off when mail is on and USHABTI_URL is not", async () => {
    const { warn, done } = start({
      SMTP_URL: "smtp://127.0.0.1:2525",
      MAIL_FROM: "board@example.com",
    });
    await done;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toMatchObject({
      level: "warn",
      message:
        "Forgot password is off: mail is on, but USHABTI_URL is not set, so the server does not know the address to put in a link, and invites and reset links are shown on the page instead of emailed.",
    });
  });
});

describe("onRequestError", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs one line of JSON per error, with the path, the route and the digest", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const err = Object.assign(new Error("boom"), { digest: "123" });
    await onRequestError(
      err,
      { path: "/p/1", method: "GET", headers: {} },
      {
        routerKind: "App Router",
        routePath: "/p/[id]",
        routeType: "render",
        renderSource: "react-server-components",
        revalidateReason: undefined,
      },
    );
    expect(error).toHaveBeenCalledTimes(1);
    const line = error.mock.calls[0][0] as string;
    expect(line).not.toContain("\n  ");
    expect(JSON.parse(line)).toMatchObject({
      level: "error",
      at: "request",
      method: "GET",
      path: "/p/1",
      route: "/p/[id]",
      routeType: "render",
      digest: "123",
      error: "boom",
    });
  });

  it("logs a reset page's path without its token or its query", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await onRequestError(
      new Error("boom"),
      { path: "/reset/ushr_s3cr3tt0ken?t=ushr_s3cr3tt0ken", method: "GET", headers: {} },
      {
        routerKind: "App Router",
        routePath: "/reset/[token]",
        routeType: "render",
        renderSource: "react-server-components",
        revalidateReason: undefined,
      },
    );
    const line = error.mock.calls[0][0] as string;
    expect(JSON.parse(line)).toMatchObject({ path: "/reset/…", route: "/reset/[token]" });
    expect(line).not.toContain("ushr_s3cr3tt0ken");
  });
});
