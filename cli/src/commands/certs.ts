import { isValidSha256 } from "@tshop/shared";
import {
  CliUsageError,
  parseCommandArgs,
  parsePositiveIntegerValue,
  requirePositional,
  requireStringFlag,
} from "../args";
import type { CliContext } from "../args";
import { getHelpText } from "../help";
import { formatTable, printResult } from "../output";

export async function handleCerts(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const [subcommand, ...rest] = argv;
  if (!subcommand || subcommand === "--help" || subcommand === "-h") {
    ctx.output.stdout(getHelpText("apps certs"));
    return;
  }

  switch (subcommand) {
    case "list":
      await handleCertsList(ctx, rest);
      return;
    case "add":
      await handleCertsAdd(ctx, rest);
      return;
    case "revoke":
      await handleCertsRevoke(ctx, rest);
      return;
    default:
      throw new CliUsageError(
        `Unknown certs subcommand "${subcommand}". Run "tshop apps certs --help" for usage.`,
      );
  }
}

export function normalizeFingerprint(raw: string): string {
  const cleaned = raw.replaceAll(/[:\s-]/g, "").toLowerCase();
  if (!isValidSha256(cleaned)) {
    throw new CliUsageError(
      `Invalid SHA-256 certificate fingerprint "${raw}": expected 64 hex characters.`,
    );
  }
  return cleaned;
}

async function handleCertsList(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {});
  const packageName = requirePositional(parsed, 0, "package");
  const client = await ctx.getClient();
  const response = await client.listCerts(packageName);

  printResult(ctx.output, response, (res) => {
    if (res.certs.length === 0) {
      return `No signing certificates registered for ${packageName}.`;
    }
    return formatTable(
      ["ID", "ACTIVE", "LABEL", "SHA-256 FINGERPRINT", "ADDED BY"],
      res.certs.map((cert) => [
        String(cert.id),
        cert.active ? "yes" : "revoked",
        cert.label,
        cert.sha256Fingerprint,
        cert.addedBy,
      ]),
    );
  });
}

async function handleCertsAdd(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    label: { type: "string" },
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const fingerprint = normalizeFingerprint(
    requirePositional(parsed, 1, "sha256"),
  );
  const label = requireStringFlag(parsed, "label");
  const reason = requireStringFlag(parsed, "reason");

  const client = await ctx.getClient();
  const response = await client.addCert(packageName, {
    sha256Fingerprint: fingerprint,
    label,
    reason,
  });

  printResult(
    ctx.output,
    response,
    (res) =>
      `Added signing cert #${res.cert.id} (${res.cert.label}) for ${packageName}.`,
  );
}

async function handleCertsRevoke(
  ctx: CliContext,
  argv: ReadonlyArray<string>,
): Promise<void> {
  const parsed = parseCommandArgs(argv, {
    reason: { type: "string" },
  });
  const packageName = requirePositional(parsed, 0, "package");
  const certId = parsePositiveIntegerValue(
    requirePositional(parsed, 1, "cert-id"),
    "cert-id",
  );
  const reason = requireStringFlag(parsed, "reason");

  const client = await ctx.getClient();
  const response = await client.revokeCert(packageName, certId, { reason });

  printResult(
    ctx.output,
    response,
    (res) =>
      `Revoked signing cert #${res.cert.id} (${res.cert.label}) for ${packageName}.`,
  );
}
