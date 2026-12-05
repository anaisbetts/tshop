import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const stopScript = join(repoRoot, "scripts", "after-agent-stop.sh");
const stopTimeoutMs = 180_000;

export default function afterAgentStop(pi: ExtensionAPI) {
  pi.on("agent_settled", async (event, ctx) => {
    if (event.aborted) {
      return;
    }

    const result = await pi.exec("bash", [stopScript], {
      cwd: repoRoot,
      timeout: stopTimeoutMs,
    });
    if (result.code === 0 || !ctx.hasUI) {
      return;
    }

    const detail = result.stderr.trim() || result.stdout.trim() || `exit ${result.code}`;
    ctx.ui.notify(`Server fmt/typecheck failed: ${detail}`, "error");
  });
}
