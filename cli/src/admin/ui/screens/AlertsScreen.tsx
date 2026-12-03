import {
  Badge,
  Button,
  Card,
  Code,
  Group,
  Modal,
  Select,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconCheck, IconEye } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AlertSeverity, AlertStatus, OpsAlertRecord } from "@tshop/shared";
import { useState } from "react";
import { formatShortDate, getAdminClient } from "../api";

export function AlertsScreen() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<AlertStatus | null>("open");
  const [severityFilter, setSeverityFilter] = useState<AlertSeverity | null>(
    null,
  );
  const [selected, setSelected] = useState<OpsAlertRecord | null>(null);
  const [cursor, setCursor] = useState<number | undefined>(undefined);
  const [accumulated, setAccumulated] = useState<Array<OpsAlertRecord>>([]);

  const query = useQuery({
    queryKey: ["alerts", statusFilter, severityFilter, cursor],
    queryFn: () =>
      getAdminClient().listAlerts({
        status: statusFilter ?? undefined,
        severity: severityFilter ?? undefined,
        limit: 30,
        cursor,
      }),
  });

  const updateMutation = useMutation({
    mutationFn: (input: { id: number; status: AlertStatus }) =>
      getAdminClient().updateAlert(input.id, { status: input.status }),
    onSuccess: (_res, input) => {
      setCursor(undefined);
      setAccumulated([]);
      void queryClient.invalidateQueries({ queryKey: ["alerts"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      notifications.show({
        title: "Alert updated",
        message: `Alert #${input.id} marked ${input.status}.`,
        color: "green",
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

  const rows =
    cursor === undefined
      ? (query.data?.alerts ?? [])
      : [...accumulated, ...(query.data?.alerts ?? [])];

  return (
    <Stack gap="md">
      <Group justify="space-between" align="center">
        <div>
          <Title order={2}>Operational Alerts</Title>
          <Text size="sm" c="dimmed">
            Popularity anomaly clamps, ingest failures, and ops alerts.
          </Text>
        </div>
        <Group>
          <Select
            placeholder="Status"
            clearable
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(parseAlertStatus(val));
              setCursor(undefined);
              setAccumulated([]);
            }}
            data={[
              { label: "Open", value: "open" },
              { label: "Acknowledged", value: "acknowledged" },
              { label: "Resolved", value: "resolved" },
            ]}
            w={150}
          />
          <Select
            placeholder="Severity"
            clearable
            value={severityFilter}
            onChange={(val) => {
              setSeverityFilter(parseAlertSeverity(val));
              setCursor(undefined);
              setAccumulated([]);
            }}
            data={[
              { label: "Critical", value: "critical" },
              { label: "Warning", value: "warning" },
              { label: "Info", value: "info" },
            ]}
            w={140}
          />
        </Group>
      </Group>

      {rows.length === 0 ? (
        <Card withBorder p="xl">
          <Text c="dimmed" ta="center">
            {query.isLoading ? "Loading alerts…" : "No matching alerts."}
          </Text>
        </Card>
      ) : (
        <Stack gap="xs">
          {rows.map((alert) => (
            <Card key={alert.id} withBorder p="md" radius="md">
              <Group justify="space-between" align="flex-start" wrap="wrap">
                <Stack gap={4}>
                  <Group gap="xs">
                    <Badge
                      color={
                        alert.severity === "critical"
                          ? "red"
                          : alert.severity === "warning"
                            ? "yellow"
                            : "blue"
                      }
                    >
                      {alert.severity}
                    </Badge>
                    <Badge variant="outline">{alert.status}</Badge>
                    <Text fw={600} size="sm">
                      {alert.summary}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    #{alert.id} · {alert.kind}
                    {alert.packageName ? ` · ${alert.packageName}` : ""} ·{" "}
                    {formatShortDate(alert.createdAt)}
                  </Text>
                </Stack>
                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconEye size={14} />}
                    onClick={() => setSelected(alert)}
                  >
                    Details
                  </Button>
                  {alert.status === "open" ? (
                    <Button
                      size="xs"
                      variant="light"
                      onClick={() =>
                        updateMutation.mutate({
                          id: alert.id,
                          status: "acknowledged",
                        })
                      }
                    >
                      Ack
                    </Button>
                  ) : null}
                  {alert.status !== "resolved" ? (
                    <Button
                      size="xs"
                      color="green"
                      leftSection={<IconCheck size={14} />}
                      onClick={() =>
                        updateMutation.mutate({
                          id: alert.id,
                          status: "resolved",
                        })
                      }
                    >
                      Resolve
                    </Button>
                  ) : null}
                </Group>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      {query.data?.nextCursor !== null &&
      query.data?.nextCursor !== undefined ? (
        <Group justify="center">
          <Button
            variant="subtle"
            size="xs"
            onClick={() => {
              setAccumulated(rows);
              setCursor(query.data?.nextCursor ?? undefined);
            }}
          >
            Load more alerts
          </Button>
        </Group>
      ) : null}

      <Modal
        opened={selected !== null}
        onClose={() => setSelected(null)}
        title={`Alert #${selected?.id ?? ""} Details`}
        size="lg"
      >
        <Code block>{JSON.stringify(selected?.details ?? {}, null, 2)}</Code>
      </Modal>
    </Stack>
  );
}

function parseAlertStatus(value: string | null): AlertStatus | null {
  switch (value) {
    case "open":
    case "acknowledged":
    case "resolved":
      return value;
    default:
      return null;
  }
}

function parseAlertSeverity(value: string | null): AlertSeverity | null {
  switch (value) {
    case "critical":
    case "warning":
    case "info":
      return value;
    default:
      return null;
  }
}
