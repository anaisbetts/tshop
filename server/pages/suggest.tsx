import "../src/suggest-ui/suggest.css";
import { SuggestAppPageView } from "../src/suggest-ui/SuggestAppPageView";
import type { Props } from "./suggest.server";

export default function SuggestPage({ submitted = false }: Partial<Props>) {
  return <SuggestAppPageView initialSubmitted={submitted} />;
}
