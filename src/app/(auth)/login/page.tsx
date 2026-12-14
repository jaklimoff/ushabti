import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/AuthForm";
import { sessionCookieSecure, signupIsOpen } from "@/lib/auth";
import { renderUser } from "@/lib/auth-render";
import { forgotIsOn } from "@/lib/forgot";
import { readNextPath } from "@/lib/next-path";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Sign in · Ushabti" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  // Where the person was when the session ran out, if it is a path on this site.
  const next = readNextPath((await searchParams).next);
  if (await renderUser()) redirect(next ?? "/projects");
  // A closed board says so here, rather than on a page one press away.
  return (
    <AuthForm
      mode="login"
      signupOpen={signupIsOpen()}
      forgotOn={forgotIsOn()}
      next={next ?? undefined}
      secureCookie={sessionCookieSecure()}
    />
  );
}
