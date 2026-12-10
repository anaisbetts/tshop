import {
  Box,
  Drawer,
  Group,
  SegmentedControl,
  Stack,
  Text,
} from "@mantine/core";
import type {
  AdminApp,
  AdminAppAsset,
  AdminReleaseWithVariants,
} from "@tshop/shared";
import { useState } from "react";
import "../../../../design/src/tshop/tokens.css";
import "../../../../design/src/tshop/theme.css";
import type {
  Category as DesignCategory,
  DetailArt,
  Entry as DesignEntry,
} from "../../../../design/src/tshop/catalog";
import type { Canvas, Mode } from "../../../../design/src/tshop/Chrome";
import { Detail } from "../../../../design/src/tshop/Detail";
import type { Frame } from "../../../../design/src/tshop/nav";
import { ScreenshotViewer } from "../../../../design/src/tshop/ScreenshotViewer";
import { Shelf } from "../../../../design/src/tshop/Shelf";
import { Tile } from "../../../../design/src/tshop/Tile";
import { formatBytesUi, localArtUrl } from "./api";

const FALLBACK_ICON_DATA_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Crect width='128' height='128' rx='24' fill='%232e3548'/%3E%3Ctext x='64' y='74' font-size='42' font-family='sans-serif' text-anchor='middle' fill='%2399a3ba'%3E%3F%3C/text%3E%3C/svg%3E";

export interface TilePreviewInput {
  id: string;
  name: string;
  backdropColors: ReadonlyArray<string>;
  backdropAngle: number;
  iconScale: number;
  iconUrl: string | null;
}

export function buildBackdropCss(
  colors: ReadonlyArray<string>,
  angle: number,
): string {
  const c0 = colors[0] ?? "#2b3142";
  const c1 = colors[1];
  if (!c1) {
    return c0;
  }
  return `linear-gradient(${angle}deg, ${c0} 0%, ${c1} 100%)`;
}

export interface DesignPreviewBundle {
  entry: DesignEntry;
  art: DetailArt;
}

export function mapAppToDesignPreview(input: {
  app: AdminApp;
  assets: ReadonlyArray<AdminAppAsset>;
  approvedRelease: AdminReleaseWithVariants | null;
  categoryLabel?: string;
}): DesignPreviewBundle {
  const { app, assets, approvedRelease } = input;
  const iconAsset = assets.find((a) => a.kind === "icon");
  const featureAsset = assets.find((a) => a.kind === "feature");
  const screenshots = [...assets]
    .filter((a) => a.kind === "screenshot")
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);

  const totalBytes = approvedRelease?.variants[0]?.sizeBytes ?? 0;
  const category = normalizeDesignCategory(
    input.categoryLabel ?? app.primaryCategory,
  );
  const releasedDate = approvedRelease?.releasedAt
    ? new Date(approvedRelease.releasedAt).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "Draft";

  const variants =
    approvedRelease?.variantsAreUserChoice &&
    approvedRelease.variants.length > 1
      ? approvedRelease.variants.map((v, idx) => ({
          label: v.label?.en ?? `Variant ${idx + 1}`,
          note: v.note?.en ?? v.abis.join(", "),
          size: formatBytesUi(v.sizeBytes),
        }))
      : undefined;

  const entry: DesignEntry = {
    id: app.packageName,
    name: app.name.en,
    publisher: app.publisher,
    category,
    summary: app.summary.en,
    version: approvedRelease?.versionName ?? "0.0.0",
    released: releasedDate,
    size: totalBytes > 0 ? formatBytesUi(totalBytes) : "From upstream",
    backdrop: buildBackdropCss(app.backdropColors, app.backdropAngle),
    scale: app.iconScale,
    icon: iconAsset
      ? localArtUrl(`${iconAsset.webpSha256}.webp`)
      : FALLBACK_ICON_DATA_URI,
    status: "available",
    landingPage:
      app.rehostMode === "landing"
        ? (app.landingUrl ?? app.homepageUrl)
        : undefined,
    variants,
  };

  const art: DetailArt = {
    feature: featureAsset ? localArtUrl(`${featureAsset.webpSha256}.webp`) : "",
    shots: screenshots.map((s) => localArtUrl(`${s.webpSha256}.webp`)),
    description: app.description.en,
    changelog: approvedRelease?.changelog?.en ?? ["Initial release."],
  };

  return { entry, art };
}

