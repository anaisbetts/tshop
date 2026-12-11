import {
  Alert,
  Badge,
  Box,
  Button,
  Drawer,
  Group,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconEye, IconPlus, IconSearch, IconTag } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import type {
  AdminApp,
  AppStatus,
  BulkSearchTagsItem,
  BulkUpdateSearchTagsResponse,
  JsonObject,
  RehostMode,
  SearchTagUpdateMode,
} from "@tshop/shared";
import { useMemo, useState } from "react";
import type { Mode } from "../../../../../design/src/tshop/Chrome";
import { formatShortDate, getAdminClient, localArtUrl } from "../api";
import { DataTable } from "../components/DataTable";
import { BrowseShelfPreview, buildBackdropCss } from "../preview-adapter";
import { navigateTo } from "../router";

const BACKFILL_EXAMPLE_JSON = JSON.stringify(
  {
    "org.dolphinemu.dolphinemu": ["gamecube", "gcn", "wii", "nintendo"],
  },
  null,
  2,
);

interface ParsedBackfillPayload {
  mode: SearchTagUpdateMode;
  items: Array<BulkSearchTagsItem>;
}

export function AppsScreen() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<AppStatus | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [modeFilter, setModeFilter] = useState<RehostMode | null>(null);
  const [needsAttention, setNeedsAttention] = useState(false);
  const [previewOpened, setPreviewOpened] = useState(false);
  const [previewMode, setPreviewMode] = useState<Mode>("day");
  const [backfillOpened, setBackfillOpened] = useState(false);

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => getAdminClient().listCategories(),
  });

  const appsQuery = useQuery({
    queryKey: [
      "apps",
      {
        status: statusFilter ?? undefined,
        category: categoryFilter || undefined,
        rehostMode: modeFilter ?? undefined,
        needsAttention,
        includeSummary: true,
      },
    ],
    queryFn: () =>
      getAdminClient().listApps({
        status: statusFilter ?? undefined,
        category: categoryFilter || undefined,
        rehostMode: modeFilter ?? undefined,
        needsAttention,
        includeSummary: true,
      }),
  });

  const summaries = appsQuery.data?.summaries;

  const filteredApps = useMemo(() => {
    const apps = appsQuery.data?.apps ?? [];
    const q = search.trim().toLowerCase();
    if (!q) {
      return apps;
    }
    return apps.filter(
      (app) =>
        app.name.en.toLowerCase().includes(q) ||
        app.packageName.toLowerCase().includes(q) ||
        app.slug.toLowerCase().includes(q) ||
        app.publisher.toLowerCase().includes(q) ||
        app.searchTags.some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [appsQuery.data?.apps, search]);

  const previewFrames = useMemo(() => {
    const categories = categoriesQuery.data?.categories ?? [];
    const apps = filteredApps;
    return categories
      .map((cat) => ({
        id: cat.id,
        label: cat.name.en,
        entries: apps
          .filter((app) => app.primaryCategory === cat.id)
          .map((app) => {
            const iconSha = summaries?.[app.packageName]?.iconWebpSha256;
            return {
              id: app.packageName,
              name: app.name.en,
              backdropColors: app.backdropColors,
              backdropAngle: app.backdropAngle,
              iconScale: app.iconScale,
              iconUrl: iconSha ? localArtUrl(`${iconSha}.webp`) : null,
            };
          }),
      }))
      .filter((frame) => frame.entries.length > 0);
  }, [categoriesQuery.data?.categories, filteredApps, summaries]);

  const columns = useMemo<Array<ColumnDef<AdminApp>>>(
    () => [
      {
        id: "tile",
        header: "App",
        accessorFn: (row) => row.name.en,
        cell: ({ row }) => {
          const app = row.original;
          const iconSha = summaries?.[app.packageName]?.iconWebpSha256;
          return (
            <Group gap="sm" wrap="nowrap">
              <Box
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 8,
                  background: buildBackdropCss(
                    app.backdropColors,
                    app.backdropAngle,
                  ),
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                  flexShrink: 0,
                }}
              >
                {iconSha ? (
                  <img
                    src={localArtUrl(`${iconSha}.webp`)}
                    alt=""
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "contain",
                      transform: `scale(${app.iconScale})`,
                    }}
                  />
                ) : (
                  <Text size="xs" c="white" fw={700}>
                    ?
                  </Text>
                )}
              </Box>
              <div>
                <Text fw={600} size="sm">
                  {app.name.en}
                </Text>
                <Text size="xs" c="dimmed">
                  {app.packageName}
                </Text>
              </div>
            </Group>
          );
        },
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => {
          const s = row.original.status;
          return (
            <Badge
              color={
                s === "published" ? "green" : s === "draft" ? "gray" : "orange"
              }
              variant="light"
            >
              {s}
            </Badge>
          );
        },
      },
      {
        accessorKey: "primaryCategory",
        header: "Category",
      },
      {
        accessorKey: "rehostMode",
        header: "Mode",
        cell: ({ row }) => (
          <Badge
            variant="outline"
            color={row.original.rehostMode === "rehost" ? "blue" : "violet"}
          >
            {row.original.rehostMode}
          </Badge>
        ),
      },
      {
        id: "release",
        header: "Approved / Queue",
        cell: ({ row }) => {
          const summary = summaries?.[row.original.packageName];
          const approvedVersion = summary?.approvedRelease?.versionName;
          const quarantinedCount = summary?.quarantinedCount ?? 0;
          return (
            <Group gap={6}>
              {approvedVersion ? (
                <Badge variant="light" color="teal">
                  v{approvedVersion}
                </Badge>
              ) : (
                <Text size="xs" c="dimmed">
                  None
                </Text>
              )}
              {quarantinedCount > 0 ? (
                <Badge color="red" size="xs">
                  {quarantinedCount} Q
                </Badge>
              ) : null}
            </Group>
          );
        },
      },
      {
        accessorKey: "githubStars",
        header: "GH Stars",
        cell: ({ row }) => (
          <Text
            size="sm"
            c={row.original.githubStars === null ? "dimmed" : undefined}
          >
            {row.original.githubStars === null
              ? "-"
              : row.original.githubStars.toLocaleString("en-US")}
          </Text>
        ),
      },
      {
        accessorKey: "seedRank",
        header: "Rank / Pin",
        cell: ({ row }) => (
          <Text size="sm">
            #{row.original.seedRank}
            {row.original.editorialPin !== null
              ? ` (pin ${row.original.editorialPin})`
              : ""}
          </Text>
        ),
      },
      {
        accessorKey: "updatedAt",
        header: "Updated",
        cell: ({ row }) => (
          <Text size="xs" c="dimmed">
            {formatShortDate(row.original.updatedAt)}
          </Text>
        ),
      },
    ],
    [summaries],
  );

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        <div>
          <Title order={2}>Apps</Title>
          <Text size="sm" c="dimmed">
            {filteredApps.length} app(s) matching filters
          </Text>
        </div>
        <Group>
          <Button
            variant="default"
            leftSection={<IconTag size={16} />}
            onClick={() => setBackfillOpened(true)}
          >
            Backfill Keywords
          </Button>
          <Button
            variant="default"
            leftSection={<IconEye size={16} />}
            onClick={() => setPreviewOpened(true)}
          >
            Browse Grid Preview
          </Button>
          <Button
            leftSection={<IconPlus size={16} />}
            onClick={() => navigateTo("/apps/new")}
          >
            New App
          </Button>
        </Group>
      </Group>

      <Group gap="sm" wrap="wrap">
        <TextInput
          placeholder="Search name, package, publisher, keywords…"
          leftSection={<IconSearch size={15} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          style={{ flex: 1, minWidth: 220 }}
        />
        <Select
          placeholder="Status"
          clearable
          value={statusFilter}
          onChange={(val) => setStatusFilter(parseAppStatus(val))}
          data={[
            { label: "Published", value: "published" },
            { label: "Draft", value: "draft" },
            { label: "Delisted", value: "delisted" },
          ]}
          w={140}
        />
        <Select
          placeholder="Category"
          clearable
          value={categoryFilter || null}
          onChange={(val) => setCategoryFilter(val ?? "")}
          data={(categoriesQuery.data?.categories ?? []).map((c) => ({
            label: c.name.en,
            value: c.id,
          }))}
          w={160}
        />
        <Select
          placeholder="Mode"
          clearable
          value={modeFilter}
          onChange={(val) => setModeFilter(parseRehostMode(val))}
          data={[
            { label: "Rehost APK", value: "rehost" },
            { label: "Landing Page", value: "landing" },
          ]}
          w={150}
        />
        <Switch
          label="Needs attention"
          checked={needsAttention}
          onChange={(e) => setNeedsAttention(e.currentTarget.checked)}
        />
      </Group>

      <DataTable
        data={filteredApps}
        columns={columns}
        emptyMessage={
          appsQuery.isLoading ? "Loading apps…" : "No matching apps found."
        }
        onRowClick={(app) =>
          navigateTo(`/apps/${encodeURIComponent(app.packageName)}`)
        }
      />

      <Drawer
        opened={previewOpened}
        onClose={() => setPreviewOpened(false)}
        position="bottom"
        size="60%"
        title="Browse Grid Preview"
      >
        <Stack gap="md">
          <Group justify="space-between">
            <Text size="sm" c="dimmed">
              Live tile rendering via design/src/tshop/Shelf. Click any tile to
              open its App Detail screen.
            </Text>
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
            frames={previewFrames}
            mode={previewMode}
            onOpenApp={(pkg) => {
              setPreviewOpened(false);
              navigateTo(`/apps/${encodeURIComponent(pkg)}`);
            }}
          />
        </Stack>
      </Drawer>
      <BulkKeywordsModal
        opened={backfillOpened}
        onClose={() => setBackfillOpened(false)}
        apps={appsQuery.data?.apps ?? []}
        onApplied={() => {
          void queryClient.invalidateQueries({ queryKey: ["apps"] });
          void queryClient.invalidateQueries({ queryKey: ["overview"] });
        }}
      />
    </Stack>
  );
}

