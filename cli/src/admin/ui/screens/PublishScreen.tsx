import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Group,
  Modal,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconAlertTriangle,
  IconCheck,
  IconCloudUpload,
  IconRefresh,
  IconX,
} from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PublishHistoryRecord } from "@tshop/shared";
import { useMemo, useState } from "react";
import type { Mode } from "../../../../../design/src/tshop/Chrome";
import type { PublishTarget } from "../../../commands/publish";
import type { LocalSessionInfo } from "../../server";
import {
  fetchPublishPreflight,
  formatShortDate,
  getAdminClient,
  localArtUrl,
  startPublishRunTask,
} from "../api";
import { TaskProgressModal } from "../components/TaskProgressModal";
import { BrowseShelfPreview } from "../preview-adapter";
import { navigateTo } from "../router";

export function PublishScreen({ session }: { session: LocalSessionInfo }) {
  const queryClient = useQueryClient();
  const [allowEntryDrop, setAllowEntryDrop] = useState(false);
  const [includeBackup, setIncludeBackup] = useState(true);
  const [target, setTarget] = useState<PublishTarget>(
    session.environment === "dev" ? "admin-r2" : "pages",
  );
  const [previewMode, setPreviewMode] = useState<Mode>("day");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [historyCursor, setHistoryCursor] = useState<number | undefined>(
    undefined,
  );
  const [historyPages, setHistoryPages] = useState<Array<PublishHistoryRecord>>(
    [],
  );

  const preflightQuery = useQuery({
    queryKey: ["publish-preflight", allowEntryDrop],
    queryFn: () => fetchPublishPreflight(allowEntryDrop),
  });

  const historyQuery = useQuery({
    queryKey: ["publish-history", historyCursor],
    queryFn: () =>
      getAdminClient().listPublishHistory({
        limit: 20,
        cursor: historyCursor,
      }),
  });

  const publishMutation = useMutation({
    mutationFn: () =>
      startPublishRunTask({
        target,
        backup: includeBackup,
        allowEntryDrop,
      }),
    onSuccess: (res) => {
      setConfirmOpen(false);
      setActiveTaskId(res.taskId);
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Failed to start publish",
        message: error.message,
        color: "red",
      });
    },
  });

  const preflight = preflightQuery.data;
  const shelfFrames = useMemo(() => {
    return (preflight?.shelves ?? []).map((shelf) => ({
      id: shelf.categoryId,
      label: shelf.categoryName,
      entries: shelf.entries.map((entry) => ({
        id: entry.packageName,
        name: entry.name,
        backdropColors: entry.backdropColors,
        backdropAngle: entry.backdropAngle,
        iconScale: entry.iconScale,
        iconUrl: entry.iconUrl
          ? localArtUrl(entry.iconUrl.replace(/^\/art\//, ""))
          : null,
      })),
    }));
  }, [preflight?.shelves]);

  const allHistory =
    historyCursor === undefined
      ? (historyQuery.data?.history ?? [])
      : [...historyPages, ...(historyQuery.data?.history ?? [])];

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="center">
        <div>
          <Title order={2}>Publish &amp; Layout</Title>
          <Text size="sm" c="dimmed">
            Run 6-invariant preflight, inspect computed browse shelves, and sign{" "}
            pointer.json via{" "}
            {session.environment === "dev"
              ? "built-in dev key"
              : session.hasKeyFileOverride
                ? "configured --key-file"
                : "1Password CLI (--op)"}
            .
          </Text>
        </div>
        <Group>
          <Button
            variant="default"
            leftSection={<IconRefresh size={16} />}
            loading={preflightQuery.isFetching}
            onClick={() => void preflightQuery.refetch()}
          >
            Re-run Preflight
          </Button>
          <Button
            color={session.environment === "prod" ? "red" : "blue"}
            leftSection={<IconCloudUpload size={16} />}
            disabled={!preflight?.ok}
            onClick={() => setConfirmOpen(true)}
          >
            Publish to {session.environment.toUpperCase()}…
          </Button>
        </Group>
      </Group>

      {preflightQuery.error ? (
        <Alert color="red" title="Preflight failed">
          {preflightQuery.error.message}
        </Alert>
      ) : null}

      {preflight ? (
        <>
          <SimpleGrid cols={{ base: 1, sm: 4 }} spacing="md">
            <Card withBorder p="md">
              <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
                Preflight Status
              </Text>
              <Badge
                mt="xs"
                size="lg"
                color={preflight.ok ? "green" : "red"}
                leftSection={
                  preflight.ok ? <IconCheck size={14} /> : <IconX size={14} />
                }
              >
                {preflight.ok ? "All 6 Invariants Pass" : "Blocked"}
              </Badge>
            </Card>

            <Card withBorder p="md">
              <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
                Published Entries
              </Text>
              <Group gap="xs" mt="xs" align="baseline">
                <Text fz={24} fw={700}>
                  {preflight.entryCount}
                </Text>
                {preflight.entryDelta !== null ? (
                  <Badge
                    color={preflight.entryDelta >= 0 ? "green" : "orange"}
                    variant="light"
                  >
                    {preflight.entryDelta >= 0 ? "+" : ""}
                    {preflight.entryDelta} vs last
                  </Badge>
                ) : null}
              </Group>
            </Card>

            <Card withBorder p="md">
              <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
                Verified R2 APKs
              </Text>
              <Text fz={24} fw={700} mt="xs">
                {preflight.verifiedApkCount - preflight.missingApkCount} /{" "}
                {preflight.verifiedApkCount}
              </Text>
            </Card>

            <Card withBorder p="md">
              <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
                Anomaly Clamps
              </Text>
              <Text fz={24} fw={700} mt="xs">
                {preflight.anomalyCount}
              </Text>
            </Card>
          </SimpleGrid>

          <Card withBorder p="md">
            <Group justify="space-between" mb="sm">
              <Title order={4}>6 Hard Publish Invariants</Title>
              <Checkbox
                label="Allow entry drop (>10% & >=2)"
                checked={allowEntryDrop}
                onChange={(e) => setAllowEntryDrop(e.currentTarget.checked)}
              />
            </Group>
            <Stack gap="xs">
              {preflight.invariants.map((inv) => (
                <Group key={inv.id} justify="space-between" align="flex-start">
                  <Group gap="sm">
                    <ThemeIcon
                      size="sm"
                      radius="xl"
                      color={inv.ok ? "green" : "red"}
                    >
                      {inv.ok ? <IconCheck size={12} /> : <IconX size={12} />}
                    </ThemeIcon>
                    <div>
                      <Text size="sm" fw={600}>
                        {inv.label}
                      </Text>
                      {inv.violations.map((v, i) => (
                        <Text key={i} size="xs" c="red">
                          {v.packageName ? `${v.packageName}: ` : ""}
                          {v.message}
                        </Text>
                      ))}
                    </div>
                  </Group>
                  <Badge color={inv.ok ? "green" : "red"} variant="light">
                    {inv.ok ? "pass" : `${inv.violations.length} error(s)`}
                  </Badge>
                </Group>
              ))}
            </Stack>
          </Card>

          <Card withBorder p="md">
            <Group justify="space-between" mb="sm">
              <div>
                <Title order={4}>Computed Browse Shelves</Title>
                <Text size="xs" c="dimmed">
                  Live preview of the exact catalog order that will ship (EWMA
                  ranking + editorial pins). Click any tile to edit.
                </Text>
              </div>
              <SegmentedControl
                value={previewMode}
                onChange={(val) =>
                  setPreviewMode(val === "night" ? "night" : "day")
                }
                data={[
                  { label: "Day", value: "day" },
                  { label: "Night", value: "night" },
                ]}
              />
            </Group>
            <BrowseShelfPreview
              frames={shelfFrames}
              mode={previewMode}
              onOpenApp={(pkg) =>
                navigateTo(`/apps/${encodeURIComponent(pkg)}`)
              }
            />
          </Card>
        </>
      ) : null}

      <Card withBorder p="md">
        <Title order={4} mb="sm">
          Publish History
        </Title>
        <Table striped withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>ID</Table.Th>
              <Table.Th>Generated At</Table.Th>
              <Table.Th>Entries</Table.Th>
              <Table.Th>Trigger</Table.Th>
              <Table.Th>Key ID</Table.Th>
              <Table.Th>Catalog SHA-256</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {allHistory.map((row) => (
              <Table.Tr key={row.id}>
                <Table.Td>#{row.id}</Table.Td>
                <Table.Td>{formatShortDate(row.generatedAt)}</Table.Td>
                <Table.Td>{row.entryCount}</Table.Td>
                <Table.Td>
                  <Badge variant="light">{row.trigger}</Badge>
                </Table.Td>
                <Table.Td>{row.keyId}</Table.Td>
                <Table.Td>
                  <code>{row.catalogSha256.slice(0, 14)}</code>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        {historyQuery.data?.nextCursor !== null &&
        historyQuery.data?.nextCursor !== undefined ? (
          <Group justify="center" mt="sm">
            <Button
              variant="subtle"
              size="xs"
              onClick={() => {
                setHistoryPages(allHistory);
                setHistoryCursor(historyQuery.data?.nextCursor ?? undefined);
              }}
            >
              Load older receipts
            </Button>
          </Group>
        ) : null}
      </Card>

      <Modal
        opened={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={`Confirm Catalog Publish (${session.environment.toUpperCase()})`}
      >
        <Stack gap="sm">
          {session.environment === "prod" ? (
            <Alert color="red" icon={<IconAlertTriangle size={18} />}>
              You are publishing to <strong>PRODUCTION</strong> (
              {session.targetUrl}). Signing will trigger a 1Password approval
              prompt.
            </Alert>
          ) : null}

          <Select
            label="Deploy Target"
            value={target}
            onChange={(val) =>
              setTarget(val === "pages" ? "pages" : "admin-r2")
            }
            data={[
              {
                label: "Admin R2 (Unified Worker / Dev & Staging)",
                value: "admin-r2",
              },
              { label: "Cloudflare Pages (Production)", value: "pages" },
            ]}
          />

          <Checkbox
            label="Upload canonical JSON + SQL D1 backup snapshot to R2"
            checked={includeBackup}
            onChange={(e) => setIncludeBackup(e.currentTarget.checked)}
          />

          <Group justify="flex-end" mt="md">
            <Button variant="default" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              color={session.environment === "prod" ? "red" : "blue"}
              loading={publishMutation.isPending}
              onClick={() => publishMutation.mutate()}
            >
              Sign &amp; Publish Now
            </Button>
          </Group>
        </Stack>
      </Modal>

      <TaskProgressModal
        taskId={activeTaskId}
        title="Catalog Publish"
        onClose={() => setActiveTaskId(null)}
        onComplete={() => {
          void queryClient.invalidateQueries({ queryKey: ["publish-history"] });
          void queryClient.invalidateQueries({
            queryKey: ["publish-preflight"],
          });
          void queryClient.invalidateQueries({ queryKey: ["overview"] });
        }}
      />
    </Stack>
  );
}
