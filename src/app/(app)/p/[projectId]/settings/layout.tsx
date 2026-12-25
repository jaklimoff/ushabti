import { notFound, redirect } from "next/navigation";
import { loginFor } from "@/lib/next-path";
import { HttpError } from "@/lib/auth";
import { renderMembership, renderUser } from "@/lib/auth-render";
import { loadSettings } from "@/lib/queries";
import { SettingsShell } from "@/components/settings/SettingsShell";
import { version } from "../../../../../../package.json";

export const dynamic = "force-dynamic";

export const metadata = { title: "Settings · Ushabti" };

export default async function SettingsLayout({
  params,
  children,
}: {
  params: Promise<{ projectId: string }>;
  children: React.ReactNode;
}) {
  const user = await renderUser();
  const { projectId } = await params;
  // A layout is not told which page is under it, so the way back is the settings, which open on their first page.
  if (!user) redirect(loginFor(`/p/${encodeURIComponent(projectId)}/settings`));

  let role: string;
  try {
    role = (await renderMembership(user.id, projectId)).role;
  } catch (err) {
    if (err instanceof HttpError) notFound();
    throw err;
  }

  const settings = await loadSettings(projectId, role, user.id);
  return (
    <SettingsShell initial={settings} user={user} version={version}>
      {children}
    </SettingsShell>
  );
}
