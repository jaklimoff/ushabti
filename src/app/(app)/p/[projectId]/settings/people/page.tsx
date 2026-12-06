import type { Metadata } from "next";
import { PeoplePanel } from "@/components/settings/PeoplePanel";
import { gatewayHeaders } from "@/lib/gateway";
import { forgotIsOn } from "@/lib/forgot";

// Mail and the gateway's header names are read from the environment of the running server, never the build's.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "People · Settings" };

export default function Page() {
  return <PeoplePanel mail={forgotIsOn()} gatewayHeaders={gatewayHeaders()} />;
}
