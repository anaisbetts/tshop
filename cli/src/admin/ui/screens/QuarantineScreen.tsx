import {
  Badge,
  Button,
  Card,
  Code,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconCheck, IconExternalLink, IconX } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { QuarantinedReleaseItem } from "@tshop/shared";
import { useState } from "react";
import { formatShortDate, getAdminClient } from "../api";
import { navigateTo } from "../router";

export function QuarantineScreen() {
  const queryClient = useQueryClient();
  const [actionTarget, setActionTarget] = useState<{
    mode: "promote" | "reject";
    item: QuarantinedReleaseItem;
  } | null>(null);
  const [reason, setReason] = useState("");
  const [inspectItem, setInspectItem] = useState<QuarantinedReleaseItem | null>(
    null,
  );

  const query = useQuery({
    queryKey: ["quarantined-releases"],
    queryFn: () => getAdminClient().listQuarantinedReleases(),
  });

  const actionMutation = useMutation({
    mutationFn: async (): Promise<void> => {
      if (!actionTarget) {
        throw new Error("No release selected.");
      }
      const trimmedReason = reason.trim();
      if (!trimmedReason) {
        throw new Error("An audit reason is required.");
      }
      if (actionTarget.mode === "promote") {
        await getAdminClient().promoteRelease(
          actionTarget.item.release.packageName,
          actionTarget.item.release.id,
          { overrideQuarantine: true, reason: trimmedReason },
        );
        return;
      }
      await getAdminClient().rejectRelease(
        actionTarget.item.release.packageName,
        actionTarget.item.release.id,
        { reason: trimmedReason },
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["quarantined-releases"],
      });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      void queryClient.invalidateQueries({ queryKey: ["apps"] });
      notifications.show({
        title:
          actionTarget?.mode === "promote"
            ? "Release promoted"
            : "Release rejected",
        message: `Updated release #${actionTarget?.item.release.id ?? ""}.`,
        color: actionTarget?.mode === "promote" ? "green" : "orange",
      });
      setActionTarget(null);
      setReason("");
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Action failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const items = query.data?.releases ?? [];

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Quarantine Inbox</Title>
        <Text size="sm" c="dimmed">
          Releases flagged by the 11-gate validation pipeline awaiting operator
          review.
        </Text>
      </div>

      {query.isLoading ? (
        <Text size="sm" c="dimmed">
          Loading quarantined releases…
        </Text>
      ) : items.length === 0 ? (
        <Card withBorder p="xl">
          <Text c="dimmed" ta="center">
            No quarantined releases waiting for review.
          </Text>
        </Card>
      ) : (
        <Stack gap="sm">
          {items.map((item) => (
            <Card key={item.release.id} withBorder p="md" radius="md">
              <Group justify="space-between" align="flex-start" wrap="wrap">
                <Stack gap={4}>
                  <Group gap="xs">
                    <Text fw={700}>{item.app.name.en}</Text>
                    <Badge variant="light">{item.release.packageName}</Badge>
                    <Badge color="teal" variant="outline">
                      v{item.release.versionName} (code{" "}
                      {item.release.versionCode ?? "-"})
                    </Badge>
                    <Badge color="red">quarantined</Badge>
                  </Group>
                  <Text size="xs" c="dimmed">
                    Release #{item.release.id} · Submitted{" "}
                    {formatShortDate(item.release.createdAt)} ·{" "}
                    {item.release.variants.length} variant(s)
                  </Text>
                  <Group gap="xs" mt={4}>
                    {(item.release.quarantineReasons ?? []).map((r) => (
                      <Badge key={r} color="orange" variant="light">
                        {r}
                      </Badge>
                    ))}
                  </Group>
                </Stack>

                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => setInspectItem(item)}
                  >
                    Gate Report
                  </Button>
                  <Button
                    size="xs"
                    variant="subtle"
                    rightSection={<IconExternalLink size={14} />}
                    onClick={() =>
                      navigateTo(
                        `/apps/${encodeURIComponent(item.release.packageName)}?tab=releases`,
                      )
                    }
                  >
                    Open App
                  </Button>
                  <Button
                    size="xs"
                    color="green"
                    leftSection={<IconCheck size={14} />}
                    onClick={() => {
                      setReason("");
                      setActionTarget({ mode: "promote", item });
                    }}
                  >
                    Approve &amp; Promote
                  </Button>
                  <Button
                    size="xs"
                    color="red"
                    variant="light"
                    leftSection={<IconX size={14} />}
                    onClick={() => {
                      setReason("");
                      setActionTarget({ mode: "reject", item });
                    }}
                  >
                    Reject
                  </Button>
                </Group>
              </Group>
            </Card>
          ))}
        </Stack>
      )}

      <Modal
        opened={inspectItem !== null}
        onClose={() => setInspectItem(null)}
        title={`Validation Report - Release #${inspectItem?.release.id ?? ""}`}
        size="lg"
      >
        <Code block>
          {JSON.stringify(inspectItem?.release.validationReport ?? {}, null, 2)}
        </Code>
      </Modal>

      <Modal
        opened={actionTarget !== null}
        onClose={() => setActionTarget(null)}
        title={
          actionTarget?.mode === "promote"
            ? `Override Quarantine & Promote #${actionTarget.item.release.id}`
            : `Reject Quarantined Release #${actionTarget?.item.release.id ?? ""}`
        }
      >
        <Stack gap="sm">
          <Text size="sm">
            {actionTarget?.mode === "promote"
              ? "Promoting a quarantined release overrides the quarantine gates and sets it as the app's active release."
              : "Rejecting marks this release rejected and records your audit reason."}
          </Text>
          <TextInput
            label="Audit Reason"
            placeholder="Verified upstream signing key / false positive / bad build…"
            required
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={() => setActionTarget(null)}>
              Cancel
            </Button>
            <Button
              color={actionTarget?.mode === "promote" ? "green" : "red"}
              loading={actionMutation.isPending}
              onClick={() => actionMutation.mutate()}
            >
              {actionTarget?.mode === "promote"
                ? "Confirm Override & Promote"
                : "Confirm Reject"}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
