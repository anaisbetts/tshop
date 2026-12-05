import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:tshop/src/input/gamepad_action.dart';

/// A single vertically stacked, row-major category section containing focusable
/// detail tiles.
///
/// Items fill left-to-right within each row up to [columns], then advance
/// top-to-bottom to the next row (for example 2 columns on AYN Thor `837×471`
/// or 1 column on square `592×516` displays).
@immutable
final class GridGroupSection {
  /// Creates a grid group section with [id], ordered [itemIds], and [columns]
  /// per row.
  const GridGroupSection({
    required this.id,
    required this.itemIds,
    required this.columns,
  }) : assert(columns > 0, 'GridGroupSection.columns must be greater than zero.');

  /// Stable section identifier (for example a category id).
  final String id;

  /// Ordered ids of focusable cells in this group.
  final List<String> itemIds;

  /// Number of columns per row in this group.
  final int columns;

  /// Safe positive column count used for row-major indexing.
  int get safeColumns => columns < 1 ? 1 : columns;

  /// Whether this section has no focusable items.
  bool get isEmpty => itemIds.isEmpty;

  /// Whether this section has at least one focusable item.
  bool get isNotEmpty => itemIds.isNotEmpty;

  /// Total number of rows occupied by [itemIds].
  int get rowCount {
    if (itemIds.isEmpty) {
      return 0;
    }
    return (itemIds.length + safeColumns - 1) ~/ safeColumns;
  }

  /// Zero-based index of the bottom row, or `0` when empty.
  int get lastRow => math.max(0, rowCount - 1);

  /// Number of items present in zero-based [row].
  int columnsInRow(int row) {
    if (itemIds.isEmpty || row < 0 || row >= rowCount) {
      return 0;
    }
    final remaining = itemIds.length - row * safeColumns;
    return math.min(safeColumns, remaining);
  }

  /// Returns the item id at [row] and [column], clamping both within bounds,
  /// or `null` if this section is empty.
  String? itemAt({required int row, required int column}) {
    if (itemIds.isEmpty) {
      return null;
    }
    final clampedRow = row.clamp(0, lastRow);
    final rowWidth = columnsInRow(clampedRow);
    final clampedCol = column.clamp(0, rowWidth - 1);
    return itemIds[clampedRow * safeColumns + clampedCol];
  }

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other is GridGroupSection && other.id == id && other.columns == columns && listEquals(other.itemIds, itemIds));
  }

  @override
  int get hashCode => Object.hash(id, columns, Object.hashAll(itemIds));

  @override
  String toString() => 'GridGroupSection(id: $id, columns: $columns, itemIds: ${itemIds.length})';
}

/// Neighbour-graph focus controller for vertically stacked row-major category
/// groups (Explorer Details view).
///
/// Faithfully mirrors `moveGridGroupFocus` from `design/src/tshop/nav.ts`:
/// - Left/right moves within the active row, clamping at row edges and
///   updating [preferredColumn].
/// - Up/down moves across rows within the current group or crosses into the
///   previous/next non-empty group, restoring [preferredColumn] clamped to the
///   target row's width without losing [preferredColumn].
/// - Touch taps or programmatic jumps call [focus] to sync [preferredColumn].
/// - [updateSections] preserves focus when the focused item still exists, or
///   recovers to the nearest valid item when items move or disappear.
final class GridGroupFocusController extends ChangeNotifier {
  /// Creates a controller initialized with [sections] and an optional
  /// [initialFocusedId].
  GridGroupFocusController({
    List<GridGroupSection> sections = const <GridGroupSection>[],
    String? initialFocusedId,
  }) : _sections = List<GridGroupSection>.unmodifiable(sections) {
    if (initialFocusedId != null) {
      final cursor = _cursorForId(_sections, initialFocusedId);
      if (cursor != null) {
        _applyCursor(cursor, syncPreferredColumn: true);
        return;
      }
    }
    final first = _firstCursor(_sections);
    if (first != null) {
      _applyCursor(first, syncPreferredColumn: true);
    }
  }

