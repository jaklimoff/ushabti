"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { StatusPage } from "@/components/ui/StatusPage";
import { BROKE_BODY, BROKE_TITLE, digestOf } from "@/lib/broken";
import { reportClientError } from "@/lib/client-error";

/* `retry` reads the page again; `reset` only draws the same failed answer. */
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportClientError(error), [error]);
  return (
    <StatusPage
      title={BROKE_TITLE}
      digest={digestOf(error)}
      action={<Button onClick={() => retry()}>Try again</Button>}
    >
      {BROKE_BODY}
    </StatusPage>
  );
}