export function LiveTilePreview({
  tile,
  mode = "day",
  focused = false,
}: {
  tile: TilePreviewInput;
  mode?: Mode;
  focused?: boolean;
}) {
  const designEntry: DesignEntry = {
    id: tile.id,
    name: tile.name,
    publisher: "",
    category: "Utilities",
    summary: "",
    version: "1.0",
    released: "",
    size: "",
    backdrop: buildBackdropCss(tile.backdropColors, tile.backdropAngle),
    scale: tile.iconScale,
    icon: tile.iconUrl || FALLBACK_ICON_DATA_URI,
    status: "available",
  };

  return (
    <Box
      className="ts-root"
      data-mode={mode}
      style={{
        display: "inline-flex",
        padding: 16,
        borderRadius: 12,
        width: "auto",
        height: "auto",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Tile entry={designEntry} focused={focused} />
    </Box>
  );
}

export function BrowseShelfPreview({
  frames,
  mode = "day",
  onOpenApp,
}: {
  frames: Array<{
    id: string;
    label: string;
    entries: Array<TilePreviewInput>;
  }>;
  mode?: Mode;
  onOpenApp?: (packageName: string) => void;
}) {
  const [focus, setFocus] = useState<string | null>(
    frames[0]?.entries[0]?.id ?? null,
  );

  const designFrames: Array<Frame> = frames.map((frame) => ({
    id: frame.id,
    label: frame.label,
    entries: frame.entries.map((item) => ({
      id: item.id,
      name: item.name,
      publisher: "",
      category: normalizeDesignCategory(frame.label),
      summary: "",
      version: "1.0",
      released: "",
      size: "",
      backdrop: buildBackdropCss(item.backdropColors, item.backdropAngle),
      scale: item.iconScale,
      icon: item.iconUrl || FALLBACK_ICON_DATA_URI,
      status: "available",
    })),
  }));

  return (
    <Box
      className="ts-root"
      data-mode={mode}
      style={{
        display: "block",
        borderRadius: 12,
        padding: 16,
        minHeight: 280,
        overflowX: "auto",
      }}
    >
      <Shelf
        frames={designFrames}
        focus={focus}
        context="browse"
        onFocus={setFocus}
        onOpen={(entry) => onOpenApp?.(entry.id)}
        empty={<Text size="sm">No published entries to preview yet.</Text>}
      />
    </Box>
  );
}

export function StorefrontPreviewDrawer({
  opened,
  onClose,
  app,
  assets,
  approvedRelease,
  categoryLabel,
}: {
  opened: boolean;
  onClose: () => void;
  app: AdminApp;
  assets: ReadonlyArray<AdminAppAsset>;
  approvedRelease: AdminReleaseWithVariants | null;
  categoryLabel?: string;
}) {
  const [canvas, setCanvas] = useState<Canvas>("thor");
  const [mode, setMode] = useState<Mode>("day");
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const { entry, art } = mapAppToDesignPreview({
    app,
    assets,
    approvedRelease,
    categoryLabel,
  });

  const detailArt = art.feature || art.shots.length > 0 ? art : undefined;

  return (
    <Drawer
      opened={opened}
      onClose={() => {
        setViewerIndex(null);
        onClose();
      }}
      position="right"
      size="xl"
      title={`Storefront Preview - ${app.name.en}`}
    >
      <Stack gap="md">
        <Group justify="space-between">
          <SegmentedControl
            value={canvas}
            onChange={(val) => setCanvas(val === "square" ? "square" : "thor")}
            data={[
              { label: "Thor (16:9)", value: "thor" },
              { label: "Square (1:1)", value: "square" },
            ]}
          />
          <SegmentedControl
            value={mode}
            onChange={(val) => setMode(val === "night" ? "night" : "day")}
            data={[
              { label: "Day", value: "day" },
              { label: "Night", value: "night" },
            ]}
          />
        </Group>

        <Box style={{ overflowX: "auto", paddingBottom: 12 }}>
          {viewerIndex !== null && detailArt ? (
            <ScreenshotViewer
              entry={entry}
              art={detailArt}
              canvas={canvas}
              mode={mode}
              initialIndex={viewerIndex}
              onBack={() => setViewerIndex(null)}
            />
          ) : (
            <Detail
              entry={entry}
              art={detailArt}
              canvas={canvas}
              mode={mode}
              onShot={(idx) => setViewerIndex(idx)}
            />
          )}
        </Box>
      </Stack>
    </Drawer>
  );
}

function normalizeDesignCategory(raw: string): DesignCategory {
  const lower = raw.toLowerCase();
  if (lower.includes("emul")) {
    return "Emulators";
  }
  if (lower.includes("front")) {
    return "Frontends";
  }
  if (lower.includes("game")) {
    return "Games";
  }
  return "Utilities";
}
