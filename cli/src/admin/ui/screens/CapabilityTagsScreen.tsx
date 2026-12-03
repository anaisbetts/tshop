import {
  ActionIcon,
  Button,
  Group,
  Modal,
  NumberInput,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconEdit, IconPlus, IconTrash } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import type { AdminCapabilityTag } from "@tshop/shared";
import { useMemo, useState } from "react";
import { formatShortDate, getAdminClient, mergeEnglishText } from "../api";
import { DataTable } from "../components/DataTable";

export function CapabilityTagsScreen() {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminCapabilityTag | null>(null);
  const [tag, setTag] = useState("");
  const [label, setLabel] = useState("");
  const [minClient, setMinClient] = useState<number>(1);
  const [reason, setReason] = useState("");

  const tagsQuery = useQuery({
    queryKey: ["capability-tags"],
    queryFn: () => getAdminClient().listCapabilityTags(),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (editing) {
        return getAdminClient().updateCapabilityTag(editing.tag, {
          label: mergeEnglishText(editing.label, label.trim()),
          minClientVersionCode: minClient,
          reason: reason.trim() || undefined,
        });
      }
      return getAdminClient().createCapabilityTag({
        tag: tag.trim(),
        label: { en: label.trim() },
        minClientVersionCode: minClient,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["capability-tags"] });
      setModalOpen(false);
      notifications.show({
        title: editing ? "Capability tag updated" : "Capability tag created",
        message: `Saved tag "${editing ? editing.tag : tag}".`,
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Save failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (tagId: string) => getAdminClient().deleteCapabilityTag(tagId),
    onSuccess: (_res, tagId) => {
      void queryClient.invalidateQueries({ queryKey: ["capability-tags"] });
      notifications.show({
        title: "Capability tag deleted",
        message: `Removed "${tagId}".`,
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

  const openNew = (): void => {
    setEditing(null);
    setTag("");
    setLabel("");
    setMinClient(1);
    setReason("");
    setModalOpen(true);
  };

  const openEdit = (item: AdminCapabilityTag): void => {
    setEditing(item);
    setTag(item.tag);
    setLabel(item.label.en);
    setMinClient(item.minClientVersionCode);
    setReason("");
    setModalOpen(true);
  };

  const columns = useMemo<Array<ColumnDef<AdminCapabilityTag>>>(
    () => [
      { accessorKey: "tag", header: "Tag" },
      {
        id: "label",
        header: "Label (en)",
        accessorFn: (row) => row.label.en,
      },
      { accessorKey: "minClientVersionCode", header: "Min Client Code" },
      {
        accessorKey: "createdAt",
        header: "Created",
        cell: ({ row }) => (
          <Text size="xs" c="dimmed">
            {formatShortDate(row.original.createdAt)}
          </Text>
        ),
      },
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: ({ row }) => (
          <Group gap="xs">
            <ActionIcon
              variant="subtle"
              onClick={() => openEdit(row.original)}
              aria-label="Edit capability tag"
            >
              <IconEdit size={16} />
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              color="red"
              onClick={() => deleteMutation.mutate(row.original.tag)}
              aria-label="Delete capability tag"
            >
              <IconTrash size={16} />
            </ActionIcon>
          </Group>
        ),
      },
    ],
    [deleteMutation],
  );

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <div>
          <Title order={2}>Capability Tags</Title>
          <Text size="sm" c="dimmed">
            Declared store capabilities validated by Publish Invariant #5.
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={openNew}>
          Add Tag
        </Button>
      </Group>

      <DataTable
        data={tagsQuery.data?.capabilityTags ?? []}
        columns={columns}
        emptyMessage="No capability tags configured."
      />

      <Modal
        opened={modalOpen}
        onClose={() => setModalOpen(false)}
        title={
          editing ? `Edit Capability Tag: ${editing.tag}` : "New Capability Tag"
        }
      >
        <Stack gap="sm">
          {!editing ? (
            <TextInput
              label="Tag ID"
              placeholder="vulkan:1.1"
              required
              value={tag}
              onChange={(e) => setTag(e.currentTarget.value)}
            />
          ) : null}
          <TextInput
            label="Display Label (en)"
            required
            value={label}
            onChange={(e) => setLabel(e.currentTarget.value)}
          />
          <NumberInput
            label="Min Client Version Code"
            min={1}
            value={minClient}
            onChange={(val) => setMinClient(typeof val === "number" ? val : 1)}
          />
          {editing ? (
            <TextInput
              label="Audit Reason (optional)"
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
            />
          ) : null}
          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
