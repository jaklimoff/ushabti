import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { readInbox } from "@/lib/inbox-read";
import { Inbox } from "@/components/inbox/Inbox";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Inbox · Ushabti" };

/* What concerns the person in every project they are in, drawn on the
   server so the line and the count are right on the first paint. */
export default async function InboxPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const first = await readInbox({ id: user.id, name: user.name });
  return <Inbox user={user} first={first} />;
}