  List<GridGroupSection> _sections;
  String? _focusedId;
  int? _focusedSectionIndex;
  int? _focusedItemIndex;
  int _preferredColumn = 0;

  /// Current grid sections managed by this controller.
  List<GridGroupSection> get sections => _sections;

  /// Id of the currently focused cell, or `null` when all groups are empty.
  String? get focusedId => _focusedId;

  /// Zero-based index of the section containing [focusedId], or `null`.
  int? get focusedSectionIndex => _focusedSectionIndex;

  /// Zero-based index of [focusedId] inside its [GridGroupSection.itemIds], or
  /// `null`.
  int? get focusedItemIndex => _focusedItemIndex;

  /// Remembered column index preserved across vertical row/group moves.
  int get preferredColumn => _preferredColumn;

  /// Whether [id] is the currently focused cell.
  bool isFocused(String id) => _focusedId != null && _focusedId == id;

  /// Replaces the active group layout with [sections].
  void updateSections(List<GridGroupSection> sections) {
    final prevFocusedId = _focusedId;
    final prevSectionIndex = _focusedSectionIndex;
    final prevItemIndex = _focusedItemIndex;
    final prevSectionId = prevSectionIndex != null && prevSectionIndex < _sections.length ? _sections[prevSectionIndex].id : null;
    final prevColumns = prevSectionIndex != null && prevSectionIndex < _sections.length ? _sections[prevSectionIndex].safeColumns : null;
    final prevCursor = prevFocusedId == null ? null : _cursorForId(_sections, prevFocusedId);

    _sections = List<GridGroupSection>.unmodifiable(sections);

    if (_firstNonEmptySectionIndex(_sections) == null) {
      final changed = _focusedId != null || _focusedSectionIndex != null || _focusedItemIndex != null;
      _focusedId = null;
      _focusedSectionIndex = null;
      _focusedItemIndex = null;
      _preferredColumn = 0;
      if (changed) {
        notifyListeners();
      }
      return;
    }

    if (prevFocusedId != null) {
      final preserved = _cursorForId(_sections, prevFocusedId);
      if (preserved != null) {
        final newSection = _sections[preserved.sectionIndex];
        final layoutChanged = prevSectionId != newSection.id || prevColumns != newSection.safeColumns;
        final changed = _focusedSectionIndex != preserved.sectionIndex || _focusedItemIndex != preserved.itemIndex;
        _applyCursor(preserved, syncPreferredColumn: layoutChanged);
        if (changed) {
          notifyListeners();
        }
        return;
      }

      final recovered = _findNearestCursor(
        _sections,
        prevSectionId: prevSectionId,
        prevSectionIndex: prevSectionIndex ?? 0,
        prevItemIndex: prevItemIndex ?? 0,
        preferredColumn: prevCursor?.col ?? _preferredColumn,
      );
      if (recovered != null) {
        _applyCursor(recovered, syncPreferredColumn: true);
        notifyListeners();
      }
      return;
    }

    final first = _firstCursor(_sections);
    if (first != null) {
      _applyCursor(first, syncPreferredColumn: true);
      notifyListeners();
    }
  }

