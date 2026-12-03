import {
  Alert,
  Badge,
  Button,
  Code,
  Group,
  Modal,
  Progress,
  Stack,
  Text,
  Timeline,
} from "@mantine/core";
import {
  IconAlertCircle,
  IconCheck,
  IconKey,
  IconLoader2,
} from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import type { AdminTaskEvent } from "../../tasks";
import { subscribeTaskEvents } from "../api";

export function TaskProgressModal({
  taskId,
  title,
  onClose,
  onComplete,
}: {
  taskId: string | null;
  title: string;
  onClose: () => void;
  onComplete?: (event: AdminTaskEvent) => void;
}) {
  if (!taskId) {
    return null;
  }

  return (
    <TaskProgressModalInner
      key={taskId}
      taskId={taskId}
      title={title}
      onClose={onClose}
      onComplete={onComplete}
    />
  );
}

function TaskProgressModalInner({
  taskId,
  title,
  onClose,
  onComplete,
}: {
  taskId: string;
  title: string;
  onClose: () => void;
  onComplete?: (event: AdminTaskEvent) => void;
}) {
  const [events, setEvents] = useState<Array<AdminTaskEvent>>([]);
  const [status, setStatus] = useState<"running" | "done" | "error">("running");
  const [connectionWarning, setConnectionWarning] = useState(false);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    return subscribeTaskEvents(taskId, {
      onEvent: (event) => {
        setConnectionWarning(false);
        setEvents((prev) => [...prev, event]);
        if (event.type === "done") {
          setStatus("done");
          onCompleteRef.current?.(event);
        } else if (event.type === "error") {
          setStatus("error");
        }
      },
      onConnectionError: () => {
        setConnectionWarning(true);
      },
    });
  }, [taskId]);

  const latest = events.at(-1) ?? null;
  const progressValue =
    status === "done"
      ? 100
      : (latest?.progress ?? Math.min(90, events.length * 12));
  const waitingFor1Password =
    status === "running" &&
    (latest?.message.toLowerCase().includes("1password") ?? false);

  return (
    <Modal
      opened
      onClose={onClose}
      closeOnClickOutside={status !== "running"}
      closeOnEscape={status !== "running"}
      withCloseButton={status !== "running"}
      title={
        <Group gap="xs">
          <Text fw={600}>{title}</Text>
          <Badge
            color={
              status === "done" ? "green" : status === "error" ? "red" : "blue"
            }
          >
            {status}
          </Badge>
        </Group>
      }
      size="lg"
    >
      <Stack gap="md">
        <Progress
          value={progressValue}
          animated={status === "running"}
          color={
            status === "done" ? "green" : status === "error" ? "red" : "blue"
          }
          size="lg"
        />

        {waitingFor1Password ? (
          <Alert
            color="yellow"
            icon={<IconKey size={18} />}
            title="Waiting for 1Password approval"
          >
            Approve the Touch ID / 1Password CLI prompt on your machine to sign{" "}
            <Code>pointer.json</Code>. The signing seed is read once and never
            cached in memory.
          </Alert>
        ) : null}

        {connectionWarning && status === "running" ? (
          <Alert color="orange" icon={<IconAlertCircle size={18} />}>
            SSE stream interrupted; waiting for reconnect…
          </Alert>
        ) : null}

        <Timeline active={events.length - 1} bulletSize={22} lineWidth={2}>
          {events.map((event) => (
            <Timeline.Item
              key={event.seq}
              title={event.step}
              color={
                event.type === "error"
                  ? "red"
                  : event.type === "done"
                    ? "green"
                    : "blue"
              }
              bullet={
                event.type === "done" ? (
                  <IconCheck size={12} />
                ) : event.type === "error" ? (
                  <IconAlertCircle size={12} />
                ) : (
                  <IconLoader2 size={12} />
                )
              }
            >
              <Text size="sm">{event.message}</Text>
            </Timeline.Item>
          ))}
        </Timeline>

        {status === "done" && latest?.data ? (
          <Code block>{JSON.stringify(latest.data, null, 2)}</Code>
        ) : null}

        {status === "error" && latest ? (
          <Alert
            color="red"
            icon={<IconAlertCircle size={18} />}
            title="Failed"
          >
            {latest.message}
          </Alert>
        ) : null}

        <Group justify="flex-end">
          <Button
            onClick={onClose}
            disabled={status === "running"}
            variant={status === "done" ? "filled" : "default"}
          >
            {status === "running" ? "Running…" : "Close"}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
