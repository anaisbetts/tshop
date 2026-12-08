import type { ReactNode } from "react";
import "../src/site-ui/site.css";

export default function RootLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
