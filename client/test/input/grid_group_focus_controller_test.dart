import 'package:flutter_test/flutter_test.dart';
import 'package:tshop/src/input/gamepad_action.dart';
import 'package:tshop/src/input/grid_group_focus_controller.dart';

void main() {
  group('GridGroupFocusController', () {
    test('navigates row-major within a 2-column group and clamps bounds', () {
      // Row 0: [e0, e1], Row 1: [e2, e3], Row 2: [e4]
      final controller = GridGroupFocusController(
        sections: const [
          GridGroupSection(
            id: 'emulators',
            itemIds: ['e0', 'e1', 'e2', 'e3', 'e4'],
            columns: 2,
          ),
        ],
      );
      addTearDown(controller.dispose);

      expect(controller.focusedId, 'e0');
      expect(controller.preferredColumn, 0);

      // Top and left edges clamp.
      expect(controller.move(GamepadAction.up), isFalse);
      expect(controller.move(GamepadAction.left), isFalse);

      // Move right updates preferredColumn.
      expect(controller.move(GamepadAction.right), isTrue);
      expect(controller.focusedId, 'e1');
      expect(controller.preferredColumn, 1);

      // Right edge clamps.
      expect(controller.move(GamepadAction.right), isFalse);

      // Move down to row 1 col 1 ('e3'), then ragged row 2 ('e4') while
      // remembering preferredColumn == 1.
      expect(controller.move(GamepadAction.down), isTrue);
      expect(controller.focusedId, 'e3');
      expect(controller.move(GamepadAction.down), isTrue);
      expect(controller.focusedId, 'e4');
      expect(controller.preferredColumn, 1);

      // Bottom and right edges clamp on ragged final row.
      expect(controller.move(GamepadAction.down), isFalse);
      expect(controller.move(GamepadAction.right), isFalse);

      // Moving back up restores column 1 ('e3').
      expect(controller.move(GamepadAction.up), isTrue);
      expect(controller.focusedId, 'e3');
    });

    test(
      'crosses category boundaries vertically, skips empty groups, and '
      'preserves column memory across ragged rows',
      () {
        // Emulators: [e0, e1], [e2] (ragged last row)
        // Empty section in between
        // Utilities: [u0, u1], [u2, u3]
        final controller = GridGroupFocusController(
          sections: const [
            GridGroupSection(
              id: 'emulators',
              itemIds: ['e0', 'e1', 'e2'],
              columns: 2,
            ),
            GridGroupSection(id: 'empty', itemIds: [], columns: 2),
            GridGroupSection(
              id: 'utilities',
              itemIds: ['u0', 'u1', 'u2', 'u3'],
              columns: 2,
            ),
          ],
          initialFocusedId: 'e1',
        );
        addTearDown(controller.dispose);

        expect(controller.focusedId, 'e1');
        expect(controller.preferredColumn, 1);

        // Down lands on ragged 'e2' while keeping preferredColumn == 1.
        expect(controller.move(GamepadAction.down), isTrue);
        expect(controller.focusedId, 'e2');
        expect(controller.preferredColumn, 1);

        // Down again skips empty group and restores column 1 in Utilities ('u1').
        expect(controller.move(GamepadAction.down), isTrue);
        expect(controller.focusedId, 'u1');
        expect(controller.focusedSectionIndex, 2);
        expect(controller.preferredColumn, 1);

        // Up returns across empty group to Emulators ragged last row ('e2'),
        // then up again restores 'e1'.
        expect(controller.move(GamepadAction.up), isTrue);
        expect(controller.focusedId, 'e2');
        expect(controller.move(GamepadAction.up), isTrue);
        expect(controller.focusedId, 'e1');
      },
    );

    test('works in single-column compact mode and ignores non-directional actions', () {
      final controller = GridGroupFocusController(
        sections: const [
          GridGroupSection(id: 'a', itemIds: ['a0', 'a1'], columns: 1),
          GridGroupSection(id: 'b', itemIds: ['b0'], columns: 1),
        ],
      );
      addTearDown(controller.dispose);

      expect(controller.move(GamepadAction.left), isFalse);
      expect(controller.move(GamepadAction.right), isFalse);
      expect(controller.move(GamepadAction.confirm), isFalse);

      expect(controller.move(GamepadAction.down), isTrue);
      expect(controller.focusedId, 'a1');
      expect(controller.move(GamepadAction.down), isTrue);
      expect(controller.focusedId, 'b0');
      expect(controller.move(GamepadAction.down), isFalse);
    });

    test('focus() and updateSections() preserve and recover focus cleanly', () {
      final controller = GridGroupFocusController(
        sections: const [
          GridGroupSection(id: 'emulators', itemIds: ['e0', 'e1', 'e2'], columns: 2),
          GridGroupSection(id: 'utilities', itemIds: ['u0', 'u1'], columns: 2),
        ],
      );
      addTearDown(controller.dispose);

      expect(controller.focus('u1'), isTrue);
      expect(controller.focusedId, 'u1');
      expect(controller.preferredColumn, 1);

      // Re-layout to 1 column preserves focused item and updates preferredColumn.
      controller.updateSections(const [
        GridGroupSection(id: 'emulators', itemIds: ['e0', 'e1', 'e2'], columns: 1),
        GridGroupSection(id: 'utilities', itemIds: ['u0', 'u1'], columns: 1),
      ]);
      expect(controller.focusedId, 'u1');
      expect(controller.preferredColumn, 0);

      // Removing focused item recovers within same section.
      controller.updateSections(const [
        GridGroupSection(id: 'emulators', itemIds: ['e0', 'e1', 'e2'], columns: 2),
        GridGroupSection(id: 'utilities', itemIds: ['u0'], columns: 2),
      ]);
      expect(controller.focusedId, 'u0');

      // Empty sections clears focus cleanly.
      controller.updateSections(const []);
      expect(controller.focusedId, isNull);
    });
  });
}
