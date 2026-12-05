import {
  Badge,
  Button,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  SegmentedControl,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { Dropzone } from "@mantine/dropzone";
import { notifications } from "@mantine/notifications";
import { IconCheck, IconPlus, IconUpload } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  formatBytesUi,
  formatShortDate,
  getAdminClient,
  startClientReleaseTask,
} from "../api";
import { TaskProgressModal } from "../components/TaskProgressModal";

export function ClientReleasesScreen() {
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [sourceMode, setSourceMode] = useState<"file" | "url">("file");
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [apkUrl, setApkUrl] = useState("");
  const [upstreamUrl, setUpstreamUrl] = useState("");
  const [minSupported, setMinSupported] = useState<number>(1);
  const [notes, setNotes] = useState("");
  const [setCurrent, setSetCurrent] = useState(true);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);

  const query = useQuery({
    queryKey: ["client-releases"],
    queryFn: () => getAdminClient().listClientReleases(),
  });

  const setCurrentMutation = useMutation({
    mutationFn: (versionCode: number) =>
      getAdminClient().setCurrentClientRelease(versionCode),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["client-releases"] });
      notifications.show({
        title: "Current client updated",
        message: `v${res.clientRelease.versionName} (${res.clientRelease.versionCode}) is now current.`,
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const addMutation = useMutation({
    mutationFn: () => {
      if (sourceMode === "file") {
        if (!apkFile) {
          throw new Error("Drop or select a client APK file first.");
        }
        const form = new FormData();
        form.set("file", apkFile);
        form.set("upstreamUrl", upstreamUrl.trim());
        form.set("minSupportedVersionCode", String(minSupported));
        form.set("changelog", notes);
        form.set("setCurrent", String(setCurrent));
        return startClientReleaseTask(form);
      }

      const changelogLines = notes
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      return startClientReleaseTask({
        apkUrl: apkUrl.trim(),
        upstreamUrl: upstreamUrl.trim() || apkUrl.trim(),
        minSupportedVersionCode: minSupported,
        changelog: {
          en: changelogLines.length > 0 ? changelogLines : ["Client update."],
        },
        setCurrent,
      });
    },
    onSuccess: (res) => {
      setAddOpen(false);
      setActiveTaskId(res.taskId);
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Failed to start client release",
        message: error.message,
        color: "red",
      });
    },
  });

  const releases = query.data?.clientReleases ?? [];

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <div>
          <Title order={2}>Client Releases</Title>
          <Text size="sm" c="dimmed">
            tShop Android app self-update builds and minimum supported version
            floor.
          </Text>
        </div>
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={() => setAddOpen(true)}
        >
          Add Client Release (Break-Glass)
        </Button>
      </Group>

      <Table.ScrollContainer minWidth={680}>
        <Table striped withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Status</Table.Th>
              <Table.Th>Version</Table.Th>
              <Table.Th>Min Supported</Table.Th>
              <Table.Th>Size</Table.Th>
              <Table.Th>Min SDK</Table.Th>
              <Table.Th>Released</Table.Th>
              <Table.Th>Actions</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {releases.map((rel) => (
              <Table.Tr key={rel.versionCode}>
                <Table.Td>
                  {rel.isCurrent ? (
                    <Badge color="green" leftSection={<IconCheck size={12} />}>
                      Current
                    </Badge>
                  ) : (
                    <Badge variant="light" color="gray">
                      Historical
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text fw={600} size="sm">
                    v{rel.versionName} ({rel.versionCode})
                  </Text>
                </Table.Td>
                <Table.Td>{rel.minSupportedVersionCode}</Table.Td>
                <Table.Td>{formatBytesUi(rel.sizeBytes)}</Table.Td>
                <Table.Td>API {rel.minSdk}</Table.Td>
                <Table.Td>{formatShortDate(rel.releasedAt)}</Table.Td>
                <Table.Td>
                  {!rel.isCurrent ? (
                    <Button
                      size="xs"
                      variant="light"
                      loading={setCurrentMutation.isPending}
                      onClick={() => setCurrentMutation.mutate(rel.versionCode)}
                    >
                      Set Current
                    </Button>
                  ) : null}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      <Modal
        opened={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add Client APK Release"
        size="lg"
      >
        <Stack gap="sm">
          <SegmentedControl
            value={sourceMode}
            onChange={(val) => setSourceMode(val === "url" ? "url" : "file")}
            data={[
              { label: "Upload APK File", value: "file" },
              { label: "Download from URL", value: "url" },
            ]}
          />

          {sourceMode === "file" ? (
            <Dropzone
              multiple={false}
              onDrop={(files) => setApkFile(files[0] ?? null)}
              p="md"
            >
              <Group justify="center" gap="sm">
                <IconUpload size={20} />
                <Text size="sm">
                  {apkFile
                    ? `Selected: ${apkFile.name} (${formatBytesUi(apkFile.size)})`
                    : "Drop tShop client .apk here or click to select"}
                </Text>
              </Group>
            </Dropzone>
          ) : (
            <TextInput
              label="Client APK Download URL"
              placeholder="https://github.com/..."
              required
              value={apkUrl}
              onChange={(e) => setApkUrl(e.currentTarget.value)}
            />
          )}

          <TextInput
            label="Upstream Release URL"
            placeholder="https://github.com/.../releases/tag/v1.0.0"
            required
            value={upstreamUrl}
            onChange={(e) => setUpstreamUrl(e.currentTarget.value)}
          />
          <NumberInput
            label="Min Supported Version Code"
            min={1}
            value={minSupported}
            onChange={(val) =>
              setMinSupported(typeof val === "number" ? val : 1)
            }
          />
          <Textarea
            label="Release Notes (one bullet per line)"
            minRows={3}
            value={notes}
            onChange={(e) => setNotes(e.currentTarget.value)}
          />
          <Checkbox
            label="Mark as current client release immediately"
            checked={setCurrent}
            onChange={(e) => setSetCurrent(e.currentTarget.checked)}
          />

          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={addMutation.isPending}
              onClick={() => addMutation.mutate()}
            >
              Inspect, Upload &amp; Register
            </Button>
          </Group>
        </Stack>
      </Modal>

      <TaskProgressModal
        taskId={activeTaskId}
        title="Add Client Release"
        onClose={() => setActiveTaskId(null)}
        onComplete={() => {
          void queryClient.invalidateQueries({ queryKey: ["client-releases"] });
        }}
      />
    </Stack>
  );
}