  /// Moves focus according to directional [direction].
  ///
  /// Non-directional [GamepadAction]s are ignored and return `false`.
  /// Returns `true` when focus moved to a different item.
  bool move(GamepadAction direction) {
    switch (direction) {
      case GamepadAction.up:
      case GamepadAction.down:
      case GamepadAction.left:
      case GamepadAction.right:
        break;
      case GamepadAction.confirm:
      case GamepadAction.back:
      case GamepadAction.secondary:
      case GamepadAction.searchOrRetry:
      case GamepadAction.tabPrev:
      case GamepadAction.tabNext:
      case GamepadAction.menu:
        return false;
    }

    if (_firstNonEmptySectionIndex(_sections) == null) {
      if (_focusedId != null) {
        _focusedId = null;
        _focusedSectionIndex = null;
        _focusedItemIndex = null;
        _preferredColumn = 0;
        notifyListeners();
        return true;
      }
      return false;
    }

    final current = _focusedId == null ? null : _cursorForId(_sections, _focusedId!);
    if (current == null) {
      final first = _firstCursor(_sections)!;
      _applyCursor(first, syncPreferredColumn: true);
      notifyListeners();
      return true;
    }

    final section = _sections[current.sectionIndex];
    _GridCursor? next;
    var syncColumn = false;

    switch (direction) {
      case GamepadAction.left:
        if (current.col == 0) {
          return false;
        }
        next = _cursorAt(
          _sections,
          sectionIndex: current.sectionIndex,
          row: current.row,
          col: current.col - 1,
        );
        syncColumn = true;

      case GamepadAction.right:
        if (current.col + 1 >= section.columnsInRow(current.row)) {
          return false;
        }
        next = _cursorAt(
          _sections,
          sectionIndex: current.sectionIndex,
          row: current.row,
          col: current.col + 1,
        );
        syncColumn = true;

      case GamepadAction.up:
        if (current.row > 0) {
          next = _cursorAt(
            _sections,
            sectionIndex: current.sectionIndex,
            row: current.row - 1,
            col: _preferredColumn,
          );
        } else {
          final prevSectionIdx = _findPreviousNonEmptySection(
            _sections,
            before: current.sectionIndex,
          );
          if (prevSectionIdx == null) {
            return false;
          }
          final prevSection = _sections[prevSectionIdx];
          next = _cursorAt(
            _sections,
            sectionIndex: prevSectionIdx,
            row: prevSection.lastRow,
            col: _preferredColumn,
          );
        }

      case GamepadAction.down:
        if (current.row < section.lastRow) {
          next = _cursorAt(
            _sections,
            sectionIndex: current.sectionIndex,
            row: current.row + 1,
            col: _preferredColumn,
          );
        } else {
          final nextSectionIdx = _findNextNonEmptySection(
            _sections,
            after: current.sectionIndex,
          );
          if (nextSectionIdx == null) {
            return false;
          }
          next = _cursorAt(
            _sections,
            sectionIndex: nextSectionIdx,
            row: 0,
            col: _preferredColumn,
          );
        }

      case GamepadAction.confirm:
      case GamepadAction.back:
      case GamepadAction.secondary:
      case GamepadAction.searchOrRetry:
      case GamepadAction.tabPrev:
      case GamepadAction.tabNext:
      case GamepadAction.menu:
        return false;
    }

    if (next == null) {
      return false;
    }
    final changed = next.id != _focusedId || next.sectionIndex != _focusedSectionIndex || next.itemIndex != _focusedItemIndex;
    _applyCursor(next, syncPreferredColumn: syncColumn);
    if (changed) {
      notifyListeners();
    }
    return changed;
  }

  /// Directly focuses [id] and synchronizes [preferredColumn] to its column.
  bool focus(String id) {
    final cursor = _cursorForId(_sections, id);
    if (cursor == null) {
      return false;
    }
    final changed = _focusedId != cursor.id || _focusedSectionIndex != cursor.sectionIndex || _focusedItemIndex != cursor.itemIndex;
    _applyCursor(cursor, syncPreferredColumn: true);
    if (changed) {
      notifyListeners();
    }
    return changed;
  }

  void _applyCursor(_GridCursor cursor, {required bool syncPreferredColumn}) {
    _focusedId = cursor.id;
    _focusedSectionIndex = cursor.sectionIndex;
    _focusedItemIndex = cursor.itemIndex;
    if (syncPreferredColumn) {
      _preferredColumn = cursor.col;
    }
  }
}

