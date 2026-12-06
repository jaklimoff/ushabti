"use client";

import { useEffect } from "react";
import { AppHome } from "@/components/ui/AppBar";
import { Button } from "@/components/ui/Button";
import { EmptyState, PageShell } from "@/components/ui/Layout";
import { BrandMark, ProjectMark } from "@/components/ui/Marks";
import { SidebarMark } from "@/components/ui/Sidebar";
import { useSidebar } from "@/components/ui/SidebarProvider";
import ui from "@/components/ui/ui.module.css";
import { BROKE_BODY, BROKE_TITLE, digestOf } from "@/lib/broken";
import { reportClientError } from "@/lib/client-error";

/*
 * A signed-in page broke. This boundary sits inside the frame, so the sidebar
 * and the tab's one stream stay standing while the page column says so.
 */
export default function SignedInError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportClientError(error), [error]);
  const digest = digestOf(error);
  return (
    <>
      <CrashBar />
      <PageShell width="narrow">
        <EmptyState
          title={BROKE_TITLE}
          mark="!"
          action={<Button onClick={() => retry()}>Try again</Button>}
        >
          {BROKE_BODY}
          {digest && (
            <>
              {" "}
              Look for <code>{digest}</code> in the server log.
            </>
          )}
        </EmptyState>
      </PageShell>
    </>
  );
}

/*
 * A phone draws no sidebar, and the page that broke took its bar with it, so
 * Try again would be the only way off. This bar gives back the mark that
 * opens the sidebar's sheet. Wider, the sidebar is there and the bar is not.
 * It knows the project only from the address, because the page that knew the
 * rest is the one that broke.
 */
function CrashBar() {
  const sidebar = useSidebar();
  const project = sidebar?.projects.find((p) => p.id === sidebar.current);
  return (
    <header className={`${ui.appBar} ${ui.appPhoneOnly}`} data-testid="crash-bar">
      <nav className={ui.appTrail} aria-label="Where you are">
        {sidebar ? (
          <SidebarMark name={project && <span className={ui.appHere}>{project.name}</span>}>
            {project ? (
              <ProjectMark projectKey={project.key} color={project.color} />
            ) : (
              <BrandMark />
            )}
          </SidebarMark>
        ) : (
          <AppHome word={false} />
        )}
      </nav>
    </header>
  );
}
