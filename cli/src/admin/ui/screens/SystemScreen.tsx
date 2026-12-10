import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconKey, IconTrash } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RunGcResponse } from "@tshop/shared";
import { useState } from "react";
import { formatShortDate, getAdminClient } from "../api";

export function SystemScreen() {
  const queryClient = useQueryClient();
  const [normalUrlDraft, setNormalUrlDraft] = useState<string | null>(null);
  const [degradeUrlDraft, setDegradeUrlDraft] = useState<string | null>(null);
  const [degradeReason, setDegradeReason] = useState("");
  const [gcResult, setGcResult] = useState<RunGcResponse | null>(null);
  const [includeRevoked, setIncludeRevoked] = useState(false);

  const degradeQuery = useQuery({
    queryKey: ["degrade"],
    queryFn: () => getAdminClient().getDegradeSettings(),
  });

  const tokensQuery = useQuery({
    queryKey: ["cli-tokens", includeRevoked],
    queryFn: () => getAdminClient().listTokens({ includeRevoked }),
  });

  const normalUrl =
    normalUrlDraft ?? degradeQuery.data?.settings.normalApkBaseUrl ?? "";
  const degradeUrl =
    degradeUrlDraft ?? degradeQuery.data?.settings.degradeApkBaseUrl ?? "";

  const degradeMutation = useMutation({
    mutationFn: (nextMode: "normal" | "degrade") => {
      if (!degradeReason.trim()) {
        throw new Error("Provide an audit reason for changing degrade mode.");
      }
      return getAdminClient().updateDegradeSettings({
        mode: nextMode,
        normalApkBaseUrl: normalUrl.trim() || undefined,
        degradeApkBaseUrl: degradeUrl.trim() || undefined,
        reason: degradeReason.trim(),
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["degrade"] });
      setNormalUrlDraft(null);
      setDegradeUrlDraft(null);
      setDegradeReason("");
      notifications.show({
        title: "Degrade settings updated",
        message: `Mode is now ${res.settings.mode.toUpperCase()} (${res.activeApkBaseUrl}).`,
        color: res.settings.mode === "degrade" ? "orange" : "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Update failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const gcMutation = useMutation({
    mutationFn: (dryRun: boolean) => getAdminClient().runGc({ dryRun }),
    onSuccess: (res) => {
      setGcResult(res);
      const total = countGcItems(res);
      notifications.show({
        title: res.dryRun ? "GC Dry-Run Complete" : "GC Executed",
        message: res.dryRun
          ? `${total} item(s) eligible for cleanup.`
          : `Cleaned up ${total} item(s) across D1 and R2.`,
        color: "blue",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "GC failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const revokeTokenMutation = useMutation({
    mutationFn: (tokenId: string) => getAdminClient().revokeToken(tokenId),
    onSuccess: (_res, tokenId) => {
      void queryClient.invalidateQueries({ queryKey: ["cli-tokens"] });
      notifications.show({
        title: "Token revoked",
        message: `Revoked token ${tokenId}.`,
        color: "orange",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Revoke failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const currentMode = degradeQuery.data?.settings.mode ?? "normal";

  return (
    <Stack gap="lg">
      <div>
        <Title order={2}>Runtime &amp; Storage</Title>
        <Text size="sm" c="dimmed">
          APK download degrade lever, R2 APK garbage collection, and active CLI
          bearer tokens.
        </Text>
      </div>

      <Card withBorder p="md" radius="md">
        <Group justify="space-between" mb="sm">
          <div>
            <Title order={4}>APK Download Degrade Mode</Title>
            <Text size="xs" c="dimmed">
              Active APK Base URL:{" "}
              <code>{degradeQuery.data?.activeApkBaseUrl ?? "-"}</code>
            </Text>
          </div>
          <Badge size="lg" color={currentMode === "degrade" ? "red" : "green"}>
            {currentMode.toUpperCase()}
          </Badge>
        </Group>

        {currentMode === "degrade" ? (
          <Alert color="red" icon={<IconAlertTriangle size={16} />} mb="sm">
            Degrade mode is currently enabled. Run a catalog publish to
            propagate URL changes to clients.
          </Alert>
        ) : null}

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm" mb="sm">
          <TextInput
            label="Normal APK Base URL"
            value={normalUrl}
            onChange={(e) => setNormalUrlDraft(e.currentTarget.value)}
          />
          <TextInput
            label="Degrade Fallback APK Base URL"
            value={degradeUrl}
            onChange={(e) => setDegradeUrlDraft(e.currentTarget.value)}
          />
        </SimpleGrid>

        <Group align="flex-end" wrap="wrap">
          <TextInput
            label="Audit Reason"
            placeholder="Incident failover / incident resolved"
            value={degradeReason}
            onChange={(e) => setDegradeReason(e.currentTarget.value)}
            style={{ flex: 1, minWidth: 240 }}
          />
          <Button
            color="orange"
            variant={currentMode === "degrade" ? "filled" : "light"}
            loading={degradeMutation.isPending}
            onClick={() => degradeMutation.mutate("degrade")}
          >
            Enable Degrade Mode
          </Button>
          <Button
            color="green"
            variant={currentMode === "normal" ? "filled" : "light"}
            loading={degradeMutation.isPending}
            onClick={() => degradeMutation.mutate("normal")}
          >
            Return to Normal Mode
          </Button>
        </Group>
      </Card>

      <Card withBorder p="md" radius="md">
        <Group justify="space-between" mb="sm">
          <div>
            <Title order={4}>Release &amp; R2 Garbage Collection</Title>
            <Text size="xs" c="dimmed">
              Prune expired app/client releases (keeping the last 10), orphaned
              APKs &amp; artwork, stale catalogs, and old backups.
            </Text>
          </div>
          <Group>
            <Button
              variant="default"
              loading={gcMutation.isPending}
              onClick={() => gcMutation.mutate(true)}
            >
              Dry-Run GC
            </Button>
            <Button
              color="red"
              leftSection={<IconTrash size={15} />}
              loading={gcMutation.isPending}
              onClick={() => gcMutation.mutate(false)}
            >
              Execute GC
            </Button>
          </Group>
        </Group>

        {gcResult ? (
          <Stack gap="sm">
            <Text size="sm">
              {gcResult.dryRun
                ? `Dry-run found ${countGcItems(gcResult)} eligible item(s).`
                : `Cleaned up ${countGcItems(gcResult)} item(s).`}
            </Text>
            <Group gap="xs" wrap="wrap">
              <Badge variant="light">
                Variant APKs: {gcResult.candidates.length}
              </Badge>
              <Badge variant="light">
                Orphaned APKs: {(gcResult.orphanedApkKeys ?? []).length}
              </Badge>
              <Badge variant="light">
                App Releases: {(gcResult.prunedReleases ?? []).length}
              </Badge>
              <Badge variant="light">
                Client Releases: {(gcResult.prunedClientReleases ?? []).length}
              </Badge>
              <Badge variant="light">
                Catalogs: {(gcResult.prunedCatalogKeys ?? []).length}
              </Badge>
              <Badge variant="light">
                Backups: {(gcResult.prunedBackupKeys ?? []).length}
              </Badge>
              <Badge variant="light">
                Orphaned Assets: {(gcResult.orphanedAssetKeys ?? []).length}
              </Badge>
            </Group>
            {gcResult.candidates.length > 0 ? (
              <Table striped withTableBorder>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Package</Table.Th>
                    <Table.Th>Release</Table.Th>
                    <Table.Th>R2 Key</Table.Th>
                    <Table.Th>GC After</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {gcResult.candidates.map((c) => (
                    <Table.Tr key={`${c.releaseId}-${c.r2Key}`}>
                      <Table.Td>{c.packageName}</Table.Td>
                      <Table.Td>#{c.releaseId}</Table.Td>
                      <Table.Td>
                        <code>{c.r2Key}</code>
                      </Table.Td>
                      <Table.Td>{formatShortDate(c.r2GcAfter)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            ) : null}
            {(gcResult.prunedClientReleases ?? []).length > 0 ? (
              <Table striped withTableBorder>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Client Version</Table.Th>
                    <Table.Th>R2 Key</Table.Th>
                    <Table.Th>Released</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(gcResult.prunedClientReleases ?? []).map((c) => (
                    <Table.Tr key={c.id}>
                      <Table.Td>
                        v{c.versionName} ({c.versionCode})
                      </Table.Td>
                      <Table.Td>
                        <code>{c.r2Key}</code>
                      </Table.Td>
                      <Table.Td>{formatShortDate(c.releasedAt)}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            ) : null}
          </Stack>
        ) : null}
      </Card>

      <Card withBorder p="md" radius="md">
        <Group justify="space-between" mb="sm">
          <Group gap="xs">
            <IconKey size={18} />
            <Title order={4}>CLI Bearer Tokens</Title>
          </Group>
          <Switch
            label="Include revoked"
            checked={includeRevoked}
            onChange={(e) => setIncludeRevoked(e.currentTarget.checked)}
          />
        </Group>

        <Table.ScrollContainer minWidth={640}>
          <Table striped withTableBorder>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Token ID</Table.Th>
                <Table.Th>Actor</Table.Th>
                <Table.Th>Status</Table.Th>
                <Table.Th>Created</Table.Th>
                <Table.Th>Last Used</Table.Th>
                <Table.Th>Expires</Table.Th>
                <Table.Th>Actions</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(tokensQuery.data?.tokens ?? []).map((tok) => (
                <Table.Tr key={tok.id}>
                  <Table.Td>
                    <code>{tok.id}</code>
                  </Table.Td>
                  <Table.Td>{tok.actor}</Table.Td>
                  <Table.Td>
                    <Badge
                      color={
                        tok.status === "active"
                          ? "green"
                          : tok.status === "expired"
                            ? "yellow"
                            : "gray"
                      }
                      variant="light"
                    >
                      {tok.status}
                    </Badge>
                  </Table.Td>
                  <Table.Td>{formatShortDate(tok.createdAt)}</Table.Td>
                  <Table.Td>{formatShortDate(tok.lastUsedAt)}</Table.Td>
                  <Table.Td>{formatShortDate(tok.expiresAt)}</Table.Td>
                  <Table.Td>
                    {tok.status === "active" ? (
                      <Button
                        size="xs"
                        color="red"
                        variant="light"
                        loading={revokeTokenMutation.isPending}
                        onClick={() => revokeTokenMutation.mutate(tok.id)}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Card>
    </Stack>
  );
}

function countGcItems(res: RunGcResponse): number {
  return (
    res.candidates.length +
    (res.orphanedApkKeys ?? []).length +
    (res.prunedReleases ?? []).length +
    (res.prunedClientReleases ?? []).length +
    (res.prunedCatalogKeys ?? []).length +
    (res.prunedBackupKeys ?? []).length +
    (res.orphanedAssetKeys ?? []).length
  );
}