final class _GridCursor {
  const _GridCursor({
    required this.id,
    required this.sectionIndex,
    required this.itemIndex,
    required this.row,
    required this.col,
  });

  final String id;
  final int sectionIndex;
  final int itemIndex;
  final int row;
  final int col;
}

_GridCursor? _cursorForId(List<GridGroupSection> sections, String id) {
  for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    final section = sections[sectionIndex];
    final itemIndex = section.itemIds.indexOf(id);
    if (itemIndex != -1) {
      final cols = section.safeColumns;
      return _GridCursor(
        id: id,
        sectionIndex: sectionIndex,
        itemIndex: itemIndex,
        row: itemIndex ~/ cols,
        col: itemIndex % cols,
      );
    }
  }
  return null;
}

_GridCursor? _cursorAt(
  List<GridGroupSection> sections, {
  required int sectionIndex,
  required int row,
  required int col,
}) {
  if (sectionIndex < 0 || sectionIndex >= sections.length) {
    return null;
  }
  final section = sections[sectionIndex];
  if (section.isEmpty) {
    return null;
  }
  final clampedRow = row.clamp(0, section.lastRow);
  final rowWidth = section.columnsInRow(clampedRow);
  final clampedCol = col.clamp(0, rowWidth - 1);
  final itemIndex = clampedRow * section.safeColumns + clampedCol;
  return _GridCursor(
    id: section.itemIds[itemIndex],
    sectionIndex: sectionIndex,
    itemIndex: itemIndex,
    row: clampedRow,
    col: clampedCol,
  );
}

_GridCursor? _firstCursor(List<GridGroupSection> sections) {
  final firstSection = _firstNonEmptySectionIndex(sections);
  if (firstSection == null) {
    return null;
  }
  return _cursorAt(sections, sectionIndex: firstSection, row: 0, col: 0);
}

int? _firstNonEmptySectionIndex(List<GridGroupSection> sections) {
  for (var i = 0; i < sections.length; i++) {
    if (sections[i].isNotEmpty) {
      return i;
    }
  }
  return null;
}

int? _findPreviousNonEmptySection(
  List<GridGroupSection> sections, {
  required int before,
}) {
  for (var i = before - 1; i >= 0; i--) {
    if (sections[i].isNotEmpty) {
      return i;
    }
  }
  return null;
}

int? _findNextNonEmptySection(
  List<GridGroupSection> sections, {
  required int after,
}) {
  for (var i = after + 1; i < sections.length; i++) {
    if (sections[i].isNotEmpty) {
      return i;
    }
  }
  return null;
}

_GridCursor? _findNearestCursor(
  List<GridGroupSection> sections, {
  required String? prevSectionId,
  required int prevSectionIndex,
  required int prevItemIndex,
  required int preferredColumn,
}) {
  if (prevSectionId != null) {
    for (var i = 0; i < sections.length; i++) {
      final section = sections[i];
      if (section.id == prevSectionId && section.isNotEmpty) {
        final itemIndex = prevItemIndex.clamp(0, section.itemIds.length - 1);
        final cols = section.safeColumns;
        return _GridCursor(
          id: section.itemIds[itemIndex],
          sectionIndex: i,
          itemIndex: itemIndex,
          row: itemIndex ~/ cols,
          col: itemIndex % cols,
        );
      }
    }
  }

  for (var i = math.max(0, prevSectionIndex); i < sections.length; i++) {
    if (sections[i].isNotEmpty) {
      return _cursorAt(
        sections,
        sectionIndex: i,
        row: 0,
        col: preferredColumn,
      );
    }
  }

  for (var i = math.min(prevSectionIndex - 1, sections.length - 1); i >= 0; i--) {
    if (sections[i].isNotEmpty) {
      return _cursorAt(
        sections,
        sectionIndex: i,
        row: sections[i].lastRow,
        col: preferredColumn,
      );
    }
  }

  return _firstCursor(sections);
}
