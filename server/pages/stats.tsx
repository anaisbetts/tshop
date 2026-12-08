import "../src/stats-ui/stats.css";
import { StatsDashboard } from "../src/stats-ui/StatsDashboard";
import type { Props } from "./stats.server";

export default function StatsPage({ document }: Props) {
  return <StatsDashboard document={document} />;
}
