import {
  Badge,
  Button,
  Code,
  Group,
  Modal,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import type { AuditLogRecord } from "@tshop/shared";
import { useState } from "react";
import { formatShortDate, getAdminClient } from "../api";

export function AuditLogScreen() {
  const [packageFilter, setPackageFilter] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [cursor, setCursor] = useState<number | undefined>(undefined);
  const [accumulated, setAccumulated] = useState<Array<AuditLogRecord>>([]);
  const [selected, setSelected] = useState<AuditLogRecord | null>(null);

  const query = useQuery({
    queryKey: ["audit-log", packageFilter, actionFilter, actorFilter, cursor],
    queryFn: () =>
      getAdminClient().listAuditLog({
        packageName: packageFilter.trim() || undefined,
        action: actionFilter.trim() || undefined,
        actor: actorFilter.trim() || undefined,
        limit: 40,
        cursor,
      }),
  });

  const rows =
    cursor === undefined
      ? (query.data?.entries ?? [])
      : [...accumulated, ...(query.data?.entries ?? [])];

  return (
    <Stack gap="md">
      <div>
        <Title order={2}>Audit Log</Title>
        <Text size="sm" c="dimmed">
          Append-only record of every admin mutation and publish event.
        </Text>
      </div>

      <Group gap="sm" wrap="wrap">
        <TextInput
          placeholder="Filter by package…"
          value={packageFilter}
          onChange={(e) => {
            setPackageFilter(e.currentTarget.value);
            setCursor(undefined);
            setAccumulated([]);
          }}
          w={220}
        />
        <TextInput
          placeholder="Filter by action (e.g. app.update)…"
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.currentTarget.value);
            setCursor(undefined);
            setAccumulated([]);
          }}
          w={220}
        />
        <TextInput
          placeholder="Filter by actor…"
          value={actorFilter}
          onChange={(e) => {
            setActorFilter(e.currentTarget.value);
            setCursor(undefined);
            setAccumulated([]);
          }}
          w={220}
        />
      </Group>

      <Table.ScrollContainer minWidth={720}>
        <Table striped highlightOnHover withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>ID</Table.Th>
              <Table.Th>When</Table.Th>
              <Table.Th>Actor</Table.Th>
              <Table.Th>Action</Table.Th>
              <Table.Th>Target</Table.Th>
              <Table.Th>Reason</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((entry) => (
              <Table.Tr
                key={entry.id}
                style={{ cursor: "pointer" }}
                onClick={() => setSelected(entry)}
              >
                <Table.Td>#{entry.id}</Table.Td>
                <Table.Td>
                  <Text size="xs">{formatShortDate(entry.createdAt)}</Text>
                </Table.Td>
                <Table.Td>{entry.actor}</Table.Td>
                <Table.Td>
                  <Badge variant="light">{entry.action}</Badge>
                </Table.Td>
                <Table.Td>
                  <code>
                    {entry.targetType}:{entry.targetId}
                  </code>
                </Table.Td>
                <Table.Td>{entry.reason ?? "—"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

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
            Load older entries
          </Button>
        </Group>
      ) : null}

      <Modal
        opened={selected !== null}
        onClose={() => setSelected(null)}
        title={`Audit Entry #${selected?.id ?? ""} — ${selected?.action ?? ""}`}
        size="lg"
      >
        <Code block>{JSON.stringify(selected?.diff ?? {}, null, 2)}</Code>
      </Modal>
    </Stack>
  );
}
