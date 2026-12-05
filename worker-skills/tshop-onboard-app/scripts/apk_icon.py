#!/usr/bin/env python3
"""Extract a 512x512 store icon from an APK, rendering Android adaptive icons.

Most Android apps have no usable icon artwork in their repository — the launcher
icon is compiled into the APK, and on modern targets it is an <adaptive-icon>
that references a background (colour or image) and a foreground (bitmap or
VectorDrawable). `tshop apps assets add --kind icon` needs a real image, so this
script resolves the same chain a launcher would and renders it:

  * a plain PNG/WebP at some density         -> used as-is
  * a VectorDrawable                         -> rasterised via rsvg-convert
  * an <adaptive-icon> with a background     -> foreground composited over the
    colour or image                             background, then the 108dp/72dp
                                                safe-zone crop applied

Two traps this handles that are easy to hit by hand:

  1. Android colours are #AARRGGBB; SVG and PIL want #RRGGBBAA. Feeding one to
     the other turns a teal "R" magenta without raising an error.
  2. Resource names are obfuscated in release APKs, so the launcher icon shows
     up as `res/bP.xml` while the table calls it `mipmap/ic_launcher`. Look
     resources up by file path, not by resource name.

Requires: aapt2 (Android build-tools), rsvg-convert (librsvg2-bin), Pillow.

Usage:
    python3 apk_icon.py <app.apk> <out.png> [--size 512]
"""

from __future__ import annotations

import argparse
import io
import os
import re
import shutil
import subprocess
import sys
import zipfile
from dataclasses import dataclass

try:
    from PIL import Image
except ImportError:  # pragma: no cover - dependency check
    sys.exit("Pillow is required: python3 -m pip install pillow")

DEFAULT_AAPT2 = os.path.expanduser("~/Android/Sdk/build-tools/{v}/aapt2")
SIZE = 512

# Density qualifiers ordered worst to best. `nodpi` wins because a single
# density-independent asset is normally the full-resolution original.
DENSITY_ORDER = ("ldpi", "mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi", "anydpi", "nodpi")

