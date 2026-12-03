import {
  Badge,
  Box,
  Button,
  Drawer,
  Group,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { IconEye, IconPlus, IconSearch } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import type { AdminApp, AppStatus, RehostMode } from "@tshop/shared";
import { useMemo, useState } from "react";
import type { Mode } from "../../../../../design/src/tshop/Chrome";
import { formatShortDate, getAdminClient, localArtUrl } from "../api";
import { DataTable } from "../components/DataTable";
import { BrowseShelfPreview, buildBackdropCss } from "../preview-adapter";
import { navigateTo } from "../router";

export function AppsScreen() {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<AppStatus | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [modeFilter, setModeFilter] = useState<RehostMode | null>(null);
  const [needsAttention, setNeedsAttention] = useState(false);
  const [previewOpened, setPreviewOpened] = useState(false);
  const [previewMode, setPreviewMode] = useState<Mode>("day");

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
        app.publisher.toLowerCase().includes(q),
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
          placeholder="Search name, package, publisher…"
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
    </Stack>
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
