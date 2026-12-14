import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/AuthForm";
import { sessionCookieSecure, signupIsOpen } from "@/lib/auth";
import { renderUser } from "@/lib/auth-render";
import { forgotIsOn } from "@/lib/forgot";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Create an account · Ushabti" };

export default async function RegisterPage() {
  if (await renderUser()) redirect("/projects");
  return (
    <AuthForm
      mode="register"
      signupOpen={signupIsOpen()}
      forgotOn={forgotIsOn()}
      secureCookie={sessionCookieSecure()}
    />
  );
}
