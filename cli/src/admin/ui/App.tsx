import {
  Alert,
  AppShell,
  Badge,
  Burger,
  Button,
  Card,
  Center,
  Group,
  Loader,
  NavLink,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import {
  IconApps,
  IconBell,
  IconBug,
  IconCategory,
  IconCloudUpload,
  IconDeviceMobileUp,
  IconHistory,
  IconHome,
  IconLock,
  IconLogout,
  IconServer,
  IconShieldExclamation,
  IconTag,
} from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LocalSessionInfo } from "../server";
import {
  fetchLocalSession,
  getAdminClient,
  logoutLocal,
  startLocalLogin,
} from "./api";
import { navigateTo, useAdminRoute } from "./router";
import { AlertsScreen } from "./screens/AlertsScreen";
import { AppDetailScreen } from "./screens/AppDetailScreen";
import { AppsScreen } from "./screens/AppsScreen";
import { AuditLogScreen } from "./screens/AuditLogScreen";
import { CapabilityTagsScreen } from "./screens/CapabilityTagsScreen";
import { CategoriesScreen } from "./screens/CategoriesScreen";
import { ClientReleasesScreen } from "./screens/ClientReleasesScreen";
import { CrashReportsScreen } from "./screens/CrashReportsScreen";
import { NewAppScreen } from "./screens/NewAppScreen";
import { OverviewScreen } from "./screens/OverviewScreen";
import { PublishScreen } from "./screens/PublishScreen";
import { QuarantineScreen } from "./screens/QuarantineScreen";
import { SystemScreen } from "./screens/SystemScreen";

