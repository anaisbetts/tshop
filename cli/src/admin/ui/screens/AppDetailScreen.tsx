import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Code,
  ColorInput,
  Group,
  Image,
  Modal,
  MultiSelect,
  NumberInput,
  SegmentedControl,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  Switch,
  Table,
  Tabs,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { Dropzone, IMAGE_MIME_TYPE } from "@mantine/dropzone";
import { notifications } from "@mantine/notifications";
import {
  IconArrowDown,
  IconArrowLeft,
  IconArrowUp,
  IconCheck,
  IconDeviceMobile,
  IconEye,
  IconHistory,
  IconKey,
  IconPackage,
  IconPhoto,
  IconPlus,
  IconRotate,
  IconSettings,
  IconShieldCheck,
  IconTrash,
  IconUpload,
  IconX,
} from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AdminApp,
  AdminAppAsset,
  AdminAppCert,
  AdminReleaseWithVariants,
  AppStatus,
  AssetKind,
  CategoryId,
  JsonObject,
  RehostMode,
  SourceType,
} from "@tshop/shared";
import { useMemo, useState } from "react";
import type { LocalApkInspectResponse } from "../api";
import {
  formatBytesUi,
  formatShortDate,
  getAdminClient,
  inspectApkFileLocal,
  inspectApkUrlLocal,
  localArtUrl,
  mergeEnglishList,
  mergeEnglishText,
  processAppAssetFile,
  processAppAssetUrl,
  startRehostReleaseTask,
} from "../api";
import { TaskProgressModal } from "../components/TaskProgressModal";
import { LiveTilePreview, StorefrontPreviewDrawer } from "../preview-adapter";
import { navigateTo } from "../router";

type DetailTab = "metadata" | "artwork" | "releases" | "certs" | "source";

const REHOST_OPTIONS: Array<{ label: string; value: RehostMode }> = [
  { label: "Rehost APK on tShop R2", value: "rehost" },
  { label: "Landing Page Only (upstream download)", value: "landing" },
];

const SOURCE_TYPE_OPTIONS: Array<{ label: string; value: SourceType }> = [
  { label: "None (Manual)", value: "none" },
  { label: "GitHub Release", value: "github_release" },
  { label: "JSON Feed", value: "json_feed" },
  { label: "HTML Links", value: "html_links" },
  { label: "Direct URL", value: "direct_url" },
  { label: "Custom", value: "custom" },
];

