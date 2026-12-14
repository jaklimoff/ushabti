import { redirect } from "next/navigation";
import { renderUser } from "@/lib/auth-render";

export default async function Home() {
  const user = await renderUser();
  redirect(user ? "/projects" : "/login");
}