export function App() {
  const [mobileOpened, { toggle: toggleMobile, close: closeMobile }] =
    useDisclosure(false);
  const route = useAdminRoute();
  const queryClient = useQueryClient();

  const sessionQuery = useQuery({
    queryKey: ["local-session"],
    queryFn: () => fetchLocalSession(false),
    retry: false,
  });

  const overviewQuery = useQuery({
    queryKey: ["overview"],
    queryFn: () => getAdminClient().getOverview(),
    enabled: Boolean(sessionQuery.data?.authenticated),
    refetchInterval: 60_000,
  });

  const loginMutation = useMutation({
    mutationFn: () => startLocalLogin(),
    onSuccess: (res) => {
      window.location.assign(res.loginUrl);
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Sign-in failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const logoutMutation = useMutation({
    mutationFn: () => logoutLocal(),
    onSuccess: () => {
      queryClient.clear();
      void sessionQuery.refetch();
      notifications.show({
        title: "Signed out",
        message: "Removed local session token.",
        color: "blue",
      });
    },
  });

  if (sessionQuery.isLoading) {
    return (
      <Center mih="100vh">
        <Stack align="center" gap="sm">
          <Loader />
          <Text size="sm" c="dimmed">
            Connecting to local tShop Admin BFF…
          </Text>
        </Stack>
      </Center>
    );
  }

  if (sessionQuery.error || !sessionQuery.data) {
    return (
      <Center mih="100vh" p="md">
        <Alert color="red" title="Local Admin BFF Unavailable" maw={480}>
          {sessionQuery.error?.message ?? "Could not reach /local-api/session."}
        </Alert>
      </Center>
    );
  }

  const session = sessionQuery.data;

  if (!session.authenticated) {
    return (
      <SignInGate
        session={session}
        loading={loginMutation.isPending}
        onSignIn={() => loginMutation.mutate()}
      />
    );
  }

  const envColor =
    session.environment === "prod"
      ? "red"
      : session.environment === "staging"
        ? "yellow"
        : "green";

  const quarantinedCount = overviewQuery.data?.quarantinedReleasesCount ?? 0;
  const openAlertsCount = overviewQuery.data?.openAlerts.total ?? 0;
  const crashReportsCount = overviewQuery.data?.crashReportsCount ?? 0;

  const go = (path: string) => {
    navigateTo(path);
    closeMobile();
  };

  return (
    <AppShell
      header={{ height: 58 }}
      navbar={{
        width: 248,
        breakpoint: "sm",
        collapsed: { mobile: !mobileOpened },
      }}
      padding="md"
    >
      <AppShell.Header
        style={{
          borderBottom:
            session.environment === "prod"
              ? "3px solid var(--mantine-color-red-6)"
              : session.environment === "staging"
                ? "3px solid var(--mantine-color-yellow-6)"
                : "3px solid var(--mantine-color-green-6)",
        }}
      >
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Burger
              opened={mobileOpened}
              onClick={toggleMobile}
              hiddenFrom="sm"
              size="sm"
            />
            <Text fw={800} size="lg">
              tShop Admin
            </Text>
            <Badge color={envColor} variant="filled" size="md">
              {session.environment.toUpperCase()}
            </Badge>
            <Text size="xs" c="dimmed" visibleFrom="md">
              {session.targetUrl}
            </Text>
          </Group>

          <Group gap="xs" wrap="nowrap">
            <Button
              size="xs"
              color={session.environment === "prod" ? "red" : "blue"}
              leftSection={<IconCloudUpload size={14} />}
              onClick={() => go("/publish")}
            >
              Publish
            </Button>
            <Text size="xs" c="dimmed" visibleFrom="sm">
              {session.actor ?? "local"}
            </Text>
            {session.authKind !== "dev" ? (
              <Button
                size="xs"
                variant="subtle"
                color="gray"
                leftSection={<IconLogout size={14} />}
                loading={logoutMutation.isPending}
                onClick={() => logoutMutation.mutate()}
              >
                Sign out
              </Button>
            ) : null}
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="xs">
        <Stack gap={4}>
          <NavLink
            label="Overview"
            leftSection={<IconHome size={16} />}
            active={route.name === "overview"}
            onClick={() => go("/")}
          />
          <NavLink
            label="Apps"
            leftSection={<IconApps size={16} />}
            active={
              route.name === "apps" ||
              route.name === "app-new" ||
              route.name === "app-detail"
            }
            onClick={() => go("/apps")}
          />
          <NavLink
            label="Quarantine Inbox"
            leftSection={<IconShieldExclamation size={16} />}
            active={route.name === "quarantine"}
            rightSection={
              quarantinedCount > 0 ? (
                <Badge size="xs" color="red" circle>
                  {quarantinedCount}
                </Badge>
              ) : null
            }
            onClick={() => go("/quarantine")}
          />
          <NavLink
            label="Publish & Layout"
            leftSection={<IconCloudUpload size={16} />}
            active={route.name === "publish"}
            onClick={() => go("/publish")}
          />

          <Text size="xs" fw={700} c="dimmed" px="sm" mt="sm" tt="uppercase">
            Taxonomy
          </Text>
          <NavLink
            label="Categories"
            leftSection={<IconCategory size={16} />}
            active={route.name === "categories"}
            onClick={() => go("/categories")}
          />
          <NavLink
            label="Capability Tags"
            leftSection={<IconTag size={16} />}
            active={route.name === "capability-tags"}
            onClick={() => go("/capability-tags")}
          />

          <Text size="xs" fw={700} c="dimmed" px="sm" mt="sm" tt="uppercase">
            Operations
          </Text>
          <NavLink
            label="Alerts"
            leftSection={<IconBell size={16} />}
            active={route.name === "alerts"}
            rightSection={
              openAlertsCount > 0 ? (
                <Badge size="xs" color="yellow" circle>
                  {openAlertsCount}
                </Badge>
              ) : null
            }
            onClick={() => go("/alerts")}
          />
          <NavLink
            label="Crash Reports"
            leftSection={<IconBug size={16} />}
            active={route.name === "crashes"}
            rightSection={
              crashReportsCount > 0 ? (
                <Badge size="xs" color="red" circle>
                  {crashReportsCount}
                </Badge>
              ) : null
            }
            onClick={() => go("/crashes")}
          />
          <NavLink
            label="Audit Log"
            leftSection={<IconHistory size={16} />}
            active={route.name === "audit"}
            onClick={() => go("/audit")}
          />
          <NavLink
            label="Client Releases"
            leftSection={<IconDeviceMobileUp size={16} />}
            active={route.name === "client-releases"}
            onClick={() => go("/client-releases")}
          />
          <NavLink
            label="Runtime & Storage"
            leftSection={<IconServer size={16} />}
            active={route.name === "system"}
            onClick={() => go("/system")}
          />
        </Stack>
      </AppShell.Navbar>

      <AppShell.Main>
        {renderScreen(route, session, () => {
          void fetchLocalSession(true).then(() => sessionQuery.refetch());
        })}
      </AppShell.Main>
    </AppShell>
  );
}

function renderScreen(
  route: ReturnType<typeof useAdminRoute>,
  session: LocalSessionInfo,
  onRefreshSession: () => void,
) {
  switch (route.name) {
    case "overview":
      return (
        <OverviewScreen session={session} onRefreshSession={onRefreshSession} />
      );
    case "apps":
      return <AppsScreen />;
    case "app-new":
      return <NewAppScreen />;
    case "app-detail":
      return (
        <AppDetailScreen
          packageName={route.packageName}
          initialTab={route.tab}
        />
      );
    case "quarantine":
      return <QuarantineScreen />;
    case "categories":
      return <CategoriesScreen />;
    case "capability-tags":
      return <CapabilityTagsScreen />;
    case "publish":
      return <PublishScreen session={session} />;
    case "alerts":
      return <AlertsScreen />;
    case "crashes":
      return <CrashReportsScreen />;
    case "audit":
      return <AuditLogScreen />;
    case "client-releases":
      return <ClientReleasesScreen />;
    case "system":
      return <SystemScreen />;
    default: {
      const _exhaustive: never = route;
      return _exhaustive;
    }
  }
}

function SignInGate({
  session,
  loading,
  onSignIn,
}: {
  session: LocalSessionInfo;
  loading: boolean;
  onSignIn: () => void;
}) {
  const envColor =
    session.environment === "prod"
      ? "red"
      : session.environment === "staging"
        ? "yellow"
        : "green";

  return (
    <Center mih="100vh" p="md">
      <Card withBorder shadow="sm" p="xl" radius="md" maw={460} w="100%">
        <Stack gap="md">
          <Group justify="space-between">
            <Title order={3}>tShop Local Admin Console</Title>
            <Badge color={envColor}>{session.environment.toUpperCase()}</Badge>
          </Group>

          <Text size="sm" c="dimmed">
            Target origin: <code>{session.targetUrl}</code>
          </Text>

          <Text size="sm">
            Sign in via Cloudflare Access to mint a 30-day CLI bearer token
            stored in <code>~/.config/tshop/credentials.json</code>.
          </Text>

          <Button
            leftSection={<IconLock size={16} />}
            loading={loading}
            onClick={onSignIn}
          >
            Sign in with Cloudflare Access
          </Button>
        </Stack>
      </Card>
    </Center>
  );
}
