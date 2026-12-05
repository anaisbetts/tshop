import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "server");
const stopTimeoutMs = 180_000;

export default function afterAgentStop(pi: ExtensionAPI) {
  pi.on("agent_settled", async (event, ctx) => {
    if (event.aborted) {
      return;
    }

    const fmt = await pi.exec("bun", ["fmt"], { cwd: serverRoot, timeout: stopTimeoutMs });
    if (fmt.code !== 0) {
      notifyFailure(ctx, fmt);
      return;
    }

    const typecheck = await pi.exec("bun", ["typecheck"], {
      cwd: serverRoot,
      timeout: stopTimeoutMs,
    });
    if (typecheck.code !== 0) {
      notifyFailure(ctx, typecheck);
    }
  });
}

function notifyFailure(
  ctx: { hasUI: boolean; ui: { notify: (message: string, kind: "error") => void } },
  result: { code: number; stderr: string; stdout: string },
) {
  if (!ctx.hasUI) {
    return;
  }

  const detail = result.stderr.trim() || result.stdout.trim() || `exit ${result.code}`;
  ctx.ui.notify(`Server fmt/typecheck failed: ${detail}`, "error");
}
