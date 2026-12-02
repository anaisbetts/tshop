import { useShared } from "@void/react";
import type { ReactNode } from "react";
import { VoidFateClient } from "void-fate/react";
import type { SharedPageData } from "../src/admin/access-gate";

export default function RootLayout({ children }: { children: ReactNode }) {
  const shared = useShared<SharedPageData | undefined>();

  return (
    <VoidFateClient origin={shared?.origin} userId={shared?.adminActor ?? null}>
      {children}
    </VoidFateClient>
  );
}
