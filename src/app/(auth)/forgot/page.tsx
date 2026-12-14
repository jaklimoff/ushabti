import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ForgotForm } from "@/components/auth/ForgotForm";
import { renderUser } from "@/lib/auth-render";
import { forgotIsOn } from "@/lib/forgot";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Forgot password · Ushabti" };

export default async function ForgotPage() {
  if (await renderUser()) redirect("/projects");
  return <ForgotForm on={forgotIsOn()} />;
}
