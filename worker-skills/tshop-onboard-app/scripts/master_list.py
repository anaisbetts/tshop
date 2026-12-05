#!/usr/bin/env python3
"""Parse the tShop master import list into checked rows, in list order.

The master list lives in the operator's notes
(`notes/Themes For Later/Coding and Tech/tshop/Master Import List.md`) and is a
six-column markdown table where the first cell marks a row for import with a
check mark. Rows whose first cell is blank are deliberately out of scope.

Onboarding runs in list order, so "do the next 10" means "the next 10 checked
rows", not "the next 10 table rows". Getting that wrong silently skips rows.

Usage:
    python3 master_list.py <list.md>                 # all checked rows
    python3 master_list.py <list.md> --from 51       # checked rows 51 onward
    python3 master_list.py <list.md> --from 51 --to 60
    python3 master_list.py <list.md> --count         # totals per category
    python3 master_list.py <list.md> --json
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import asdict, dataclass

CHECK_MARK = "\u2705"
EXPECTED_CELLS = 6


@dataclass(frozen=True)
class Row:
    """One checked row of the master list."""

    index: int
    line: int
    name: str
    description: str
    link: str
    category: str
    tags: tuple[str, ...]


def normalise_tags(raw: str) -> tuple[str, ...]:
    """Extract capability tags from a cell like `ayn-thor`, `dual-screen`."""
    cleaned = raw.replace("`", " ").replace(",", " ")
    if cleaned.strip().lower() in ("", "(none)", "none", "-"):
        return ()
    return tuple(token for token in cleaned.split() if token and token.lower() != "none")


def parse(path: str) -> list[Row]:
    rows: list[Row] = []
    with open(path, encoding="utf-8") as handle:
        for number, line in enumerate(handle, start=1):
            if not line.lstrip().startswith("|"):
                continue
            cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
            if len(cells) != EXPECTED_CELLS:
                continue
            if cells[0] != CHECK_MARK:
                continue
            rows.append(
                Row(
                    index=len(rows) + 1,
                    line=number,
                    name=cells[1],
                    description=cells[2],
                    link=cells[3],
                    category=cells[4],
                    tags=normalise_tags(cells[5]),
                )
            )
    return rows


def parse_link(cell: str) -> str:
    """A link cell may hold one URL plus a parenthetical note."""
    for token in cell.replace("(", " ").replace(")", " ").split():
        if token.startswith("http"):
            return token
    return cell


def main() -> int:
    parser = argparse.ArgumentParser(
        description="List the checked rows of the tShop master import list."
    )
    parser.add_argument("path", help="Path to the Master Import List markdown file")
    parser.add_argument("--from", dest="start", type=int, default=1, help="First row index")
    parser.add_argument("--to", dest="end", type=int, default=None, help="Last row index")
    parser.add_argument("--count", action="store_true", help="Print totals instead of rows")
    parser.add_argument("--json", action="store_true", help="Emit machine-readable JSON")
    args = parser.parse_args()

    try:
        rows = parse(args.path)
    except OSError as error:
        print(f"cannot read master list: {error}", file=sys.stderr)
        return 1

    if not rows:
        print(
            "no checked rows found — is the first cell really a check mark?",
            file=sys.stderr,
        )
        return 1

    if args.count:
        totals: dict[str, int] = {}
        tag_totals: dict[str, int] = {}
        for row in rows:
            totals[row.category] = totals.get(row.category, 0) + 1
            for tag in row.tags:
                tag_totals[tag] = tag_totals.get(tag, 0) + 1
        print(f"checked rows: {len(rows)}")
        for category, count in sorted(totals.items(), key=lambda item: -item[1]):
            print(f"  {count:>3}  {category}")
        if tag_totals:
            print("capability tags:")
            for tag, count in sorted(tag_totals.items(), key=lambda item: -item[1]):
                print(f"  {count:>3}  {tag}")
        return 0

    end = args.end if args.end is not None else len(rows)
    selected = [row for row in rows if args.start >= 1 and args.start <= row.index <= end]

    if args.json:
        print(json.dumps([asdict(row) for row in selected], indent=2))
        return 0

    if not selected:
        print(f"no rows between {args.start} and {end}", file=sys.stderr)
        return 1

    for row in selected:
        tags = ", ".join(f"`{tag}`" for tag in row.tags) or "(none)"
        print(f"{row.index}. {row.name}  [line {row.line}]")
        print(f"   category: {row.category}   tags: {tags}")
        print(f"   link:     {parse_link(row.link)}")
        summary = " ".join(row.description.split())
        print(f"   {summary[:200]}")
        print()

    print(f"({len(selected)} of {len(rows)} checked rows)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