function BulkKeywordsModal({
  opened,
  onClose,
  apps,
  onApplied,
}: {
  opened: boolean;
  onClose: () => void;
  apps: ReadonlyArray<AdminApp>;
  onApplied: () => void;
}) {
  const [payloadText, setPayloadText] = useState(BACKFILL_EXAMPLE_JSON);
  const [mode, setMode] = useState<SearchTagUpdateMode>("merge");
  const [reason, setReason] = useState("");
  const [lastResult, setLastResult] =
    useState<BulkUpdateSearchTagsResponse | null>(null);

  const missingCount = useMemo(
    () => apps.filter((app) => app.searchTags.length === 0).length,
    [apps],
  );

  const backfillMutation = useMutation({
    mutationFn: (dryRun: boolean) => {
      const parsed = parseBackfillPayloadJson(payloadText, mode);
      return getAdminClient().bulkUpdateSearchTags({
        mode: parsed.mode,
        dryRun,
        reason: reason.trim() || undefined,
        items: parsed.items,
      });
    },
    onSuccess: (res) => {
      setLastResult(res);
      if (!res.dryRun) {
        onApplied();
        notifications.show({
          title: "Alias keywords backfilled",
          message: `Updated ${res.updatedCount} app(s), ${res.unchangedCount} unchanged, ${res.notFoundCount} not found.`,
          color: res.notFoundCount > 0 ? "orange" : "green",
        });
      }
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Backfill failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const loadTemplate = (onlyMissing: boolean) => {
    const map: Record<string, Array<string>> = {};
    const sorted = [...apps].sort((a, b) =>
      a.packageName.localeCompare(b.packageName),
    );
    for (const app of sorted) {
      if (onlyMissing && app.searchTags.length > 0) {
        continue;
      }
      map[app.packageName] = [...app.searchTags];
    }
    setPayloadText(JSON.stringify(map, null, 2));
    setLastResult(null);
  };

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Backfill Hidden Search Alias Keywords"
      size="xl"
    >
      <Stack gap="sm">
        <Text size="sm" c="dimmed">
          Add or backfill hidden search alias keywords (e.g. console names like{" "}
          <code>gamecube</code>, <code>wii</code>, <code>ps2</code>) across
          multiple catalog items at once. Keys may be either Android{" "}
          <code>packageName</code> or app <code>slug</code>.
        </Text>

        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            <Button
              size="xs"
              variant="light"
              onClick={() => loadTemplate(true)}
            >
              Load Missing Only ({missingCount})
            </Button>
            <Button
              size="xs"
              variant="default"
              onClick={() => loadTemplate(false)}
            >
              Load All Current ({apps.length})
            </Button>
          </Group>
          <SegmentedControl
            size="xs"
            value={mode}
            onChange={(val) => setMode(val === "replace" ? "replace" : "merge")}
            data={[
              { label: "Merge (keep existing)", value: "merge" },
              { label: "Replace", value: "replace" },
            ]}
          />
        </Group>

        <Textarea
          label="Keywords JSON"
          description='Accepts {"packageOrSlug": ["keyword1", "keyword2"]} or {"items": [{"app": "dolphin", "searchTags": ["gamecube"], "removeSearchTags": ["old"]}]}'
          autosize
          minRows={8}
          maxRows={16}
          styles={{ input: { fontFamily: "monospace", fontSize: 12 } }}
          value={payloadText}
          onChange={(e) => setPayloadText(e.currentTarget.value)}
        />

        <TextInput
          label="Audit Reason (optional)"
          placeholder="Backfill console alias keywords for emulators"
          value={reason}
          onChange={(e) => setReason(e.currentTarget.value)}
        />

        <Group justify="flex-end" gap="xs">
          <Button variant="default" onClick={onClose}>
            Close
          </Button>
          <Button
            variant="light"
            loading={backfillMutation.isPending}
            onClick={() => backfillMutation.mutate(true)}
          >
            Dry Run Preview
          </Button>
          <Button
            loading={backfillMutation.isPending}
            onClick={() => backfillMutation.mutate(false)}
          >
            Apply Backfill
          </Button>
        </Group>

        {lastResult ? (
          <Stack gap="xs" mt="xs">
            <Alert
              color={
                lastResult.notFoundCount > 0
                  ? "orange"
                  : lastResult.dryRun
                    ? "blue"
                    : "green"
              }
              title={
                lastResult.dryRun
                  ? `Dry-Run Preview (${lastResult.mode})`
                  : `Applied (${lastResult.mode})`
              }
            >
              {lastResult.updatedCount} updated · {lastResult.unchangedCount}{" "}
              unchanged · {lastResult.notFoundCount} not found
            </Alert>
            <Table.ScrollContainer minWidth={560}>
              <Table striped withTableBorder>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>App</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Added</Table.Th>
                    <Table.Th>Removed</Table.Th>
                    <Table.Th>Resulting Keywords</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {lastResult.results.map((row) => (
                    <Table.Tr key={`${row.input}:${row.packageName ?? ""}`}>
                      <Table.Td>
                        <Text size="xs" fw={600}>
                          {row.packageName ?? row.input}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Badge
                          size="xs"
                          color={
                            row.status === "updated"
                              ? "green"
                              : row.status === "not_found"
                                ? "red"
                                : "gray"
                          }
                        >
                          {row.status}
                        </Badge>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="green">
                          {row.added.length > 0
                            ? `+${row.added.join(", +")}`
                            : "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="red">
                          {row.removed.length > 0
                            ? `-${row.removed.join(", -")}`
                            : "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" c="dimmed">
                          {row.after.length > 0 ? row.after.join(", ") : "-"}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          </Stack>
        ) : null}
      </Stack>
    </Modal>
  );
}

function parseBackfillPayloadJson(
  raw: string,
  defaultMode: SearchTagUpdateMode,
): ParsedBackfillPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Keywords payload must be valid JSON.");
  }

  if (Array.isArray(parsed)) {
    const items = parsed.map((entry, idx) => parseBackfillItem(entry, idx));
    if (items.length === 0) {
      throw new Error("Backfill list cannot be empty.");
    }
    return { mode: defaultMode, items };
  }

  if (!isJsonObjectValue(parsed)) {
    throw new Error(
      'Expected a JSON object mapping package/slug to keyword arrays, or {"items": [...]}.',
    );
  }

  if ("items" in parsed) {
    const rawItems = parsed.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new Error('"items" must be a non-empty JSON array.');
    }
    const mode =
      parsed.mode === "merge" || parsed.mode === "replace"
        ? parsed.mode
        : defaultMode;
    return {
      mode,
      items: rawItems.map((entry, idx) => parseBackfillItem(entry, idx)),
    };
  }

  const items: Array<BulkSearchTagsItem> = [];
  for (const [appRef, value] of Object.entries(parsed)) {
    if (!isStringArray(value)) {
      throw new Error(
        `Entry "${appRef}" must map to an array of keyword strings.`,
      );
    }
    items.push({ app: appRef, searchTags: value });
  }
  if (items.length === 0) {
    throw new Error("Backfill object cannot be empty.");
  }
  return { mode: defaultMode, items };
}

function parseBackfillItem(entry: unknown, index: number): BulkSearchTagsItem {
  if (!isJsonObjectValue(entry)) {
    throw new Error(`Item #${index + 1} must be a JSON object.`);
  }
  const appRef =
    typeof entry.app === "string"
      ? entry.app
      : typeof entry.packageName === "string"
        ? entry.packageName
        : typeof entry.slug === "string"
          ? entry.slug
          : "";
  if (!appRef.trim()) {
    throw new Error(
      `Item #${index + 1} must specify "app" (or "packageName"/"slug").`,
    );
  }
  const rawAdd = entry.searchTags ?? entry.keywords;
  const rawRemove = entry.removeSearchTags ?? entry.removeKeywords;
  if (rawAdd !== undefined && !isStringArray(rawAdd)) {
    throw new Error(
      `Item #${index + 1} "searchTags"/"keywords" must be an array of strings.`,
    );
  }
  if (rawRemove !== undefined && !isStringArray(rawRemove)) {
    throw new Error(
      `Item #${index + 1} "removeSearchTags"/"removeKeywords" must be an array of strings.`,
    );
  }
  return {
    app: appRef.trim(),
    searchTags: rawAdd,
    removeSearchTags: rawRemove,
  };
}

function isJsonObjectValue(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is Array<string> {
  return (
    Array.isArray(value) && value.every((entry) => typeof entry === "string")
  );
}

function parseAppStatus(value: string | null): AppStatus | null {
  switch (value) {
    case "published":
    case "draft":
    case "delisted":
      return value;
    default:
      return null;
  }
}

function parseRehostMode(value: string | null): RehostMode | null {
  switch (value) {
    case "rehost":
    case "landing":
      return value;
    default:
      return null;
  }
}