export function AppDetailScreen({
  packageName,
  initialTab,
}: {
  packageName: string;
  initialTab?: string;
}) {
  const queryClient = useQueryClient();
  const activeTab = parseDetailTab(initialTab);
  const [previewOpen, setPreviewOpen] = useState(false);

  // Status / Delete modals
  const [statusModal, setStatusModal] = useState<{
    mode: "publish" | "delist" | "delete";
  } | null>(null);
  const [statusReason, setStatusReason] = useState("");
  const [immediateGc, setImmediateGc] = useState(false);

  const appQuery = useQuery({
    queryKey: ["app", packageName],
    queryFn: () => getAdminClient().getApp(packageName),
  });

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => getAdminClient().listCategories(),
  });

  const capabilityTagsQuery = useQuery({
    queryKey: ["capability-tags"],
    queryFn: () => getAdminClient().listCapabilityTags(),
  });

  const statusMutation = useMutation({
    mutationFn: async (): Promise<void> => {
      if (!statusModal) {
        throw new Error("No action selected.");
      }
      if (statusModal.mode === "delete") {
        const trimmed = statusReason.trim();
        if (!trimmed) {
          throw new Error("A deletion reason is required.");
        }
        await getAdminClient().deleteApp(packageName, { reason: trimmed });
        return;
      }
      const nextStatus: AppStatus =
        statusModal.mode === "publish" ? "published" : "delisted";
      await getAdminClient().updateAppStatus(packageName, {
        status: nextStatus,
        reason: statusReason.trim() || undefined,
        immediateGc: statusModal.mode === "delist" ? immediateGc : undefined,
      });
    },
    onSuccess: () => {
      const mode = statusModal?.mode;
      setStatusModal(null);
      setStatusReason("");
      setImmediateGc(false);
      void queryClient.invalidateQueries({ queryKey: ["apps"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      if (mode === "delete") {
        notifications.show({
          title: "App deleted",
          message: `${packageName} was deleted.`,
          color: "orange",
        });
        navigateTo("/apps");
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ["app", packageName] });
      notifications.show({
        title: mode === "publish" ? "App published" : "App delisted",
        message: `${packageName} status updated.`,
        color: mode === "publish" ? "green" : "orange",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Status update failed",
        message: error.message,
        color: "red",
      });
    },
  });

  if (appQuery.isLoading) {
    return (
      <Text size="sm" c="dimmed">
        Loading {packageName}…
      </Text>
    );
  }

  if (appQuery.error || !appQuery.data) {
    return (
      <Stack gap="sm">
        <Button
          variant="subtle"
          leftSection={<IconArrowLeft size={16} />}
          onClick={() => navigateTo("/apps")}
          w="fit-content"
        >
          Back to Apps
        </Button>
        <Alert color="red" title="Failed to load app">
          {appQuery.error?.message ?? "App not found."}
        </Alert>
      </Stack>
    );
  }

  const { app, certs, releases, assets } = appQuery.data;
  const approvedRelease =
    releases.find((r) => r.id === app.approvedReleaseId) ??
    releases.find((r) => r.state === "approved") ??
    null;

  const categoryLabel =
    categoriesQuery.data?.categories.find((c) => c.id === app.primaryCategory)
      ?.name.en ?? app.primaryCategory;

  const invalidateApp = () => {
    void queryClient.invalidateQueries({ queryKey: ["app", packageName] });
    void queryClient.invalidateQueries({ queryKey: ["apps"] });
    void queryClient.invalidateQueries({ queryKey: ["overview"] });
  };

  return (
    <Stack gap="md">
      <Group justify="space-between" align="flex-start" wrap="wrap">
        <Stack gap={4}>
          <Group gap="xs">
            <ActionIcon
              variant="subtle"
              aria-label="Back to apps"
              onClick={() => navigateTo("/apps")}
            >
              <IconArrowLeft size={18} />
            </ActionIcon>
            <Title order={2}>{app.name.en}</Title>
            <Badge
              color={
                app.status === "published"
                  ? "green"
                  : app.status === "delisted"
                    ? "red"
                    : "gray"
              }
            >
              {app.status}
            </Badge>
            <Badge variant="outline">{app.rehostMode}</Badge>
          </Group>
          <Text size="xs" c="dimmed" pl={36}>
            <code>{app.packageName}</code> · slug <code>{app.slug}</code> ·{" "}
            {app.publisher}
          </Text>
        </Stack>

        <Group gap="xs">
          <Button
            variant="default"
            leftSection={<IconDeviceMobile size={16} />}
            onClick={() => setPreviewOpen(true)}
          >
            Preview on Thor / Square
          </Button>
          {app.status !== "published" ? (
            <Button
              color="green"
              onClick={() => {
                setStatusReason("");
                setStatusModal({ mode: "publish" });
              }}
            >
              Publish App
            </Button>
          ) : (
            <Button
              color="orange"
              variant="light"
              onClick={() => {
                setStatusReason("");
                setImmediateGc(false);
                setStatusModal({ mode: "delist" });
              }}
            >
              Delist
            </Button>
          )}
          <Button
            color="red"
            variant="subtle"
            leftSection={<IconTrash size={15} />}
            onClick={() => {
              setStatusReason("");
              setStatusModal({ mode: "delete" });
            }}
          >
            Delete
          </Button>
        </Group>
      </Group>

      <Tabs
        value={activeTab}
        onChange={(val) => {
          const next = parseDetailTab(val ?? undefined);
          navigateTo(`/apps/${encodeURIComponent(packageName)}?tab=${next}`);
        }}
      >
        <Tabs.List>
          <Tabs.Tab value="metadata" leftSection={<IconSettings size={15} />}>
            Metadata &amp; Ranking
          </Tabs.Tab>
          <Tabs.Tab value="artwork" leftSection={<IconPhoto size={15} />}>
            Artwork &amp; Tile ({assets.length})
          </Tabs.Tab>
          <Tabs.Tab value="releases" leftSection={<IconPackage size={15} />}>
            Releases ({releases.length})
          </Tabs.Tab>
          <Tabs.Tab value="certs" leftSection={<IconKey size={15} />}>
            Signing Certs ({certs.filter((c) => c.revokedAt === null).length})
          </Tabs.Tab>
          <Tabs.Tab value="source" leftSection={<IconHistory size={15} />}>
            Source &amp; Audit
          </Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="metadata" pt="md">
          <MetadataTab
            key={app.updatedAt}
            app={app}
            categories={categoriesQuery.data?.categories ?? []}
            capabilityTags={capabilityTagsQuery.data?.capabilityTags ?? []}
            onSaved={invalidateApp}
          />
        </Tabs.Panel>

        <Tabs.Panel value="artwork" pt="md">
          <ArtworkTab
            key={app.updatedAt}
            app={app}
            assets={assets}
            onChanged={invalidateApp}
          />
        </Tabs.Panel>

        <Tabs.Panel value="releases" pt="md">
          <ReleasesTab
            app={app}
            releases={releases}
            onChanged={invalidateApp}
          />
        </Tabs.Panel>

        <Tabs.Panel value="certs" pt="md">
          <CertsTab
            packageName={app.packageName}
            certs={certs}
            onChanged={invalidateApp}
          />
        </Tabs.Panel>

        <Tabs.Panel value="source" pt="md">
          <SourceAndAuditTab
            key={app.updatedAt}
            app={app}
            onSaved={invalidateApp}
          />
        </Tabs.Panel>
      </Tabs>

      <StorefrontPreviewDrawer
        opened={previewOpen}
        onClose={() => setPreviewOpen(false)}
        app={app}
        assets={assets}
        approvedRelease={approvedRelease}
        categoryLabel={categoryLabel}
      />

      <Modal
        opened={statusModal !== null}
        onClose={() => setStatusModal(null)}
        title={
          statusModal?.mode === "publish"
            ? `Publish ${app.name.en}`
            : statusModal?.mode === "delist"
              ? `Delist ${app.name.en}`
              : `Delete ${app.name.en}`
        }
      >
        <Stack gap="sm">
          {statusModal?.mode === "delete" ? (
            <Alert color="red">
              Deleting removes this app record from the catalog database.
              Provide an audit reason.
            </Alert>
          ) : null}
          <TextInput
            label="Audit Reason"
            required={statusModal?.mode === "delete"}
            placeholder="Reason recorded in audit log…"
            value={statusReason}
            onChange={(e) => setStatusReason(e.currentTarget.value)}
          />
          {statusModal?.mode === "delist" ? (
            <Checkbox
              label="Schedule immediate R2 APK garbage collection"
              checked={immediateGc}
              onChange={(e) => setImmediateGc(e.currentTarget.checked)}
            />
          ) : null}
          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={() => setStatusModal(null)}>
              Cancel
            </Button>
            <Button
              color={
                statusModal?.mode === "publish"
                  ? "green"
                  : statusModal?.mode === "delist"
                    ? "orange"
                    : "red"
              }
              loading={statusMutation.isPending}
              onClick={() => statusMutation.mutate()}
            >
              Confirm
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

function MetadataTab({
  app,
  categories,
  capabilityTags,
  onSaved,
}: {
  app: AdminApp;
  categories: ReadonlyArray<{ id: CategoryId; name: { en: string } }>;
  capabilityTags: ReadonlyArray<{ tag: string; label: { en: string } }>;
  onSaved: () => void;
}) {
  const [slug, setSlug] = useState(app.slug);
  const [nameEn, setNameEn] = useState(app.name.en);
  const [publisher, setPublisher] = useState(app.publisher);
  const [summaryEn, setSummaryEn] = useState(app.summary.en);
  const [descriptionText, setDescriptionText] = useState(
    app.description.en.join("\n\n"),
  );
  const [compatText, setCompatText] = useState(
    (app.compatNotes?.en ?? []).join("\n"),
  );
  const [homepageUrl, setHomepageUrl] = useState(app.homepageUrl);
  const [primaryCategory, setPrimaryCategory] = useState<CategoryId>(
    app.primaryCategory,
  );
  const [rehostMode, setRehostMode] = useState<RehostMode>(app.rehostMode);
  const [landingUrl, setLandingUrl] = useState(app.landingUrl ?? "");
  const [landingReasonEn, setLandingReasonEn] = useState(
    app.landingReason?.en ?? "",
  );
  const [licenseSpdx, setLicenseSpdx] = useState(app.licenseSpdx);
  const [licenseNotes, setLicenseNotes] = useState(app.licenseNotes ?? "");
  const [searchTags, setSearchTags] = useState<Array<string>>(app.searchTags);
  const [capabilities, setCapabilities] = useState<Array<string>>(
    app.capabilities,
  );
  const [seedRank, setSeedRank] = useState<number>(app.seedRank);
  const [editorialPin, setEditorialPin] = useState<string>(
    app.editorialPin === null ? "" : String(app.editorialPin),
  );
  const [githubStars, setGithubStars] = useState<string>(
    app.githubStars === null ? "" : String(app.githubStars),
  );
  const [reason, setReason] = useState("");

  const saveMutation = useMutation({
    mutationFn: () => {
      const paragraphs = descriptionText
        .split(/\r?\n\s*\r?\n/)
        .map((p) => p.trim())
        .filter(Boolean);
      const compatLines = compatText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const parsedPin =
        editorialPin.trim() === "" ? null : Number.parseInt(editorialPin, 10);
      const parsedStars =
        githubStars.trim() === "" ? null : Number.parseInt(githubStars, 10);

      return getAdminClient().updateApp(app.packageName, {
        slug: slug.trim(),
        name: mergeEnglishText(app.name, nameEn.trim()),
        publisher: publisher.trim(),
        summary: mergeEnglishText(app.summary, summaryEn.trim()),
        description: mergeEnglishList(
          app.description,
          paragraphs.length > 0 ? paragraphs : [summaryEn.trim()],
        ),
        compatNotes:
          compatLines.length > 0
            ? mergeEnglishList(app.compatNotes, compatLines)
            : null,
        homepageUrl: homepageUrl.trim(),
        primaryCategory,
        rehostMode,
        landingUrl: rehostMode === "landing" ? landingUrl.trim() || null : null,
        landingReason:
          rehostMode === "landing" && landingReasonEn.trim()
            ? mergeEnglishText(app.landingReason, landingReasonEn.trim())
            : null,
        licenseSpdx: licenseSpdx.trim(),
        licenseNotes: licenseNotes.trim() || null,
        searchTags,
        capabilities,
        seedRank,
        editorialPin:
          parsedPin !== null && Number.isFinite(parsedPin) ? parsedPin : null,
        githubStars:
          parsedStars !== null &&
          Number.isFinite(parsedStars) &&
          parsedStars >= 0
            ? parsedStars
            : null,
        reason: reason.trim() || undefined,
      });
    },
    onSuccess: () => {
      setReason("");
      onSaved();
      notifications.show({
        title: "Metadata saved",
        message: `${app.name.en} updated (non-English locales preserved).`,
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

  const nonEnLocales = Object.keys(app.name).filter((k) => k !== "en");

  return (
    <Card withBorder p="md" radius="md">
      <Stack gap="sm">
        {nonEnLocales.length > 0 ? (
          <Alert color="blue" variant="light">
            Preserving existing non-English translations:{" "}
            {nonEnLocales.join(", ")}.
          </Alert>
        ) : null}

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TextInput
            label="Display Name (en)"
            value={nameEn}
            onChange={(e) => setNameEn(e.currentTarget.value)}
            required
          />
          <TextInput
            label="URL Slug"
            value={slug}
            onChange={(e) => setSlug(e.currentTarget.value)}
            required
          />
          <TextInput
            label="Publisher"
            value={publisher}
            onChange={(e) => setPublisher(e.currentTarget.value)}
            required
          />
          <TextInput
            label="Homepage URL"
            value={homepageUrl}
            onChange={(e) => setHomepageUrl(e.currentTarget.value)}
            required
          />
          <Select
            label="Primary Category"
            value={primaryCategory}
            onChange={(val) => {
              if (val) {
                setPrimaryCategory(val);
              }
            }}
            data={categories.map((c) => ({
              label: `${c.name.en} (${c.id})`,
              value: c.id,
            }))}
          />
          <Select
            label="Distribution Mode"
            value={rehostMode}
            onChange={(val) =>
              setRehostMode(val === "landing" ? "landing" : "rehost")
            }
            data={REHOST_OPTIONS}
          />
        </SimpleGrid>

        {rehostMode === "landing" ? (
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label="Landing Download URL"
              value={landingUrl}
              onChange={(e) => setLandingUrl(e.currentTarget.value)}
            />
            <TextInput
              label="Landing Reason (en)"
              value={landingReasonEn}
              onChange={(e) => setLandingReasonEn(e.currentTarget.value)}
            />
          </SimpleGrid>
        ) : null}

        <TextInput
          label="Short Summary (en)"
          value={summaryEn}
          onChange={(e) => setSummaryEn(e.currentTarget.value)}
          required
        />

        <Textarea
          label="Description Paragraphs (en - separate paragraphs with blank lines)"
          minRows={4}
          value={descriptionText}
          onChange={(e) => setDescriptionText(e.currentTarget.value)}
        />

        <Textarea
          label="Handheld Compatibility Notes (en - one bullet per line)"
          minRows={2}
          value={compatText}
          onChange={(e) => setCompatText(e.currentTarget.value)}
        />

        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <TagsInput
            label="Search Alias Keywords"
            description="Hidden search terms (not shown in the storefront UI) - e.g. console names like gamecube, wii, ps2, gcn, or upstream/fork names."
            placeholder="Type keyword and press Enter or comma"
            splitChars={[","]}
            value={searchTags}
            onChange={setSearchTags}
          />
          <MultiSelect
            label="Capability Tags"
            data={capabilityTags.map((t) => ({
              label: `${t.label.en} (${t.tag})`,
              value: t.tag,
            }))}
            value={capabilities}
            onChange={setCapabilities}
            searchable
          />
          <TextInput
            label="License SPDX"
            value={licenseSpdx}
            onChange={(e) => setLicenseSpdx(e.currentTarget.value)}
          />
          <TextInput
            label="License Notes"
            value={licenseNotes}
            onChange={(e) => setLicenseNotes(e.currentTarget.value)}
          />
          <NumberInput
            label="Seed Rank"
            value={seedRank}
            onChange={(val) => setSeedRank(typeof val === "number" ? val : 500)}
          />
          <TextInput
            label="Editorial Pin (optional integer, lower = higher)"
            placeholder="Leave blank for unpinned"
            value={editorialPin}
            onChange={(e) => setEditorialPin(e.currentTarget.value)}
          />
          <TextInput
            label="GitHub Stars (cold-start bonus; blank = no GitHub repo)"
            placeholder="Leave blank if not on GitHub"
            value={githubStars}
            onChange={(e) => setGithubStars(e.currentTarget.value)}
          />
        </SimpleGrid>

        <Group justify="space-between" align="flex-end" mt="sm" wrap="wrap">
          <TextInput
            label="Audit Reason (optional)"
            placeholder="Updated metadata / fixed tags"
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
            style={{ flex: 1, minWidth: 240 }}
          />
          <Button
            loading={saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            Save Metadata
          </Button>
        </Group>
      </Stack>
    </Card>
  );
}

function ArtworkTab({
  app,
  assets,
  onChanged,
}: {
  app: AdminApp;
  assets: ReadonlyArray<AdminAppAsset>;
  onChanged: () => void;
}) {
  const [color0, setColor0] = useState(app.backdropColors[0] ?? "#24304a");
  const [useGradient, setUseGradient] = useState(app.backdropColors.length > 1);
  const [color1, setColor1] = useState(app.backdropColors[1] ?? "#121826");
  const [angle, setAngle] = useState(app.backdropAngle);
  const [iconScale, setIconScale] = useState(app.iconScale);

  const [uploadKind, setUploadKind] = useState<AssetKind>("icon");
  const [uploadSourceUrl, setUploadSourceUrl] = useState(app.homepageUrl);
  const [uploadRights, setUploadRights] = useState("upstream_open_source");
  const [importImageUrl, setImportImageUrl] = useState("");

  const iconAsset = assets.find((a) => a.kind === "icon") ?? null;
  const featureAsset = assets.find((a) => a.kind === "feature") ?? null;
  const screenshots = useMemo(
    () =>
      [...assets]
        .filter((a) => a.kind === "screenshot")
        .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
    [assets],
  );

  const backdropColors: [string] | [string, string] = useGradient
    ? [color0, color1]
    : [color0];

  const saveStyleMutation = useMutation({
    mutationFn: () =>
      getAdminClient().updateApp(app.packageName, {
        backdropColors,
        backdropAngle: angle,
        iconScale,
        reason: "Updated tile compositor styling",
      }),
    onSuccess: () => {
      onChanged();
      notifications.show({
        title: "Tile styling saved",
        message: "Updated backdrop gradient and icon scale.",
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

  const uploadFileMutation = useMutation({
    mutationFn: (file: File) =>
      processAppAssetFile(app.packageName, {
        kind: uploadKind,
        file,
        sourceUrl: uploadSourceUrl.trim() || app.homepageUrl,
        rightsBasis: uploadRights.trim() || "upstream_open_source",
        sortOrder: uploadKind === "screenshot" ? screenshots.length : undefined,
      }),
    onSuccess: (res) => {
      onChanged();
      notifications.show({
        title: "Asset processed & uploaded",
        message: `Processed ${res.asset.kind} (${res.processed.width}x${res.processed.height} WebP).`,
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Asset upload failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const importUrlMutation = useMutation({
    mutationFn: () => {
      if (!importImageUrl.trim()) {
        throw new Error("Enter an image URL to import.");
      }
      return processAppAssetUrl(app.packageName, {
        kind: uploadKind,
        sourceImageUrl: importImageUrl.trim(),
        sourceUrl: uploadSourceUrl.trim() || importImageUrl.trim(),
        rightsBasis: uploadRights.trim() || "upstream_open_source",
        sortOrder: uploadKind === "screenshot" ? screenshots.length : undefined,
      });
    },
    onSuccess: (res) => {
      setImportImageUrl("");
      onChanged();
      notifications.show({
        title: "Asset imported",
        message: `Imported ${res.asset.kind} (${res.processed.width}x${res.processed.height} WebP).`,
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Import failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const reorderMutation = useMutation({
    mutationFn: (assetIds: Array<number>) =>
      getAdminClient().reorderAssets(app.packageName, { assetIds }),
    onSuccess: () => {
      onChanged();
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Reorder failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const deleteAssetMutation = useMutation({
    mutationFn: (assetId: number) =>
      getAdminClient().deleteAsset(app.packageName, assetId),
    onSuccess: () => {
      onChanged();
      notifications.show({
        title: "Asset deleted",
        message: "Removed asset from catalog.",
        color: "orange",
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

  const moveScreenshot = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= screenshots.length) {
      return;
    }
    const ids = screenshots.map((s) => s.id);
    const current = ids[index];
    const target = ids[nextIndex];
    if (current === undefined || target === undefined) {
      return;
    }
    ids[index] = target;
    ids[nextIndex] = current;
    reorderMutation.mutate(ids);
  };

  return (
    <Stack gap="md">
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
        <Card withBorder p="md" radius="md">
          <Stack gap="sm">
            <Title order={4}>Live Tile Compositor</Title>
            <ColorInput
              label="Primary Backdrop Color"
              value={color0}
              onChange={setColor0}
            />
            <Switch
              label="Two-stop linear gradient"
              checked={useGradient}
              onChange={(e) => setUseGradient(e.currentTarget.checked)}
            />
            {useGradient ? (
              <>
                <ColorInput
                  label="Secondary Backdrop Color"
                  value={color1}
                  onChange={setColor1}
                />
                <div>
                  <Text size="xs" fw={500} mb={4}>
                    Gradient Angle: {angle}°
                  </Text>
                  <Slider min={0} max={359} value={angle} onChange={setAngle} />
                </div>
              </>
            ) : null}
            <div>
              <Text size="xs" fw={500} mb={4}>
                Icon Scale: {iconScale.toFixed(2)}
              </Text>
              <Slider
                min={0.5}
                max={1.15}
                step={0.01}
                value={iconScale}
                onChange={setIconScale}
              />
            </div>
            <Group justify="flex-end" mt="xs">
              <Button
                loading={saveStyleMutation.isPending}
                onClick={() => saveStyleMutation.mutate()}
              >
                Save Tile Styling
              </Button>
            </Group>
          </Stack>
        </Card>

        <Card withBorder p="md" radius="md">
          <Stack gap="sm" align="center" justify="center" h="100%">
            <Text size="xs" fw={700} c="dimmed" tt="uppercase">
              Real Storefront Tile (Day &amp; Night)
            </Text>
            <Group gap="md" justify="center">
              <LiveTilePreview
                mode="day"
                focused
                tile={{
                  id: app.packageName,
                  name: app.name.en,
                  backdropColors,
                  backdropAngle: angle,
                  iconScale,
                  iconUrl: iconAsset
                    ? localArtUrl(`${iconAsset.webpSha256}.webp`)
                    : null,
                }}
              />
              <LiveTilePreview
                mode="night"
                focused
                tile={{
                  id: app.packageName,
                  name: app.name.en,
                  backdropColors,
                  backdropAngle: angle,
                  iconScale,
                  iconUrl: iconAsset
                    ? localArtUrl(`${iconAsset.webpSha256}.webp`)
                    : null,
                }}
              />
            </Group>
          </Stack>
        </Card>
      </SimpleGrid>

      <Card withBorder p="md" radius="md">
        <Stack gap="sm">
          <Group justify="space-between" wrap="wrap">
            <Title order={4}>Process &amp; Upload Artwork (Local Sharp)</Title>
            <SegmentedControl
              value={uploadKind}
              onChange={(val) =>
                setUploadKind(
                  val === "feature"
                    ? "feature"
                    : val === "screenshot"
                      ? "screenshot"
                      : "icon",
                )
              }
              data={[
                { label: "Icon (512×512)", value: "icon" },
                { label: "Feature Banner (16:9)", value: "feature" },
                { label: "Screenshot", value: "screenshot" },
              ]}
            />
          </Group>

          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
            <TextInput
              label="Provenance Source URL"
              value={uploadSourceUrl}
              onChange={(e) => setUploadSourceUrl(e.currentTarget.value)}
            />
            <TextInput
              label="Rights Basis"
              value={uploadRights}
              onChange={(e) => setUploadRights(e.currentTarget.value)}
            />
          </SimpleGrid>

          <Dropzone
            accept={IMAGE_MIME_TYPE}
            multiple={false}
            loading={uploadFileMutation.isPending}
            onDrop={(files) => {
              const first = files[0];
              if (first) {
                uploadFileMutation.mutate(first);
              }
            }}
            p="md"
          >
            <Group justify="center" gap="sm">
              <IconUpload size={20} />
              <Text size="sm">
                Drop an image here to transcode to WebP (+ thumbnail) and upload
                as <strong>{uploadKind}</strong>
              </Text>
            </Group>
          </Dropzone>

          <Group align="flex-end">
            <TextInput
              label="Or import image directly from URL"
              placeholder="https://raw.githubusercontent.com/..."
              value={importImageUrl}
              onChange={(e) => setImportImageUrl(e.currentTarget.value)}
              style={{ flex: 1 }}
            />
            <Button
              variant="light"
              loading={importUrlMutation.isPending}
              onClick={() => importUrlMutation.mutate()}
            >
              Fetch &amp; Process URL
            </Button>
          </Group>
        </Stack>
      </Card>

      <Card withBorder p="md" radius="md">
        <Title order={4} mb="sm">
          Current Assets
        </Title>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" mb="md">
          <Card withBorder p="sm">
            <Group justify="space-between" mb="xs">
              <Text fw={600} size="sm">
                Icon
              </Text>
              {iconAsset ? (
                <ActionIcon
                  color="red"
                  variant="subtle"
                  onClick={() => deleteAssetMutation.mutate(iconAsset.id)}
                >
                  <IconTrash size={15} />
                </ActionIcon>
              ) : null}
            </Group>
            {iconAsset ? (
              <Group gap="sm">
                <Image
                  src={localArtUrl(`${iconAsset.webpSha256}.webp`)}
                  w={72}
                  h={72}
                  radius="md"
                  alt="Icon"
                />
                <Stack gap={2}>
                  <Text size="xs">
                    {iconAsset.width}×{iconAsset.height}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {iconAsset.rightsBasis}
                  </Text>
                </Stack>
              </Group>
            ) : (
              <Text size="xs" c="dimmed">
                No icon uploaded yet.
              </Text>
            )}
          </Card>

          <Card withBorder p="sm">
            <Group justify="space-between" mb="xs">
              <Text fw={600} size="sm">
                Feature Graphic
              </Text>
              {featureAsset ? (
                <ActionIcon
                  color="red"
                  variant="subtle"
                  onClick={() => deleteAssetMutation.mutate(featureAsset.id)}
                >
                  <IconTrash size={15} />
                </ActionIcon>
              ) : null}
            </Group>
            {featureAsset ? (
              <Image
                src={localArtUrl(`${featureAsset.webpSha256}.webp`)}
                h={110}
                fit="contain"
                radius="md"
                alt="Feature"
              />
            ) : (
              <Text size="xs" c="dimmed">
                Optional 16:9 hero banner.
              </Text>
            )}
          </Card>
        </SimpleGrid>

        <Text fw={600} size="sm" mb="xs">
          Screenshots ({screenshots.length})
        </Text>
        {screenshots.length === 0 ? (
          <Text size="xs" c="dimmed">
            No screenshots uploaded yet.
          </Text>
        ) : (
          <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
            {screenshots.map((shot, idx) => (
              <Card key={shot.id} withBorder p="xs">
                <Image
                  src={localArtUrl(
                    shot.thumbWebpSha256
                      ? `${shot.thumbWebpSha256}.webp`
                      : `${shot.webpSha256}.webp`,
                  )}
                  h={130}
                  fit="cover"
                  radius="sm"
                  alt={`Screenshot ${idx + 1}`}
                />
                <Group justify="space-between" mt="xs">
                  <Text size="xs" c="dimmed">
                    #{idx + 1} · {shot.width}×{shot.height}
                  </Text>
                  <Group gap={4}>
                    <ActionIcon
                      size="sm"
                      variant="default"
                      disabled={idx === 0 || reorderMutation.isPending}
                      onClick={() => moveScreenshot(idx, -1)}
                    >
                      <IconArrowUp size={13} />
                    </ActionIcon>
                    <ActionIcon
                      size="sm"
                      variant="default"
                      disabled={
                        idx === screenshots.length - 1 ||
                        reorderMutation.isPending
                      }
                      onClick={() => moveScreenshot(idx, 1)}
                    >
                      <IconArrowDown size={13} />
                    </ActionIcon>
                    <ActionIcon
                      size="sm"
                      color="red"
                      variant="subtle"
                      onClick={() => deleteAssetMutation.mutate(shot.id)}
                    >
                      <IconTrash size={13} />
                    </ActionIcon>
                  </Group>
                </Group>
              </Card>
            ))}
          </SimpleGrid>
        )}
      </Card>
    </Stack>
  );
}

function ReleasesTab({
  app,
  releases,
  onChanged,
}: {
  app: AdminApp;
  releases: ReadonlyArray<AdminReleaseWithVariants>;
  onChanged: () => void;
}) {
  const [inspectOpen, setInspectOpen] = useState(false);
  const [inspectMode, setInspectMode] = useState<"file" | "url">("file");
  const [inspectFile, setInspectFile] = useState<File | null>(null);
  const [inspectUrl, setInspectUrl] = useState("");
  const [inspectResult, setInspectResult] =
    useState<LocalApkInspectResponse | null>(null);

  const [rehostOpen, setRehostOpen] = useState(false);
  const [rehostMode, setRehostMode] = useState<"file" | "url">("file");
  const [rehostFile, setRehostFile] = useState<File | null>(null);
  const [rehostUrl, setRehostUrl] = useState("");
  const [rehostUpstreamUrl, setRehostUpstreamUrl] = useState("");
  const [rehostChangelog, setRehostChangelog] = useState("");
  const [rehostPromote, setRehostPromote] = useState(true);
  const [rehostAllowAddCert, setRehostAllowAddCert] = useState(false);
  const [rehostOverrideQuarantine, setRehostOverrideQuarantine] =
    useState(false);
  const [rehostReason, setRehostReason] = useState("");
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);

  const [landingOpen, setLandingOpen] = useState(false);
  const [landingVersionName, setLandingVersionName] = useState("");
  const [landingVersionCode, setLandingVersionCode] = useState<string>("");
  const [landingUpstreamUrl, setLandingUpstreamUrl] = useState(
    app.landingUrl ?? app.homepageUrl,
  );
  const [landingChangelog, setLandingChangelog] = useState("");
  const [landingPromote, setLandingPromote] = useState(true);

  const [reportRelease, setReportRelease] =
    useState<AdminReleaseWithVariants | null>(null);
  const [reasonAction, setReasonAction] = useState<{
    kind: "promote" | "reject" | "rollback";
    release: AdminReleaseWithVariants;
  } | null>(null);
  const [actionReason, setActionReason] = useState("");

  const inspectMutation = useMutation({
    mutationFn: () => {
      if (inspectMode === "file") {
        if (!inspectFile) {
          throw new Error("Drop or select an APK file.");
        }
        return inspectApkFileLocal(inspectFile, app.packageName);
      }
      if (!inspectUrl.trim()) {
        throw new Error("Enter an APK URL.");
      }
      return inspectApkUrlLocal(inspectUrl.trim(), app.packageName);
    },
    onSuccess: (res) => {
      setInspectResult(res);
    },
    onError: (error: Error) => {
      notifications.show({
        title: "APK inspection failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const rehostMutation = useMutation({
    mutationFn: () => {
      if (rehostMode === "file") {
        if (!rehostFile) {
          throw new Error("Drop or select an APK file.");
        }
        const form = new FormData();
        form.set("file", rehostFile);
        form.set("upstreamUrl", rehostUpstreamUrl.trim());
        form.set("changelog", rehostChangelog);
        form.set("promote", String(rehostPromote));
        form.set("allowAddCert", String(rehostAllowAddCert));
        form.set("overrideQuarantine", String(rehostOverrideQuarantine));
        if (rehostReason.trim()) {
          form.set("reason", rehostReason.trim());
        }
        return startRehostReleaseTask(app.packageName, form);
      }
      if (!rehostUrl.trim()) {
        throw new Error("Enter an APK download URL.");
      }
      const lines = rehostChangelog
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const payload: JsonObject = {
        apkUrl: rehostUrl.trim(),
        upstreamUrl: rehostUpstreamUrl.trim() || rehostUrl.trim(),
        changelog: lines.length > 0 ? { en: lines } : null,
        promote: rehostPromote,
        allowAddCert: rehostAllowAddCert,
        overrideQuarantine: rehostOverrideQuarantine,
      };
      if (rehostReason.trim()) {
        payload.reason = rehostReason.trim();
      }
      return startRehostReleaseTask(app.packageName, payload);
    },
    onSuccess: (res) => {
      setRehostOpen(false);
      setActiveTaskId(res.taskId);
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Rehost start failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const landingMutation = useMutation({
    mutationFn: () => {
      if (!landingVersionName.trim()) {
        throw new Error("Version name is required.");
      }
      const parsedCode =
        landingVersionCode.trim() === ""
          ? null
          : Number.parseInt(landingVersionCode, 10);
      const lines = landingChangelog
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      return getAdminClient().createRelease(app.packageName, {
        versionName: landingVersionName.trim(),
        versionCode:
          parsedCode !== null && Number.isFinite(parsedCode)
            ? parsedCode
            : null,
        releasedAt: new Date().toISOString(),
        changelog: lines.length > 0 ? { en: lines } : null,
        promote: landingPromote,
        variants: [
          {
            sha256: "0".repeat(64),
            sizeBytes: 0,
            abis: ["universal"],
            minSdk: 24,
            targetSdk: 34,
            upstreamUrl: landingUpstreamUrl.trim() || app.homepageUrl,
          },
        ],
      });
    },
    onSuccess: () => {
      setLandingOpen(false);
      setLandingVersionName("");
      setLandingVersionCode("");
      setLandingChangelog("");
      onChanged();
      notifications.show({
        title: "Landing release created",
        message: "Release saved.",
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Create failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const releaseActionMutation = useMutation({
    mutationFn: async (): Promise<void> => {
      if (!reasonAction) {
        throw new Error("No release selected.");
      }
      const trimmed = actionReason.trim();
      if (reasonAction.kind === "promote") {
        await getAdminClient().promoteRelease(
          app.packageName,
          reasonAction.release.id,
          {
            overrideQuarantine: reasonAction.release.state === "quarantined",
            reason: trimmed || undefined,
          },
        );
        return;
      }
      if (reasonAction.kind === "reject") {
        if (!trimmed) {
          throw new Error("A rejection reason is required.");
        }
        await getAdminClient().rejectRelease(
          app.packageName,
          reasonAction.release.id,
          { reason: trimmed },
        );
        return;
      }
      if (!trimmed) {
        throw new Error("A rollback reason is required.");
      }
      await getAdminClient().rollbackApp(app.packageName, {
        reason: trimmed,
      });
    },
    onSuccess: () => {
      setReasonAction(null);
      setActionReason("");
      onChanged();
      notifications.show({
        title: "Release updated",
        message: "Release state changed.",
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Action failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const deleteReleaseMutation = useMutation({
    mutationFn: (releaseId: number) =>
      getAdminClient().deleteRelease(app.packageName, releaseId),
    onSuccess: () => {
      onChanged();
      notifications.show({
        title: "Release deleted",
        message: "Removed release.",
        color: "orange",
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

  return (
    <Stack gap="md">
      <Group justify="space-between" wrap="wrap">
        <Text size="sm" c="dimmed">
          Current active release:{" "}
          <strong>
            {app.approvedReleaseId ? `#${app.approvedReleaseId}` : "None"}
          </strong>
        </Text>
        <Group gap="xs">
          <Button
            variant="default"
            leftSection={<IconShieldCheck size={16} />}
            onClick={() => {
              setInspectResult(null);
              setInspectOpen(true);
            }}
          >
            Inspect APK (Dry-Run)
          </Button>
          {app.rehostMode === "rehost" ? (
            <Button
              leftSection={<IconPlus size={16} />}
              onClick={() => setRehostOpen(true)}
            >
              Rehost APK Release
            </Button>
          ) : (
            <Button
              leftSection={<IconPlus size={16} />}
              onClick={() => setLandingOpen(true)}
            >
              Add Landing Release
            </Button>
          )}
        </Group>
      </Group>

      <Table.ScrollContainer minWidth={720}>
        <Table striped withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>ID</Table.Th>
              <Table.Th>Version</Table.Th>
              <Table.Th>State</Table.Th>
              <Table.Th>Variants</Table.Th>
              <Table.Th>Released</Table.Th>
              <Table.Th>Actions</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {releases.map((rel) => {
              const isCurrent = rel.id === app.approvedReleaseId;
              const isRollbackTarget = rel.id === app.previousReleaseId;
              return (
                <Table.Tr key={rel.id}>
                  <Table.Td>
                    <Group gap={6}>
                      <Text size="sm">#{rel.id}</Text>
                      {isCurrent ? (
                        <Badge size="xs" color="blue">
                          current
                        </Badge>
                      ) : null}
                    </Group>
                  </Table.Td>
                  <Table.Td>
                    <Text fw={600} size="sm">
                      v{rel.versionName}
                    </Text>
                    <Text size="xs" c="dimmed">
                      code {rel.versionCode ?? "-"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Badge
                      color={
                        rel.state === "approved"
                          ? "green"
                          : rel.state === "quarantined"
                            ? "red"
                            : rel.state === "rejected"
                              ? "gray"
                              : "yellow"
                      }
                    >
                      {rel.state}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Stack gap={2}>
                      {rel.variants.map((v) => (
                        <Text key={v.id} size="xs">
                          {v.abis.join(", ")} · {formatBytesUi(v.sizeBytes)} ·
                          API {v.minSdk}+
                        </Text>
                      ))}
                    </Stack>
                  </Table.Td>
                  <Table.Td>{formatShortDate(rel.releasedAt)}</Table.Td>
                  <Table.Td>
                    <Group gap={6} wrap="nowrap">
                      <ActionIcon
                        variant="default"
                        aria-label="Validation report"
                        onClick={() => setReportRelease(rel)}
                      >
                        <IconEye size={14} />
                      </ActionIcon>
                      {!isCurrent && rel.state !== "rejected" ? (
                        <Button
                          size="xs"
                          color="green"
                          variant="light"
                          leftSection={<IconCheck size={13} />}
                          onClick={() => {
                            setActionReason("");
                            setReasonAction({
                              kind: isRollbackTarget ? "rollback" : "promote",
                              release: rel,
                            });
                          }}
                        >
                          {isRollbackTarget
                            ? "Rollback To"
                            : rel.state === "quarantined"
                              ? "Override & Promote"
                              : "Promote"}
                        </Button>
                      ) : null}
                      {rel.state === "quarantined" ||
                      rel.state === "candidate" ? (
                        <Button
                          size="xs"
                          color="red"
                          variant="subtle"
                          leftSection={<IconX size={13} />}
                          onClick={() => {
                            setActionReason("");
                            setReasonAction({ kind: "reject", release: rel });
                          }}
                        >
                          Reject
                        </Button>
                      ) : null}
                      {!isCurrent ? (
                        <ActionIcon
                          color="red"
                          variant="subtle"
                          aria-label="Delete release"
                          onClick={() => deleteReleaseMutation.mutate(rel.id)}
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      ) : null}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      {/* Inspect APK Modal */}
      <Modal
        opened={inspectOpen}
        onClose={() => setInspectOpen(false)}
        title="Inspect APK Locally (11-Gate Validation Dry-Run)"
        size="xl"
      >
        <Stack gap="sm">
          <SegmentedControl
            value={inspectMode}
            onChange={(val) => setInspectMode(val === "url" ? "url" : "file")}
            data={[
              { label: "Local File", value: "file" },
              { label: "Download URL", value: "url" },
            ]}
          />
          {inspectMode === "file" ? (
            <Dropzone
              multiple={false}
              onDrop={(files) => setInspectFile(files[0] ?? null)}
              p="md"
            >
              <Text size="sm" ta="center">
                {inspectFile
                  ? `${inspectFile.name} (${formatBytesUi(inspectFile.size)})`
                  : "Drop .apk here to inspect locally"}
              </Text>
            </Dropzone>
          ) : (
            <TextInput
              label="APK URL"
              placeholder="https://github.com/..."
              value={inspectUrl}
              onChange={(e) => setInspectUrl(e.currentTarget.value)}
            />
          )}
          <Group justify="flex-end">
            <Button
              loading={inspectMutation.isPending}
              onClick={() => inspectMutation.mutate()}
            >
              Run Local Inspection
            </Button>
          </Group>

          {inspectResult ? (
            <Stack gap="xs">
              <Group gap="xs">
                <Badge color="blue">{inspectResult.packageName}</Badge>
                <Badge variant="outline">
                  v{inspectResult.versionName} (code{" "}
                  {inspectResult.versionCode ?? "-"})
                </Badge>
                <Badge variant="light">
                  {formatBytesUi(inspectResult.sizeBytes)}
                </Badge>
                <Badge
                  color={
                    inspectResult.validation?.outcome === "approved"
                      ? "green"
                      : inspectResult.validation?.outcome === "quarantined"
                        ? "orange"
                        : "red"
                  }
                >
                  {inspectResult.validation?.outcome ?? "inspected"}
                </Badge>
              </Group>
              <Text size="xs">
                SHA-256: <code>{inspectResult.sha256}</code>
              </Text>
              <Text size="xs">
                Certs:{" "}
                <code>
                  {inspectResult.signature.certFingerprints.join(", ") ||
                    "none"}
                </code>
              </Text>
              <Code block>
                {JSON.stringify(
                  inspectResult.validation ?? inspectResult,
                  null,
                  2,
                )}
              </Code>
            </Stack>
          ) : null}
        </Stack>
      </Modal>

      {/* Rehost APK Modal */}
      <Modal
        opened={rehostOpen}
        onClose={() => setRehostOpen(false)}
        title={`Rehost APK Release - ${app.name.en}`}
        size="lg"
      >
        <Stack gap="sm">
          <SegmentedControl
            value={rehostMode}
            onChange={(val) => setRehostMode(val === "url" ? "url" : "file")}
            data={[
              { label: "Upload APK File", value: "file" },
              { label: "Download from URL", value: "url" },
            ]}
          />
          {rehostMode === "file" ? (
            <Dropzone
              multiple={false}
              onDrop={(files) => setRehostFile(files[0] ?? null)}
              p="md"
            >
              <Text size="sm" ta="center">
                {rehostFile
                  ? `${rehostFile.name} (${formatBytesUi(rehostFile.size)})`
                  : "Drop .apk here to inspect, upload to R2, and register"}
              </Text>
            </Dropzone>
          ) : (
            <TextInput
              label="APK Download URL"
              placeholder="https://github.com/..."
              required
              value={rehostUrl}
              onChange={(e) => setRehostUrl(e.currentTarget.value)}
            />
          )}
          <TextInput
            label="Upstream Release Page / Download URL"
            placeholder="https://github.com/.../releases/tag/..."
            value={rehostUpstreamUrl}
            onChange={(e) => setRehostUpstreamUrl(e.currentTarget.value)}
          />
          <Textarea
            label="Changelog (one bullet per line)"
            minRows={3}
            value={rehostChangelog}
            onChange={(e) => setRehostChangelog(e.currentTarget.value)}
          />
          <Checkbox
            label="Promote immediately if all 11 gates pass"
            checked={rehostPromote}
            onChange={(e) => setRehostPromote(e.currentTarget.checked)}
          />
          <Checkbox
            label="Trust APK signing certificate if not yet pinned (--allow-add-cert)"
            checked={rehostAllowAddCert}
            onChange={(e) => setRehostAllowAddCert(e.currentTarget.checked)}
          />
          <Checkbox
            label="Override quarantine gates if flagged (--override-quarantine)"
            checked={rehostOverrideQuarantine}
            onChange={(e) =>
              setRehostOverrideQuarantine(e.currentTarget.checked)
            }
          />
          {rehostAllowAddCert || rehostOverrideQuarantine ? (
            <TextInput
              label="Audit Reason"
              required
              placeholder="Verified upstream signing key / expected gate…"
              value={rehostReason}
              onChange={(e) => setRehostReason(e.currentTarget.value)}
            />
          ) : null}
          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={() => setRehostOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={rehostMutation.isPending}
              onClick={() => rehostMutation.mutate()}
            >
              Start Rehost Pipeline
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Landing Release Modal */}
      <Modal
        opened={landingOpen}
        onClose={() => setLandingOpen(false)}
        title="Add Landing Release"
      >
        <Stack gap="sm">
          <TextInput
            label="Version Name"
            placeholder="1.0.0"
            required
            value={landingVersionName}
            onChange={(e) => setLandingVersionName(e.currentTarget.value)}
          />
          <TextInput
            label="Version Code (optional)"
            value={landingVersionCode}
            onChange={(e) => setLandingVersionCode(e.currentTarget.value)}
          />
          <TextInput
            label="Upstream URL"
            value={landingUpstreamUrl}
            onChange={(e) => setLandingUpstreamUrl(e.currentTarget.value)}
          />
          <Textarea
            label="Changelog (one bullet per line)"
            minRows={3}
            value={landingChangelog}
            onChange={(e) => setLandingChangelog(e.currentTarget.value)}
          />
          <Checkbox
            label="Promote immediately"
            checked={landingPromote}
            onChange={(e) => setLandingPromote(e.currentTarget.checked)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setLandingOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={landingMutation.isPending}
              onClick={() => landingMutation.mutate()}
            >
              Create Landing Release
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Validation Report Modal */}
      <Modal
        opened={reportRelease !== null}
        onClose={() => setReportRelease(null)}
        title={`Validation Report - Release #${reportRelease?.id ?? ""}`}
        size="lg"
      >
        <Code block>
          {JSON.stringify(reportRelease?.validationReport ?? {}, null, 2)}
        </Code>
      </Modal>

      {/* Promote / Reject / Rollback Modal */}
      <Modal
        opened={reasonAction !== null}
        onClose={() => setReasonAction(null)}
        title={
          reasonAction?.kind === "promote"
            ? `Promote Release #${reasonAction.release.id}`
            : reasonAction?.kind === "reject"
              ? `Reject Release #${reasonAction.release.id}`
              : `Rollback to Release #${reasonAction?.release.id ?? ""}`
        }
      >
        <Stack gap="sm">
          <TextInput
            label="Audit Reason"
            required={
              reasonAction?.kind !== "promote" ||
              reasonAction.release.state === "quarantined"
            }
            value={actionReason}
            onChange={(e) => setActionReason(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setReasonAction(null)}>
              Cancel
            </Button>
            <Button
              leftSection={
                reasonAction?.kind === "rollback" ? (
                  <IconRotate size={14} />
                ) : undefined
              }
              color={reasonAction?.kind === "reject" ? "red" : "green"}
              loading={releaseActionMutation.isPending}
              onClick={() => releaseActionMutation.mutate()}
            >
              Confirm
            </Button>
          </Group>
        </Stack>
      </Modal>

      <TaskProgressModal
        taskId={activeTaskId}
        title="Rehost APK Release"
        onClose={() => setActiveTaskId(null)}
        onComplete={onChanged}
      />
    </Stack>
  );
}

function CertsTab({
  packageName,
  certs,
  onChanged,
}: {
  packageName: string;
  certs: ReadonlyArray<AdminAppCert>;
  onChanged: () => void;
}) {
  const [addOpen, setAddOpen] = useState(false);
  const [fingerprint, setFingerprint] = useState("");
  const [label, setLabel] = useState("upstream release key");
  const [reason, setReason] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<AdminAppCert | null>(null);
  const [revokeReason, setRevokeReason] = useState("");

  const addMutation = useMutation({
    mutationFn: () => {
      const normalized = fingerprint.replaceAll(/[:\s-]/g, "").toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(normalized)) {
        throw new Error(
          "Fingerprint must be a 64-character hex SHA-256 digest (colons/spaces allowed).",
        );
      }
      if (!reason.trim()) {
        throw new Error("An audit reason is required.");
      }
      return getAdminClient().addCert(packageName, {
        sha256Fingerprint: normalized,
        label: label.trim() || "signing key",
        reason: reason.trim(),
      });
    },
    onSuccess: () => {
      setAddOpen(false);
      setFingerprint("");
      setReason("");
      onChanged();
      notifications.show({
        title: "Certificate pinned",
        message: "Added trusted APK signing certificate.",
        color: "green",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Add cert failed",
        message: error.message,
        color: "red",
      });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: () => {
      if (!revokeTarget) {
        throw new Error("No certificate selected.");
      }
      if (!revokeReason.trim()) {
        throw new Error("A revocation reason is required.");
      }
      return getAdminClient().revokeCert(packageName, revokeTarget.id, {
        reason: revokeReason.trim(),
      });
    },
    onSuccess: () => {
      setRevokeTarget(null);
      setRevokeReason("");
      onChanged();
      notifications.show({
        title: "Certificate revoked",
        message: "Certificate marked revoked.",
        color: "orange",
      });
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Revoke failed",
        message: error.message,
        color: "red",
      });
    },
  });

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Text size="sm" c="dimmed">
          Pinned SHA-256 signing certificates verified on every APK ingest
          (including v3.1 rotation chains).
        </Text>
        <Button
          leftSection={<IconPlus size={16} />}
          onClick={() => setAddOpen(true)}
        >
          Pin Certificate
        </Button>
      </Group>

      <Table.ScrollContainer minWidth={680}>
        <Table striped withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Status</Table.Th>
              <Table.Th>Label</Table.Th>
              <Table.Th>SHA-256 Fingerprint</Table.Th>
              <Table.Th>Added</Table.Th>
              <Table.Th>Actions</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {certs.map((cert) => (
              <Table.Tr key={cert.id}>
                <Table.Td>
                  {cert.revokedAt ? (
                    <Badge color="red" variant="light">
                      revoked
                    </Badge>
                  ) : (
                    <Badge color="green" variant="light">
                      active
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{cert.label}</Table.Td>
                <Table.Td>
                  <code style={{ fontSize: 11 }}>{cert.sha256Fingerprint}</code>
                </Table.Td>
                <Table.Td>{formatShortDate(cert.createdAt)}</Table.Td>
                <Table.Td>
                  {!cert.revokedAt ? (
                    <Button
                      size="xs"
                      color="red"
                      variant="light"
                      onClick={() => {
                        setRevokeReason("");
                        setRevokeTarget(cert);
                      }}
                    >
                      Revoke
                    </Button>
                  ) : (
                    <Text size="xs" c="dimmed">
                      {cert.revokedReason ?? "Revoked"}
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>

      <Modal
        opened={addOpen}
        onClose={() => setAddOpen(false)}
        title="Pin APK Signing Certificate"
      >
        <Stack gap="sm">
          <TextInput
            label="SHA-256 Fingerprint"
            placeholder="64 hex chars (colons/spaces stripped automatically)"
            required
            value={fingerprint}
            onChange={(e) => setFingerprint(e.currentTarget.value)}
          />
          <TextInput
            label="Label"
            value={label}
            onChange={(e) => setLabel(e.currentTarget.value)}
          />
          <TextInput
            label="Audit Reason"
            placeholder="Verified against upstream GitHub release"
            required
            value={reason}
            onChange={(e) => setReason(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setAddOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={addMutation.isPending}
              onClick={() => addMutation.mutate()}
            >
              Pin Certificate
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        title={`Revoke Certificate #${revokeTarget?.id ?? ""}`}
      >
        <Stack gap="sm">
          <Text size="sm">
            Revoking prevents future releases signed with this key from passing
            auto-approval.
          </Text>
          <TextInput
            label="Revocation Reason"
            required
            value={revokeReason}
            onChange={(e) => setRevokeReason(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setRevokeTarget(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={revokeMutation.isPending}
              onClick={() => revokeMutation.mutate()}
            >
              Revoke Certificate
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}

function SourceAndAuditTab({
  app,
  onSaved,
}: {
  app: AdminApp;
  onSaved: () => void;
}) {
  const [sourceType, setSourceType] = useState<SourceType>(app.sourceType);
  const [configJson, setConfigJson] = useState(
    JSON.stringify(app.sourceConfig ?? {}, null, 2),
  );
  const [reason, setReason] = useState("");

  const auditQuery = useQuery({
    queryKey: ["audit-log", "app", app.packageName],
    queryFn: () =>
      getAdminClient().listAuditLog({
        packageName: app.packageName,
        limit: 30,
      }),
  });

  const saveSourceMutation = useMutation({
    mutationFn: () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(configJson);
      } catch {
        throw new Error("Source config must be valid JSON.");
      }
      if (!isJsonObjectValue(parsed)) {
        throw new Error("Source config must be a JSON object.");
      }
      return getAdminClient().updateApp(app.packageName, {
        sourceType,
        sourceConfig: parsed,
        reason: reason.trim() || "Updated ingest source configuration",
      });
    },
    onSuccess: () => {
      setReason("");
      onSaved();
      notifications.show({
        title: "Source config saved",
        message: "Updated ingest configuration.",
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

  return (
    <Stack gap="md">
      <Card withBorder p="md" radius="md">
        <Stack gap="sm">
          <Title order={4}>Upstream Ingest Configuration</Title>
          <Select
            label="Source Type"
            value={sourceType}
            onChange={(val) => setSourceType(parseSourceType(val))}
            data={SOURCE_TYPE_OPTIONS}
          />
          <Textarea
            label="Source Config JSON"
            autosize
            minRows={4}
            styles={{ input: { fontFamily: "monospace", fontSize: 12 } }}
            value={configJson}
            onChange={(e) => setConfigJson(e.currentTarget.value)}
          />
          <Group align="flex-end">
            <TextInput
              label="Audit Reason"
              placeholder="Configured GitHub Releases source"
              value={reason}
              onChange={(e) => setReason(e.currentTarget.value)}
              style={{ flex: 1 }}
            />
            <Button
              loading={saveSourceMutation.isPending}
              onClick={() => saveSourceMutation.mutate()}
            >
              Save Source Config
            </Button>
          </Group>
        </Stack>
      </Card>

      <Card withBorder p="md" radius="md">
        <Title order={4} mb="sm">
          Package Audit Trail
        </Title>
        <Table striped withTableBorder>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>When</Table.Th>
              <Table.Th>Actor</Table.Th>
              <Table.Th>Action</Table.Th>
              <Table.Th>Reason</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(auditQuery.data?.entries ?? []).map((entry) => (
              <Table.Tr key={entry.id}>
                <Table.Td>{formatShortDate(entry.createdAt)}</Table.Td>
                <Table.Td>{entry.actor}</Table.Td>
                <Table.Td>
                  <Badge variant="light">{entry.action}</Badge>
                </Table.Td>
                <Table.Td>{entry.reason ?? "-"}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>
    </Stack>
  );
}

function parseDetailTab(value: string | undefined): DetailTab {
  switch (value) {
    case "metadata":
    case "artwork":
    case "releases":
    case "certs":
    case "source":
      return value;
    default:
      return "metadata";
  }
}

function parseSourceType(value: string | null): SourceType {
  switch (value) {
    case "github_release":
    case "json_feed":
    case "html_links":
    case "direct_url":
    case "custom":
    case "none":
      return value;
    default:
      return "none";
  }
}

function isJsonObjectValue(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
