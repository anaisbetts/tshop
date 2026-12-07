import {
  Badge,
  Button,
  Card,
  Code,
  CopyButton,
  Group,
  Loader,
  Modal,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import {
  IconBug,
  IconCheck,
  IconCopy,
  IconDownload,
  IconEye,
  IconRefresh,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CrashKind,
  CrashReportRecord,
  CrashReportSummary,
  LogcatSource,
} from "@tshop/shared";
import { useState } from "react";
import { formatBytesUi, formatShortDate, getAdminClient } from "../api";

const PAGE_LIMIT = 30;

export function CrashReportsScreen() {
  const queryClient = useQueryClient();
  const [kindFilter, setKindFilter] = useState<CrashKind | null>(null);
  const [channelFilter, setChannelFilter] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [cursor, setCursor] = useState<number | undefined>(undefined);
  const [accumulated, setAccumulated] = useState<Array<CrashReportSummary>>([]);

  const trimmedSearch = searchInput.trim();

  const listQuery = useQuery({
    queryKey: [
      "crash-reports",
      kindFilter,
      channelFilter,
      trimmedSearch,
      cursor,
    ],
    queryFn: () =>
      getAdminClient().listCrashReports({
        crashKind: kindFilter ?? undefined,
        channel: channelFilter ?? undefined,
        search: trimmedSearch.length > 0 ? trimmedSearch : undefined,
        limit: PAGE_LIMIT,
        cursor,
      }),
  });

  const detailQuery = useQuery({
    queryKey: ["crash-report", selectedId],
    queryFn: () => getAdminClient().getCrashReport(selectedId ?? 0),
    enabled: selectedId !== null,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => getAdminClient().deleteCrashReport(id),
    onSuccess: (_res, id) => {
      if (selectedId === id) {
        setSelectedId(null);
      }
      setCursor(undefined);
      setAccumulated([]);
      void queryClient.invalidateQueries({ queryKey: ["crash-reports"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      notifications.show({
        title: "Crash report deleted",
        message: `Deleted crash report #${id}.`,
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Delete failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const rows =
    cursor === undefined
      ? (listQuery.data?.crashReports ?? [])
      : [...accumulated, ...(listQuery.data?.crashReports ?? [])];
  const totalCount = listQuery.data?.totalCount ?? rows.length;

  const resetPagination = (): void => {
    setCursor(undefined);
    setAccumulated([]);
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center" wrap="wrap">
        <div>
          <Group gap="xs">
            <Title order={2}>Crash Reports</Title>
            <Badge variant="light" color="red" size="md">
              {totalCount}
            </Badge>
          </Group>
          <Text size="sm" c="dimmed">
            Voluntary crash reports submitted by users, with AYN Thor root
            logcat capture.
          </Text>
        </div>
        <Button
          variant="default"
          leftSection={<IconRefresh size={16} />}
          loading={listQuery.isFetching}
          onClick={() => {
            resetPagination();
            void listQuery.refetch();
          }}
        >
          Refresh
        </Button>
      </Group>

      <Group gap="sm" wrap="wrap">
        <TextInput
          placeholder="Search error, device, or package…"
          leftSection={<IconSearch size={15} />}
          value={searchInput}
          onChange={(event) => {
            setSearchInput(event.currentTarget.value);
            resetPagination();
          }}
          style={{ flex: 1, minWidth: 220 }}
        />
        <Select
          placeholder="Crash kind"
          clearable
          value={kindFilter}
          onChange={(val) => {
            setKindFilter(parseCrashKind(val));
            resetPagination();
          }}
          data={[
            { label: "Flutter", value: "flutter" },
            { label: "Dart", value: "dart" },
            { label: "Android native", value: "android" },
            { label: "Unknown", value: "unknown" },
          ]}
          w={160}
        />
        <Select
          placeholder="Channel"
          clearable
          value={channelFilter}
          onChange={(val) => {
            setChannelFilter(val);
            resetPagination();
          }}
          data={[
            { label: "Release", value: "release" },
            { label: "Staging", value: "staging" },
            { label: "Dev", value: "dev" },
          ]}
          w={140}
        />
      </Group>

      {rows.length === 0 ? (
        <Card withBorder p="xl">
          <Stack align="center" gap="xs">
            <IconBug size={28} opacity={0.45} />
            <Text c="dimmed" ta="center">
              {listQuery.isLoading
                ? "Loading crash reports…"
                : "No crash reports match the current filters."}
            </Text>
          </Stack>
        </Card>
      ) : (
        <Stack gap="xs">
          {rows.map((report) => (
            <Card key={report.id} withBorder p="md" radius="md">
              <Group justify="space-between" align="flex-start" wrap="wrap">
                <Stack gap={4} style={{ flex: 1, minWidth: 260 }}>
                  <Group gap="xs" wrap="wrap">
                    <Badge color={crashKindColor(report.crashKind)}>
                      {report.crashKind}
                    </Badge>
                    <Badge
                      variant="light"
                      color={logcatSourceColor(report.logcatSource)}
                    >
                      {logcatSourceLabel(report.logcatSource)}
                    </Badge>
                    {report.channel ? (
                      <Badge variant="outline">{report.channel}</Badge>
                    ) : null}
                    {report.appVersionName || report.appVersionCode ? (
                      <Badge variant="dot" color="gray">
                        {formatAppVersion(
                          report.appVersionName,
                          report.appVersionCode,
                        )}
                      </Badge>
                    ) : null}
                  </Group>
                  <Text
                    fw={600}
                    size="sm"
                    style={{ wordBreak: "break-word" }}
                    lineClamp={2}
                  >
                    {report.errorSummary}
                  </Text>
                  <Text size="xs" c="dimmed">
                    #{report.id} · {formatDeviceLabel(report)}
                    {report.androidSdkInt !== null
                      ? ` · SDK ${report.androidSdkInt}`
                      : ""}
                    {report.hasLogcat
                      ? ` · logcat ${formatBytesUi(report.logcatBytes)}`
                      : ""}
                    {" · "}
                    {formatShortDate(report.createdAt)}
                  </Text>
                </Stack>
                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconEye size={14} />}
                    onClick={() => setSelectedId(report.id)}
                  >
                    Inspect
                  </Button>
                  <Button
                    size="xs"
                    variant="subtle"
                    color="red"
                    leftSection={<IconTrash size={14} />}
                    loading={
                      deleteMutation.isPending &&
                      deleteMutation.variables === report.id
                    }
                    onClick={() => deleteMutation.mutate(report.id)}
                  >
                    Delete
                  </Button>
                </Group>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      {listQuery.data?.nextCursor !== null &&
      listQuery.data?.nextCursor !== undefined ? (
        <Group justify="center">
          <Button
            variant="subtle"
            size="xs"
            onClick={() => {
              setAccumulated(rows);
              setCursor(listQuery.data?.nextCursor ?? undefined);
            }}
          >
            Load more crash reports
          </Button>
        </Group>
      ) : null}

      <CrashDetailModal
        opened={selectedId !== null}
        crashId={selectedId}
        loading={detailQuery.isLoading}
        error={detailQuery.error}
        report={detailQuery.data?.crashReport ?? null}
        deleting={deleteMutation.isPending}
        onClose={() => setSelectedId(null)}
        onDelete={(id) => deleteMutation.mutate(id)}
      />
    </Stack>
  );
}

function CrashDetailModal({
  opened,
  crashId,
  loading,
  error,
  report,
  deleting,
  onClose,
  onDelete,
}: {
  opened: boolean;
  crashId: number | null;
  loading: boolean;
  error: Error | null;
  report: CrashReportRecord | null;
  deleting: boolean;
  onClose: () => void;
  onDelete: (id: number) => void;
}) {
  const [logcatFilter, setLogcatFilter] = useState("");

  const filteredLogcat = filterLogcatLines(report?.logcat ?? "", logcatFilter);

  return (
    <Modal
      opened={opened}
      onClose={() => {
        setLogcatFilter("");
        onClose();
      }}
      title={
        <Group gap="xs">
          <Text fw={700}>Crash Report #{crashId ?? ""}</Text>
          {report ? (
            <Badge color={crashKindColor(report.crashKind)}>
              {report.crashKind}
            </Badge>
          ) : null}
          {report ? (
            <Badge
              variant="light"
              color={logcatSourceColor(report.logcatSource)}
            >
              {logcatSourceLabel(report.logcatSource)}
            </Badge>
          ) : null}
        </Group>
      }
      size="90%"
    >
      {loading ? (
        <Group justify="center" p="xl">
          <Loader />
        </Group>
      ) : error ? (
        <Text c="red" size="sm">
          Failed to load crash report: {error.message}
        </Text>
      ) : report ? (
        <Stack gap="md">
          <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }} spacing="xs">
            <MetaItem
              label="Occurred"
              value={formatShortDate(report.occurredAt)}
            />
            <MetaItem
              label="Received"
              value={formatShortDate(report.createdAt)}
            />
            <MetaItem
              label="App Version"
              value={formatAppVersion(
                report.appVersionName,
                report.appVersionCode,
              )}
            />
            <MetaItem label="Channel" value={report.channel ?? "—"} />
            <MetaItem label="Package" value={report.appPackageName ?? "—"} />
            <MetaItem label="Device" value={formatDeviceLabel(report)} />
            <MetaItem
              label="Platform / SDK"
              value={
                report.androidSdkInt !== null
                  ? `${report.platform} (API ${report.androidSdkInt})`
                  : report.platform
              }
            />
            <MetaItem
              label="AYN Root Bridge"
              value={
                report.hasPServiceBridge ? "Available (uid=0)" : "Not available"
              }
            />
          </SimpleGrid>

          <div>
            <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb={4}>
              Error Message
            </Text>
            <Code
              block
              style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}
            >
              {report.errorMessage}
            </Code>
          </div>

          <Tabs defaultValue={report.hasLogcat ? "logcat" : "stack"}>
            <Tabs.List>
              <Tabs.Tab value="logcat">
                Logcat{" "}
                {report.hasLogcat
                  ? `(${formatBytesUi(report.logcatBytes)})`
                  : "(empty)"}
              </Tabs.Tab>
              <Tabs.Tab value="stack">
                Stack Trace {report.hasStackTrace ? "" : "(empty)"}
              </Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="logcat" pt="sm">
              {report.logcat ? (
                <Stack gap="xs">
                  <Group justify="space-between" wrap="wrap">
                    <TextInput
                      size="xs"
                      placeholder="Filter logcat lines…"
                      leftSection={<IconSearch size={13} />}
                      value={logcatFilter}
                      onChange={(event) =>
                        setLogcatFilter(event.currentTarget.value)
                      }
                      style={{ flex: 1, minWidth: 200 }}
                    />
                    <Group gap="xs">
                      <CopyButton value={filteredLogcat}>
                        {({ copied, copy }) => (
                          <Button
                            size="xs"
                            variant="default"
                            leftSection={
                              copied ? (
                                <IconCheck size={13} />
                              ) : (
                                <IconCopy size={13} />
                              )
                            }
                            onClick={copy}
                          >
                            {copied ? "Copied" : "Copy"}
                          </Button>
                        )}
                      </CopyButton>
                      <Button
                        size="xs"
                        variant="default"
                        leftSection={<IconDownload size={13} />}
                        onClick={() =>
                          downloadTextFile(
                            `tshop-crash-${report.id}-logcat.log`,
                            report.logcat ?? "",
                          )
                        }
                      >
                        Download .log
                      </Button>
                    </Group>
                  </Group>
                  <ScrollArea h={360} type="auto">
                    <Code block style={{ fontSize: 12 }}>
                      {filteredLogcat || "(no lines match filter)"}
                    </Code>
                  </ScrollArea>
                </Stack>
              ) : (
                <Text size="sm" c="dimmed" py="md">
                  No logcat output was captured for this crash.
                </Text>
              )}
            </Tabs.Panel>

            <Tabs.Panel value="stack" pt="sm">
              {report.stackTrace ? (
                <Stack gap="xs">
                  <Group justify="flex-end">
                    <CopyButton value={report.stackTrace}>
                      {({ copied, copy }) => (
                        <Button
                          size="xs"
                          variant="default"
                          leftSection={
                            copied ? (
                              <IconCheck size={13} />
                            ) : (
                              <IconCopy size={13} />
                            )
                          }
                          onClick={copy}
                        >
                          {copied ? "Copied" : "Copy"}
                        </Button>
                      )}
                    </CopyButton>
                  </Group>
                  <ScrollArea h={360} type="auto">
                    <Code block style={{ fontSize: 12 }}>
                      {report.stackTrace}
                    </Code>
                  </ScrollArea>
                </Stack>
              ) : (
                <Text size="sm" c="dimmed" py="md">
                  No stack trace was attached to this crash.
                </Text>
              )}
            </Tabs.Panel>
          </Tabs>

          <Group justify="space-between" pt="xs">
            <Text size="xs" c="dimmed">
              ABIs:{" "}
              {report.supportedAbis.length > 0
                ? report.supportedAbis.join(", ")
                : "—"}
              {report.deviceBoard ? ` · Board: ${report.deviceBoard}` : ""}
            </Text>
            <Button
              size="xs"
              color="red"
              variant="light"
              leftSection={<IconTrash size={14} />}
              loading={deleting}
              onClick={() => onDelete(report.id)}
            >
              Delete Crash Report
            </Button>
          </Group>
        </Stack>
      ) : null}
    </Modal>
  );
}

function MetaItem({ label, value }: { label: string; value: string }) {
  return (
    <Card withBorder padding="xs" radius="sm">
      <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
        {label}
      </Text>
      <Text size="xs" fw={600} style={{ wordBreak: "break-word" }}>
        {value}
      </Text>
    </Card>
  );
}

function crashKindColor(kind: CrashKind): string {
  switch (kind) {
    case "android":
      return "red";
    case "flutter":
      return "cyan";
    case "dart":
      return "indigo";
    case "unknown":
      return "gray";
    default: {
      const exhaustive: never = kind;
      return String(exhaustive);
    }
  }
}

function logcatSourceColor(source: LogcatSource): string {
  switch (source) {
    case "pservice_root":
      return "green";
    case "app_logcat":
      return "blue";
    case "talker":
      return "gray";
    case "none":
      return "gray";
    default: {
      const exhaustive: never = source;
      return String(exhaustive);
    }
  }
}

function logcatSourceLabel(source: LogcatSource): string {
  switch (source) {
    case "pservice_root":
      return "AYN Thor root logcat";
    case "app_logcat":
      return "App logcat";
    case "talker":
      return "App log buffer";
    case "none":
      return "No logcat";
    default: {
      const exhaustive: never = source;
      return String(exhaustive);
    }
  }
}

function parseCrashKind(value: string | null): CrashKind | null {
  switch (value) {
    case "flutter":
    case "dart":
    case "android":
    case "unknown":
      return value;
    default:
      return null;
  }
}

function formatAppVersion(
  versionName: string | null,
  versionCode: number | null,
): string {
  if (versionName && versionCode !== null) {
    return `${versionName} (${versionCode})`;
  }
  if (versionName) {
    return versionName;
  }
  if (versionCode !== null) {
    return `build ${versionCode}`;
  }
  return "—";
}

function formatDeviceLabel(report: CrashReportSummary): string {
  const parts = [report.deviceManufacturer, report.deviceModel].filter(
    (part): part is string => Boolean(part && part.trim().length > 0),
  );
  if (parts.length === 0) {
    return report.platform;
  }
  return parts.join(" ");
}

function filterLogcatLines(logcat: string, query: string): string {
  const trimmed = query.trim().toLowerCase();
  if (trimmed.length === 0) {
    return logcat;
  }
  return logcat
    .split(/\r?\n/)
    .filter((line) => line.toLowerCase().includes(trimmed))
    .join("\n");
}

function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
