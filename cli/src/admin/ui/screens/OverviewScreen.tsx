import {
  Alert,
  Badge,
  Button,
  Card,
  Group,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconApps,
  IconBell,
  IconBug,
  IconCheck,
  IconCloudUpload,
  IconRefresh,
  IconShieldExclamation,
  IconTool,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import type { LocalSessionInfo } from "../../server";
import { formatShortDate, getAdminClient } from "../api";
import { navigateTo } from "../router";

export function OverviewScreen({
  session,
  onRefreshSession,
}: {
  session: LocalSessionInfo;
  onRefreshSession: () => void;
}) {
  const overviewQuery = useQuery({
    queryKey: ["overview"],
    queryFn: () => getAdminClient().getOverview(),
  });

  const degradeQuery = useQuery({
    queryKey: ["degrade"],
    queryFn: () => getAdminClient().getDegradeSettings(),
  });

  const attentionAppsQuery = useQuery({
    queryKey: ["apps", { needsAttention: true, includeSummary: true }],
    queryFn: () =>
      getAdminClient().listApps({ needsAttention: true, includeSummary: true }),
  });

  const overview = overviewQuery.data;

  return (
    <Stack gap="lg">
      <Group justify="space-between" align="center">
        <div>
          <Title order={2}>Store Overview</Title>
          <Text c="dimmed" size="sm">
            Connected to {session.targetUrl} as {session.actor ?? "unknown"}
          </Text>
        </div>
        <Group>
          <Button
            variant="default"
            leftSection={<IconRefresh size={16} />}
            onClick={() => {
              void overviewQuery.refetch();
              void degradeQuery.refetch();
              void attentionAppsQuery.refetch();
              onRefreshSession();
            }}
          >
            Refresh
          </Button>
          <Button
            leftSection={<IconCloudUpload size={16} />}
            onClick={() => navigateTo("/publish")}
          >
            Publish Catalog
          </Button>
        </Group>
      </Group>

      {!session.buildTools.ok ? (
        <Alert
          color="orange"
          icon={<IconTool size={18} />}
          title="Android build-tools not detected"
        >
          <Text size="sm">
            {session.buildTools.error ??
              "aapt2 + apksigner (>= 30, excluding 33.x) are required for APK inspection and rehost uploads."}
          </Text>
          <Text size="xs" c="dimmed" mt={4}>
            Metadata edits, artwork uploads, landing releases, and catalog
            publishes still work without build-tools.
          </Text>
        </Alert>
      ) : null}

      {degradeQuery.data?.settings.mode === "degrade" ? (
        <Alert
          color="red"
          icon={<IconAlertTriangle size={18} />}
          title="APK Degrade Mode is ACTIVE"
        >
          Downloads are routed to {degradeQuery.data.activeApkBaseUrl}.{" "}
          <Button
            size="xs"
            variant="white"
            color="red"
            ml="sm"
            onClick={() => navigateTo("/system")}
          >
            Manage in Runtime &amp; Storage
          </Button>
        </Alert>
      ) : null}

      {overview?.hasUnpublishedChanges ? (
        <Alert
          color="blue"
          icon={<IconCloudUpload size={18} />}
          title="Unpublished catalog changes pending"
        >
          <Group justify="space-between" align="center">
            <Text size="sm">
              Latest catalog mutation at{" "}
              {formatShortDate(overview.latestMutationAt)}. Run preflight and
              publish to push changes live.
            </Text>
            <Button size="xs" onClick={() => navigateTo("/publish")}>
              Open Publish &amp; Layout
            </Button>
          </Group>
        </Alert>
      ) : null}

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 5 }} spacing="md">
        <Card withBorder padding="lg" radius="md">
          <Group justify="space-between" mb="xs">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
              Catalog Apps
            </Text>
            <IconApps size={18} />
          </Group>
          {overviewQuery.isLoading ? (
            <Skeleton h={34} />
          ) : (
            <>
              <Text fz={28} fw={700}>
                {overview?.apps.total ?? 0}
              </Text>
              <Group gap="xs" mt="xs">
                <Badge color="green" variant="light">
                  {overview?.apps.published ?? 0} published
                </Badge>
                <Badge color="gray" variant="light">
                  {overview?.apps.draft ?? 0} draft
                </Badge>
                <Badge color="orange" variant="light">
                  {overview?.apps.delisted ?? 0} delisted
                </Badge>
              </Group>
            </>
          )}
        </Card>

        <Card
          withBorder
          padding="lg"
          radius="md"
          style={{ cursor: "pointer" }}
          onClick={() => navigateTo("/quarantine")}
        >
          <Group justify="space-between" mb="xs">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
              Quarantined Releases
            </Text>
            <IconShieldExclamation size={18} />
          </Group>
          {overviewQuery.isLoading ? (
            <Skeleton h={34} />
          ) : (
            <>
              <Text fz={28} fw={700}>
                {overview?.quarantinedReleasesCount ?? 0}
              </Text>
              <Text size="xs" c="dimmed" mt="xs">
                {(overview?.quarantinedReleasesCount ?? 0) > 0
                  ? "Click to review Quarantine Inbox"
                  : "Queue clear"}
              </Text>
            </>
          )}
        </Card>

        <Card
          withBorder
          padding="lg"
          radius="md"
          style={{ cursor: "pointer" }}
          onClick={() => navigateTo("/alerts")}
        >
          <Group justify="space-between" mb="xs">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
              Open Alerts
            </Text>
            <IconBell size={18} />
          </Group>
          {overviewQuery.isLoading ? (
            <Skeleton h={34} />
          ) : (
            <>
              <Text fz={28} fw={700}>
                {overview?.openAlerts.total ?? 0}
              </Text>
              <Group gap="xs" mt="xs">
                {(overview?.openAlerts.critical ?? 0) > 0 ? (
                  <Badge color="red">
                    {overview?.openAlerts.critical} critical
                  </Badge>
                ) : null}
                {(overview?.openAlerts.warning ?? 0) > 0 ? (
                  <Badge color="yellow">
                    {overview?.openAlerts.warning} warning
                  </Badge>
                ) : null}
                {(overview?.openAlerts.total ?? 0) === 0 ? (
                  <Badge color="green" leftSection={<IconCheck size={12} />}>
                    All clear
                  </Badge>
                ) : null}
              </Group>
            </>
          )}
        </Card>

        <Card
          withBorder
          padding="lg"
          radius="md"
          style={{ cursor: "pointer" }}
          onClick={() => navigateTo("/crashes")}
        >
          <Group justify="space-between" mb="xs">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
              Crash Reports
            </Text>
            <IconBug size={18} />
          </Group>
          {overviewQuery.isLoading ? (
            <Skeleton h={34} />
          ) : (
            <>
              <Text fz={28} fw={700}>
                {overview?.crashReportsCount ?? 0}
              </Text>
              <Text size="xs" c="dimmed" mt="xs">
                {(overview?.crashReportsCount ?? 0) > 0
                  ? "Click to inspect crash logs"
                  : "No crashes reported"}
              </Text>
            </>
          )}
        </Card>

        <Card
          withBorder
          padding="lg"
          radius="md"
          style={{ cursor: "pointer" }}
          onClick={() => navigateTo("/publish")}
        >
          <Group justify="space-between" mb="xs">
            <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
              Latest Publish
            </Text>
            <IconCloudUpload size={18} />
          </Group>
          {overviewQuery.isLoading ? (
            <Skeleton h={34} />
          ) : overview?.latestPublish ? (
            <>
              <Text fz={22} fw={700}>
                {overview.latestPublish.entryCount} entries
              </Text>
              <Text size="xs" c="dimmed" mt="xs">
                {formatShortDate(overview.latestPublish.generatedAt)} ·{" "}
                {overview.latestPublish.keyId}
              </Text>
            </>
          ) : (
            <Text c="dimmed" size="sm">
              Never published yet
            </Text>
          )}
        </Card>
      </SimpleGrid>

      <Card withBorder padding="lg" radius="md">
        <Group justify="space-between" mb="sm">
          <div>
            <Title order={4}>Apps Needing Attention</Title>
            <Text size="xs" c="dimmed">
              Drafts, apps missing an icon or approved release, or apps with
              quarantined releases.
            </Text>
          </div>
          <Button variant="light" size="xs" onClick={() => navigateTo("/apps")}>
            View All Apps
          </Button>
        </Group>

        {attentionAppsQuery.isLoading ? (
          <Skeleton h={64} />
        ) : (attentionAppsQuery.data?.apps.length ?? 0) === 0 ? (
          <Text size="sm" c="dimmed">
            No apps currently need attention.
          </Text>
        ) : (
          <Stack gap="xs">
            {attentionAppsQuery.data?.apps.slice(0, 8).map((app) => {
              const summary =
                attentionAppsQuery.data?.summaries?.[app.packageName];
              return (
                <Group
                  key={app.packageName}
                  justify="space-between"
                  p="xs"
                  style={{
                    border: "1px solid var(--mantine-color-default-border)",
                    borderRadius: 8,
                    cursor: "pointer",
                  }}
                  onClick={() =>
                    navigateTo(`/apps/${encodeURIComponent(app.packageName)}`)
                  }
                >
                  <div>
                    <Text fw={600} size="sm">
                      {app.name.en}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {app.packageName}
                    </Text>
                  </div>
                  <Group gap="xs">
                    <Badge
                      color={
                        app.status === "published"
                          ? "green"
                          : app.status === "draft"
                            ? "gray"
                            : "orange"
                      }
                      variant="light"
                    >
                      {app.status}
                    </Badge>
                    {app.approvedReleaseId === null &&
                    app.rehostMode === "rehost" ? (
                      <Badge color="yellow" variant="outline">
                        No approved APK
                      </Badge>
                    ) : null}
                    {(summary?.quarantinedCount ?? 0) > 0 ? (
                      <Badge color="red">
                        {summary?.quarantinedCount} quarantined
                      </Badge>
                    ) : null}
                    {!summary?.iconWebpSha256 ? (
                      <Badge color="orange" variant="outline">
                        Missing icon
                      </Badge>
                    ) : null}
                  </Group>
                </Group>
              );
            })}
          </Stack>
        )}
      </Card>
    </Stack>
  );
}
