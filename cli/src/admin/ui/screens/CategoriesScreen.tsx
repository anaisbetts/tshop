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
import type { AdminCategory } from "@tshop/shared";
import { useMemo, useState } from "react";
import { formatShortDate, getAdminClient, mergeEnglishText } from "../api";
import { DataTable } from "../components/DataTable";

export function CategoriesScreen() {
  const queryClient = useQueryClient();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AdminCategory | null>(null);
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [sortOrder, setSortOrder] = useState<number>(10);
  const [reason, setReason] = useState("");

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => getAdminClient().listCategories(),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      if (editing) {
        return getAdminClient().updateCategory(editing.id, {
          name: mergeEnglishText(editing.name, name.trim()),
          description: description.trim()
            ? mergeEnglishText(editing.description, description.trim())
            : null,
          sortOrder,
          reason: reason.trim() || undefined,
        });
      }
      return getAdminClient().createCategory({
        id: id.trim(),
        name: { en: name.trim() },
        description: description.trim() ? { en: description.trim() } : null,
        sortOrder,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      setModalOpen(false);
      notifications.show({
        title: editing ? "Category updated" : "Category created",
        message: `Saved category "${editing ? editing.id : id}".`,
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
    mutationFn: (catId: string) => getAdminClient().deleteCategory(catId),
    onSuccess: (_res, catId) => {
      void queryClient.invalidateQueries({ queryKey: ["categories"] });
      notifications.show({
        title: "Category deleted",
        message: `Removed "${catId}".`,
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Cannot delete category",
        message: error.message,
        color: "red",
      });
    },
  });

  const openNew = (): void => {
    setEditing(null);
    setId("");
    setName("");
    setDescription("");
    setSortOrder((categoriesQuery.data?.categories.length ?? 0) * 10 + 10);
    setReason("");
    setModalOpen(true);
  };

  const openEdit = (cat: AdminCategory): void => {
    setEditing(cat);
    setId(cat.id);
    setName(cat.name.en);
    setDescription(cat.description?.en ?? "");
    setSortOrder(cat.sortOrder);
    setReason("");
    setModalOpen(true);
  };

  const columns = useMemo<Array<ColumnDef<AdminCategory>>>(
    () => [
      { accessorKey: "sortOrder", header: "Order" },
      { accessorKey: "id", header: "ID" },
      {
        id: "name",
        header: "Name (en)",
        accessorFn: (row) => row.name.en,
      },
      {
        id: "description",
        header: "Description",
        accessorFn: (row) => row.description?.en ?? "-",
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
      {
        id: "actions",
        header: "Actions",
        enableSorting: false,
        cell: ({ row }) => (
          <Group gap="xs">
            <ActionIcon
              variant="subtle"
              onClick={() => openEdit(row.original)}
              aria-label="Edit category"
            >
              <IconEdit size={16} />
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              color="red"
              onClick={() => deleteMutation.mutate(row.original.id)}
              aria-label="Delete category"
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
          <Title order={2}>Categories</Title>
          <Text size="sm" c="dimmed">
            Ordered store browse frames. Deleting a category still used by apps
            is blocked with 409.
          </Text>
        </div>
        <Button leftSection={<IconPlus size={16} />} onClick={openNew}>
          Add Category
        </Button>
      </Group>

      <DataTable
        data={categoriesQuery.data?.categories ?? []}
        columns={columns}
        emptyMessage="No categories configured."
      />

      <Modal
        opened={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Category: ${editing.id}` : "New Category"}
      >
        <Stack gap="sm">
          {!editing ? (
            <TextInput
              label="Category Slug ID"
              placeholder="pc-emulation"
              required
              value={id}
              onChange={(e) => setId(e.currentTarget.value)}
            />
          ) : null}
          <TextInput
            label="Display Name (en)"
            required
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <TextInput
            label="Description (en, optional)"
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />
          <NumberInput
            label="Sort Order"
            value={sortOrder}
            onChange={(val) => setSortOrder(typeof val === "number" ? val : 10)}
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