RGB_PATTERN = re.compile(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b")
FILE_LINE_PATTERN = re.compile(r"\(([^)]*)\)\s*\(file\)\s+(\S+)")
RESOURCE_LINE_PATTERN = re.compile(r"\s*resource 0x[0-9a-f]+")
REF_ATTR_PATTERN = re.compile(r"\(0x[0-9a-f]+\)=@(0x[0-9a-f]+)")
PATH_DATA_PATTERN = re.compile(r'pathData\(0x[0-9a-f]+\)="([^"]*)"')
DRAWABLE_REF_PATTERN = re.compile(r"^@(0x[0-9a-f]+)$")
GRADIENT_ELEMENT_PATTERN = re.compile(r"^\s*E: gradient\b", re.MULTILINE)
GRADIENT_COLOUR_PATTERN = re.compile(r"color\(0x[0-9a-f]+\)=(#[0-9a-fA-F]{6,8})")
GRADIENT_OFFSET_PATTERN = re.compile(r"offset\(0x[0-9a-f]+\)=([-\d.eE+]+)")
SVG_COLOUR_PATTERN = re.compile(r"#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?")
TRANSPARENT_SVG_PATTERN = re.compile(r"#[0-9a-fA-F]{6}00")


def find_aapt2() -> str:
    """Locate aapt2, newest installed build-tools first."""
    for env_name in ("TSHOP_AAPT2_PATH", "AAPT2"):
        configured = os.environ.get(env_name)
        if configured and os.access(configured, os.X_OK):
            return configured

    sdk_roots = [
        os.environ.get("ANDROID_HOME", ""),
        os.environ.get("ANDROID_SDK_ROOT", ""),
        os.path.expanduser("~/Android/Sdk"),
    ]
    found: list[tuple[int, str]] = []
    for root in filter(None, sdk_roots):
        build_tools = os.path.join(root, "build-tools")
        if not os.path.isdir(build_tools):
            continue
        for version in os.listdir(build_tools):
            candidate = os.path.join(build_tools, version, "aapt2")
            if os.access(candidate, os.X_OK):
                parts = [int(p) for p in re.findall(r"\d+", version)[:3]]
                found.append((parts[0] * 10_000 + parts[1] * 100 + (parts[2] if len(parts) > 2 else 0), candidate))
    if not found:
        path = shutil.which("aapt2")
        if path:
            return path
        raise SystemExit(
            "aapt2 not found. Set ANDROID_HOME or TSHOP_AAPT2_PATH, "
            "or install Android build-tools."
        )
    return max(found)[1]


def android_color_to_rgba(value: str) -> tuple[int, int, int, int] | None:
    """Convert an Android colour (#AARRGGBB or #RRGGBB) to an RGBA tuple."""
    match = re.fullmatch(r"#([0-9a-fA-F]{8}|[0-9a-fA-F]{6})", value.strip())
    if match is None:
        return None
    digits = match.group(1)
    if len(digits) == 8:
        alpha, red, green, blue = (int(digits[i : i + 2], 16) for i in (0, 2, 4, 6))
        return (red, green, blue, alpha)
    red, green, blue = (int(digits[i : i + 2], 16) for i in (0, 2, 4))
    return (red, green, blue, 255)


def android_color_to_svg(value: str) -> str:
    """Convert an Android #AARRGGBB colour to the SVG #RRGGBBAA order."""
    if re.fullmatch(r"#[0-9a-fA-F]{8}", value.strip()):
        digits = value.strip()[1:]
        return f"#{digits[2:8]}{digits[0:2]}"
    return value.strip()


def rgba_to_svg(colour: tuple[int, int, int, int]) -> str:
    """Format an RGBA tuple as the SVG #RRGGBBAA hexadecimal form."""
    red, green, blue, alpha = colour
    return f"#{red:02x}{green:02x}{blue:02x}{alpha:02x}"


@dataclass(frozen=True)
class VectorPath:
    """One <path> element of a VectorDrawable."""

    data: str
    fill: str | None
    stroke: str | None
    stroke_width: str | None

    @property
    def is_stroked(self) -> bool:
        return self.stroke is not None and not TRANSPARENT_SVG_PATTERN.fullmatch(
            self.stroke
        )

    def to_svg(self) -> str | None:
        """Emit one SVG <path>; both paints arrive already resolved to SVG form."""
        if self.is_stroked:
            width = self.stroke_width or "1"
            return (
                f'<path d="{self.data}" fill="none" '
                f'stroke="{self.stroke}" '
                f'stroke-width="{width}" stroke-linecap="round" '
                f'stroke-linejoin="round"/>'
            )
        if self.fill is None or TRANSPARENT_SVG_PATTERN.fullmatch(self.fill):
            return None
        return f'<path d="{self.data}" fill="{self.fill}"/>'


class Apk:
    """Reader for one APK's icon resources."""

    def __init__(self, path: str) -> None:
        self.path = path
        self.aapt2 = find_aapt2()
        self.archive = zipfile.ZipFile(path)
        self._resources: str | None = None

    def _run(self, *args: str) -> str:
        result = subprocess.run(
            [self.aapt2, *args],
            capture_output=True,
            text=True,
            check=False,
        )
        return result.stdout

    def badging(self) -> str:
        return self._run("dump", "badging", self.path)

    def resources(self) -> str:
        if self._resources is None:
            self._resources = self._run("dump", "resources", self.path)
        return self._resources

    def xmltree(self, inner: str) -> str:
        return self._run("dump", "xmltree", "--file", inner, self.path)

    def icon_ref(self) -> str:
        badging = self.badging()
        match = re.search(r"^application-icon-640:'([^']*)'", badging, re.M)
        if match is None:
            match = re.search(r"^application-icon-\d+:'([^']*)'", badging, re.M)
        if match is None:
            match = re.search(r"icon='([^']*)'", badging)
        if match is None:
            raise SystemExit(f"no launcher icon declared in {self.path}")
        return match.group(1)

    def resource_block(self, ref: str | int) -> list[str]:
        """Return the resource table lines describing one resource."""
        if isinstance(ref, int):
            needle = re.compile(rf"resource 0x{ref:08x}\b")
        elif ref.startswith("res/"):
            return self.resource_block_by_file(ref)
        else:
            needle = re.compile(rf"resource 0x[0-9a-f]+ {re.escape(ref)}$")

        lines = self.resources().splitlines()
        for index, line in enumerate(lines):
            if needle.search(line.strip()) is None:
                continue
            return self._collect_block(lines, index)
        return []

    def resource_block_by_file(self, inner: str) -> list[str]:
        """Find the resource entry whose variants include this inner file path.

        Release APKs obfuscate resource *names*, so the only stable handle is
        the file path itself (`(nodpi) (file) res/bP.xml`).
        """
        lines = self.resources().splitlines()
        for index, line in enumerate(lines):
            if f"(file) {inner} " not in line:
                continue
            start = index
            while start > 0 and RESOURCE_LINE_PATTERN.match(lines[start]) is None:
                start -= 1
            return self._collect_block(lines, start)
        return []

    @staticmethod
    def _collect_block(lines: list[str], start: int) -> list[str]:
        block: list[str] = []
        for line in lines[start + 1 :]:
            if RESOURCE_LINE_PATTERN.match(line) or re.match(r"\s*type ", line):
                break
            block.append(line.strip())
        return block

    @staticmethod
    def best_variant(block: list[str]) -> str | None:
        """Pick the highest-density (file) entry from a resource block."""
        best: str | None = None
        best_rank = -1
        for line in block:
            match = FILE_LINE_PATTERN.search(line)
            if match is None:
                continue
            qualifiers, inner = match.group(1), match.group(2)
            rank = -1
            for index, density in enumerate(DENSITY_ORDER):
                if re.search(rf"(^|-){density}(-|$)", qualifiers):
                    rank = index
                    break
            if rank >= best_rank:
                best, best_rank = inner, rank
        return best

    @staticmethod
    def colour_of(block: list[str]) -> tuple[int, int, int, int] | None:
        for line in block:
            match = RGB_PATTERN.search(line)
            if match is not None and "(file)" not in line:
                return android_color_to_rgba(match.group(0))
        return None

    def read(self, inner: str) -> bytes:
        return self.archive.read(inner)

    # -- vector rendering -------------------------------------------------

    def parse_vector(
        self, inner: str
    ) -> tuple[float, float, list[VectorPath], list[str]]:
        tree = self.xmltree(inner)
        viewport_width = re.search(r"viewportWidth\(0x[0-9a-f]+\)=([\d.]+)", tree)
        viewport_height = re.search(r"viewportHeight\(0x[0-9a-f]+\)=([\d.]+)", tree)
        width = float(viewport_width.group(1)) if viewport_width else 108.0
        height = float(viewport_height.group(1)) if viewport_height else 108.0

        defs: list[str] = []
        paths: list[VectorPath] = []
        current: list[str] = []
        for line in tree.splitlines():
            if re.match(r"\s*E: ", line):
                if current:
                    paths.extend(self._paths_from_block(current, defs))
                # Attributes follow the element that owns them, so a block only
                # belongs to a <path> if it opens with one. Anything else
                # (group, clip-path) is skipped.
                current = [] if "E: path" in line else []
            if "E: path" not in line and not current:
                continue
            current.append(line)
        if current:
            paths.extend(self._paths_from_block(current, defs))
        return width, height, paths, defs

    def _paths_from_block(self, block: list[str], defs: list[str]) -> list[VectorPath]:
        text = "\n".join(block)
        data = PATH_DATA_PATTERN.search(text)
        if data is None:
            return []
        fill = re.search(r"fillColor\(0x[0-9a-f]+\)=(\S+)", text)
        stroke = re.search(r"strokeColor\(0x[0-9a-f]+\)=(\S+)", text)
        stroke_width = re.search(r"strokeWidth\(0x[0-9a-f]+\)=([\d.]+)", text)
        return [
            VectorPath(
                data=data.group(1),
                fill=self.paint(fill.group(1) if fill else None, defs),
                stroke=self.paint(stroke.group(1) if stroke else None, defs),
                stroke_width=stroke_width.group(1) if stroke_width else None,
            )
        ]

    def render_vector(self, inner: str, size: int) -> Image.Image:
        width, height, paths, defs = self.parse_vector(inner)
        body = [svg for svg in (path.to_svg() for path in paths) if svg]
        parts = [
            (
                f'<svg xmlns="http://www.w3.org/2000/svg" '
                f'viewBox="0 0 {width} {height}" width="{size}" height="{size}">'
            )
        ]
        if defs:
            parts.append(f"<defs>{''.join(defs)}</defs>")
        parts.extend(body)
        parts.append("</svg>")
        svg = "\n".join(parts)
        result = subprocess.run(
            ["rsvg-convert", "-w", str(size), "-h", str(size)],
            input=svg.encode(),
            capture_output=True,
            check=False,
        )
        if result.returncode != 0:
            raise SystemExit(
                f"rsvg-convert failed for {inner}: {result.stderr.decode(errors='replace')}"
            )
        return Image.open(io.BytesIO(result.stdout)).convert("RGBA")

    # -- paint resolution -------------------------------------------------

    def paint(self, value: str | None, defs: list[str]) -> str | None:
        """Resolve a fillColor/strokeColor value into an SVG paint string.

        Icons routinely paint with `<aapt:attr>` gradients, which aapt2 factors
        out into `drawable/$name__N` resources, so the path itself only holds a
        reference (`@0x7f040000`). Passing that reference to rsvg as if it were
        a colour does not merely lose the gradient: the unparseable paint aborts
        the element, and `rsvg-convert` then returns a *black* frame for the
        whole icon. Unresolvable paints therefore become None and the path is
        dropped, which is visible in the output and easy to spot.
        """
        if value is None:
            return None
        value = value.strip()
        reference = DRAWABLE_REF_PATTERN.match(value)
        if reference is None:
            if SVG_COLOUR_PATTERN.fullmatch(value) is None:
                return None
            # Literal colours are Android #AARRGGBB; SVG wants #RRGGBBAA.
            return android_color_to_svg(value)
        return self._referenced_paint(int(reference.group(1), 16), defs, 0)

    def _referenced_paint(self, ref: int, defs: list[str], depth: int) -> str | None:
        if depth > 4:
            return None
        block = self.resource_block(ref)
        if not block:
            return None

        inner = self.best_variant(block)
        if inner is None:
            colour = self.colour_of(block)
            return rgba_to_svg(colour) if colour is not None else None
        if not inner.endswith(".xml"):
            return None

        tree = self.xmltree(inner)
        if GRADIENT_ELEMENT_PATTERN.search(tree):
            ident = f"paint{len(defs)}"
            gradient = self._gradient_element(tree, ident)
            if gradient is None:
                return None
            defs.append(gradient)
            return f"url(#{ident})"

        # <selector> and <layer-list> both wrap the drawable that really paints.
        wrapped = REF_ATTR_PATTERN.search(tree)
        if wrapped is not None:
            return self._referenced_paint(int(wrapped.group(1), 16), defs, depth + 1)
        return None

    @staticmethod
    def _gradient_element(tree: str, ident: str) -> str | None:
        """Render one `<gradient>` drawable as an SVG gradient definition."""
        stops: list[str] = []
        for item in Apk._gradient_items(tree):
            text = "\n".join(item)
            colour = GRADIENT_COLOUR_PATTERN.search(text)
            if colour is None:
                continue
            rgba = android_color_to_rgba(colour.group(1))
            if rgba is None:
                continue
            red, green, blue, alpha = rgba
            offset = GRADIENT_OFFSET_PATTERN.search(text)
            stops.append(
                f'<stop offset="{float(offset.group(1)) if offset else 0.0:g}" '
                f'stop-color="#{red:02x}{green:02x}{blue:02x}" '
                f'stop-opacity="{alpha / 255:.4f}"/>'
            )
        if not stops:
            return None

        geometry = Apk._gradient_geometry(tree)
        if geometry is None:
            return None
        kind, attributes = geometry
        return (
            f'<{kind}Gradient id="{ident}" gradientUnits="userSpaceOnUse" '
            f"{attributes}>{''.join(stops)}</{kind}Gradient>"
        )

    @staticmethod
    def _gradient_geometry(tree: str) -> tuple[str, str] | None:
        """Return the SVG gradient kind and its coordinate attributes."""
        radius = Apk._coord(tree, "gradientRadius")
        if radius is not None:
            center_x = Apk._coord(tree, "centerX") or "0"
            center_y = Apk._coord(tree, "centerY") or "0"
            return ("radial", f'cx="{center_x}" cy="{center_y}" r="{radius}"')

        start_x = Apk._coord(tree, "startX")
        start_y = Apk._coord(tree, "startY")
        end_x = Apk._coord(tree, "endX")
        end_y = Apk._coord(tree, "endY")
        if None in (start_x, start_y, end_x, end_y):
            return None
        return ("linear", f'x1="{start_x}" y1="{start_y}" x2="{end_x}" y2="{end_y}"')

    @staticmethod
    def _coord(tree: str, name: str) -> str | None:
        match = re.search(rf"{name}\(0x[0-9a-f]+\)=([-\d.eE+]+)", tree)
        return match.group(1) if match else None

    @staticmethod
    def _gradient_items(tree: str) -> list[list[str]]:
        """Split a `<gradient>` tree into the attribute lines of each <item>."""
        items: list[list[str]] = []
        current: list[str] | None = None
        for line in tree.splitlines():
            if re.match(r"\s*E: ", line):
                if current is not None:
                    items.append(current)
                current = [line] if "E: item" in line else None
                continue
            if current is not None:
                current.append(line)
        if current is not None:
            items.append(current)
        return items

    # -- resolution -------------------------------------------------------

    def drawable_image(self, ref: int, size: int, depth: int = 0) -> Image.Image | None:
        """Resolve a drawable reference to an RGBA image of `size` square."""
        if depth > 4:
            return None
        block = self.resource_block(ref)
        if not block:
            return None

        inner = self.best_variant(block)
        if inner is None:
            colour = self.colour_of(block)
            return Image.new("RGBA", (size, size), colour) if colour else None

        if inner.endswith((".png", ".webp", ".jpg", ".jpeg")):
            return Image.open(io.BytesIO(self.read(inner))).convert("RGBA")

        tree = self.xmltree(inner)
        if "E: vector" in tree:
            return self.render_vector(inner, size)
        # <inset> and <bitmap> both wrap another drawable behind one reference.
        if "E: inset" in tree or "E: bitmap" in tree:
            wrapped = REF_ATTR_PATTERN.search(tree)
            if wrapped is not None:
                return self.drawable_image(int(wrapped.group(1), 16), size, depth + 1)
        return None

    def make_icon(self, out_path: str, size: int = SIZE) -> str:
        ref = self.icon_ref()
        tree = self.xmltree(ref) if ref.endswith(".xml") else ""

        if "E: adaptive-icon" in tree:
            icon = self._compose_adaptive(tree, size)
        elif "E: vector" in tree:
            icon = self.render_vector(ref, size)
        else:
            image = self.drawable_image_reference(ref, size)
            if image is None:
                raise SystemExit(f"could not decode launcher icon {ref} of {self.path}")
            icon = image.resize((size, size), Image.Resampling.LANCZOS)

        icon.save(out_path, "PNG")
        return out_path

    def drawable_image_reference(self, ref: str, size: int) -> Image.Image | None:
        block = self.resource_block_by_file(ref) if ref.startswith("res/") else []
        if not block:
            block = self.resource_block(ref)
        inner = self.best_variant(block)
        if inner is None:
            return None
        if inner.endswith((".png", ".webp", ".jpg", ".jpeg")):
            return Image.open(io.BytesIO(self.read(inner))).convert("RGBA")
        tree = self.xmltree(inner)
        if "E: vector" in tree:
            return self.render_vector(inner, size)
        wrapped = REF_ATTR_PATTERN.search(tree)
        if wrapped is not None:
            return self.drawable_image(int(wrapped.group(1), 16), size)
        return None

    def _compose_adaptive(self, tree: str, size: int) -> Image.Image:
        """Composite an <adaptive-icon> the way a launcher would, then crop."""
        # The 108dp canvas is cropped to the central 72dp safe zone, so render
        # large and crop rather than scaling the artwork down.
        canvas_size = round(size * 108 / 72)
        background_match = re.search(
            r"E: background.*?drawable\(0x[0-9a-f]+\)=@(0x[0-9a-f]+)", tree, re.S
        )
        foreground_match = re.search(
            r"E: foreground.*?drawable\(0x[0-9a-f]+\)=@(0x[0-9a-f]+)", tree, re.S
        )

        canvas = Image.new("RGBA", (canvas_size, canvas_size), (0, 0, 0, 0))
        if background_match is not None:
            background_ref = int(background_match.group(1), 16)
            block = self.resource_block(background_ref)
            colour = self.colour_of(block)
            if colour is not None:
                canvas = Image.new("RGBA", (canvas_size, canvas_size), colour)
            else:
                image = self.drawable_image(background_ref, canvas_size)
                if image is not None:
                    canvas = image.resize((canvas_size, canvas_size), Image.Resampling.LANCZOS)

        if foreground_match is not None:
            foreground = self.drawable_image(int(foreground_match.group(1), 16), canvas_size)
            if foreground is not None:
                canvas.alpha_composite(
                    foreground.resize((canvas_size, canvas_size), Image.Resampling.LANCZOS)
                )

        offset = (canvas_size - size) // 2
        return canvas.crop((offset, offset, offset + size, offset + size))


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Extract a store icon (default 512x512 PNG) from an APK."
    )
    parser.add_argument("apk", help="Path to the .apk file")
    parser.add_argument("out", help="Destination .png path")
    parser.add_argument(
        "--size",
        type=int,
        default=SIZE,
        help=f"Output edge length in pixels (default {SIZE})",
    )
    args = parser.parse_args()

    written = Apk(args.apk).make_icon(args.out, args.size)
    print(f"wrote {written}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
