import {
  Button,
  Card,
  ColorInput,
  Group,
  MultiSelect,
  NumberInput,
  Select,
  SimpleGrid,
  Slider,
  Stack,
  TagsInput,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconArrowLeft, IconPlus } from "@tabler/icons-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RehostMode, SourceType } from "@tshop/shared";
import { useState } from "react";
import { getAdminClient } from "../api";
import { LiveTilePreview } from "../preview-adapter";
import { navigateTo } from "../router";

export function NewAppScreen() {
  const queryClient = useQueryClient();
  const [packageName, setPackageName] = useState("");
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [publisher, setPublisher] = useState("");
  const [homepageUrl, setHomepageUrl] = useState("");
  const [primaryCategory, setPrimaryCategory] = useState("emulators");
  const [licenseSpdx, setLicenseSpdx] = useState("GPL-3.0-only");
  const [rehostMode, setRehostMode] = useState<RehostMode>("rehost");
  const [landingUrl, setLandingUrl] = useState("");
  const [landingReason, setLandingReason] = useState("");
  const [searchTags, setSearchTags] = useState<Array<string>>([]);
  const [capabilities, setCapabilities] = useState<Array<string>>([]);
  const [sourceType, setSourceType] = useState<SourceType>("github_release");
  const [seedRank, setSeedRank] = useState<number>(100);
  const [githubStars, setGithubStars] = useState<string>("");
  const [color1, setColor1] = useState("#2b3142");
  const [color2, setColor2] = useState("#181c26");
  const [backdropAngle, setBackdropAngle] = useState(160);
  const [iconScale, setIconScale] = useState(1);

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => getAdminClient().listCategories(),
  });
  const tagsQuery = useQuery({
    queryKey: ["capability-tags"],
    queryFn: () => getAdminClient().listCapabilityTags(),
  });

  const createMutation = useMutation({
    mutationFn: () => {
      const descLines = description
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      const colors: [string] | [string, string] = color2.trim()
        ? [color1.trim(), color2.trim()]
        : [color1.trim()];

      const parsedStars =
        githubStars.trim() === "" ? null : Number.parseInt(githubStars, 10);

      return getAdminClient().createApp({
        packageName: packageName.trim(),
        slug: slug.trim(),
        rehostMode,
        landingUrl: rehostMode === "landing" ? landingUrl.trim() || null : null,
        landingReason:
          rehostMode === "landing" && landingReason.trim()
            ? { en: landingReason.trim() }
            : null,
        name: { en: name.trim() },
        summary: { en: summary.trim() },
        description: {
          en: descLines.length > 0 ? descLines : [summary.trim()],
        },
        publisher: publisher.trim(),
        homepageUrl: homepageUrl.trim(),
        primaryCategory,
        searchTags,
        capabilities,
        backdropColors: colors,
        backdropAngle,
        iconScale,
        seedRank,
        githubStars:
          parsedStars !== null &&
          Number.isFinite(parsedStars) &&
          parsedStars >= 0
            ? parsedStars
            : null,
        sourceType,
        sourceConfig: {},
        licenseSpdx: licenseSpdx.trim(),
      });
    },
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["apps"] });
      void queryClient.invalidateQueries({ queryKey: ["overview"] });
      notifications.show({
        title: "App created",
        message: `${res.app.name.en} created in draft status.`,
        color: "green",
      });
      navigateTo(`/apps/${encodeURIComponent(res.app.packageName)}`);
    },
    onError: (error: Error) => {
      notifications.show({
        title: "Failed to create app",
        message: error.message,
        color: "red",
      });
    },
  });

  return (
    <Stack gap="lg">
      <Group justify="space-between">
        <Group gap="sm">
          <Button
            variant="subtle"
            leftSection={<IconArrowLeft size={16} />}
            onClick={() => navigateTo("/apps")}
          >
            Back
          </Button>
          <Title order={2}>New App</Title>
        </Group>
        <Button
          leftSection={<IconPlus size={16} />}
          loading={createMutation.isPending}
          onClick={() => createMutation.mutate()}
        >
          Create Draft App
        </Button>
      </Group>

      <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="md">
        <Card withBorder p="md" style={{ gridColumn: "span 2" }}>
          <Stack gap="sm">
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="Android Package Name"
                placeholder="org.example.app"
                required
                value={packageName}
                onChange={(e) => setPackageName(e.currentTarget.value)}
              />
              <TextInput
                label="URL Slug"
                placeholder="example-app"
                required
                value={slug}
                onChange={(e) => setSlug(e.currentTarget.value)}
              />
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TextInput
                label="Display Name (en)"
                required
                value={name}
                onChange={(e) => setName(e.currentTarget.value)}
              />
              <TextInput
                label="Publisher"
                required
                value={publisher}
                onChange={(e) => setPublisher(e.currentTarget.value)}
              />
            </SimpleGrid>

            <TextInput
              label="One-line Summary (en)"
              required
              value={summary}
              onChange={(e) => setSummary(e.currentTarget.value)}
            />

            <Textarea
              label="Description paragraphs (one per line)"
              minRows={4}
              required
              value={description}
              onChange={(e) => setDescription(e.currentTarget.value)}
            />

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <TextInput
                label="Homepage URL"
                placeholder="https://example.org"
                required
                value={homepageUrl}
                onChange={(e) => setHomepageUrl(e.currentTarget.value)}
              />
              <Select
                label="Primary Category"
                required
                value={primaryCategory}
                onChange={(val) => setPrimaryCategory(val ?? "emulators")}
                data={(categoriesQuery.data?.categories ?? []).map((c) => ({
                  label: c.name.en,
                  value: c.id,
                }))}
              />
              <TextInput
                label="SPDX License"
                required
                value={licenseSpdx}
                onChange={(e) => setLicenseSpdx(e.currentTarget.value)}
              />
            </SimpleGrid>

            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <Select
                label="Distribution Mode"
                value={rehostMode}
                onChange={(val) =>
                  setRehostMode(val === "landing" ? "landing" : "rehost")
                }
                data={[
                  { label: "Rehost APK on R2", value: "rehost" },
                  { label: "Landing Page (external)", value: "landing" },
                ]}
              />
              <Select
                label="Upstream Source Type"
                value={sourceType}
                onChange={(val) => setSourceType(parseSourceType(val))}
                data={[
                  { label: "GitHub Release", value: "github_release" },
                  { label: "JSON Feed", value: "json_feed" },
                  { label: "HTML Links", value: "html_links" },
                  { label: "Direct URL", value: "direct_url" },
                  { label: "Custom", value: "custom" },
                  { label: "None", value: "none" },
                ]}
              />
              <NumberInput
                label="Seed Rank"
                min={1}
                value={seedRank}
                onChange={(val) =>
                  setSeedRank(typeof val === "number" ? val : 100)
                }
              />
              <TextInput
                label="GitHub Stars (optional)"
                placeholder="Blank if no GitHub repo"
                value={githubStars}
                onChange={(e) => setGithubStars(e.currentTarget.value)}
              />
            </SimpleGrid>

            {rehostMode === "landing" ? (
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label="Landing Download URL"
                  placeholder="https://publisher.example/download"
                  value={landingUrl}
                  onChange={(e) => setLandingUrl(e.currentTarget.value)}
                />
                <TextInput
                  label="Landing Reason (en)"
                  placeholder="Requires Play Store or publisher login"
                  value={landingReason}
                  onChange={(e) => setLandingReason(e.currentTarget.value)}
                />
              </SimpleGrid>
            ) : null}

            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
              <TagsInput
                label="Search Alias Keywords"
                description="Hidden search terms (not shown in the storefront UI) - e.g. gamecube, wii, gcn, ps2, gba."
                placeholder="Type keyword and press Enter or comma"
                splitChars={[","]}
                value={searchTags}
                onChange={setSearchTags}
              />
              <MultiSelect
                label="Capabilities"
                value={capabilities}
                onChange={setCapabilities}
                data={(tagsQuery.data?.capabilityTags ?? []).map((t) => ({
                  label: `${t.tag} - ${t.label.en}`,
                  value: t.tag,
                }))}
              />
            </SimpleGrid>
          </Stack>
        </Card>

        <Card withBorder p="md">
          <Stack gap="md">
            <Title order={4}>Tile Backdrop</Title>
            <Group justify="center" gap="md">
              <LiveTilePreview
                mode="day"
                tile={{
                  id: packageName || "preview",
                  name: name || "Preview",
                  backdropColors: color2 ? [color1, color2] : [color1],
                  backdropAngle,
                  iconScale,
                  iconUrl: null,
                }}
              />
              <LiveTilePreview
                mode="night"
                tile={{
                  id: packageName || "preview",
                  name: name || "Preview",
                  backdropColors: color2 ? [color1, color2] : [color1],
                  backdropAngle,
                  iconScale,
                  iconUrl: null,
                }}
              />
            </Group>
            <ColorInput
              label="Primary Color"
              value={color1}
              onChange={setColor1}
            />
            <ColorInput
              label="Secondary Color (optional gradient)"
              value={color2}
              onChange={setColor2}
            />
            <div>
              <Text size="xs" fw={500} mb={4}>
                Gradient Angle: {backdropAngle}°
              </Text>
              <Slider
                min={0}
                max={360}
                value={backdropAngle}
                onChange={setBackdropAngle}
              />
            </div>
            <div>
              <Text size="xs" fw={500} mb={4}>
                Icon Scale: {iconScale.toFixed(2)}×
              </Text>
              <Slider
                min={0.5}
                max={1.5}
                step={0.02}
                value={iconScale}
                onChange={setIconScale}
              />
            </div>
          </Stack>
        </Card>
      </SimpleGrid>
    </Stack>
  );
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
