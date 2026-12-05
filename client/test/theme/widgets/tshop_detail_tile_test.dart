import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_theme.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_detail_tile.dart';
import 'package:tshop/src/theme/widgets/tshop_tile.dart';

final Uint8List _transparentPng = Uint8List.fromList(const <int>[
  0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, //
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00,
  0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
]);

const _sampleBackdrop = LinearGradient(
  colors: <Color>[Color(0xFF42A5F5), Color(0xFF1565C0)],
);

void main() {
  group('TshopDetailTile', () {
    testWidgets('renders title, description, right-aligned badge, and invokes onTap', (tester) async {
      var tapped = false;
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTshopTheme(Brightness.light),
          home: Scaffold(
            body: SizedBox(
              width: 390,
              child: TshopDetailTile(
                icon: MemoryImage(_transparentPng),
                backdrop: _sampleBackdrop,
                title: 'Dolphin',
                description: 'GameCube and Wii games in HD, with netplay and save states.',
                status: TileStatus.installed,
                badge: const TshopDetailBadge('Installed', tone: TshopChipTone.good),
                focused: true,
                onTap: () => tapped = true,
              ),
            ),
          ),
        ),
      );

      expect(find.text('Dolphin'), findsOneWidget);
      expect(
        find.text('GameCube and Wii games in HD, with netplay and save states.'),
        findsOneWidget,
      );
      expect(find.text('Installed'), findsOneWidget);
      expect(find.byIcon(Icons.check_rounded), findsOneWidget);

      await tester.tap(find.byType(TshopDetailTile));
      expect(tapped, isTrue);
      expect(tester.takeException(), isNull);
    });

    testWidgets('greys out entire icon box when needsHardware is true while keeping badge visible', (tester) async {
      await tester.pumpWidget(
        MaterialApp(
          theme: buildTshopTheme(Brightness.dark),
          home: Scaffold(
            body: SizedBox(
              width: 390,
              child: TshopDetailTile(
                icon: MemoryImage(_transparentPng),
                backdrop: _sampleBackdrop,
                title: 'Cemu',
                description: 'Wii U emulator.',
                needsHardware: true,
                badge: const TshopDetailBadge('Needs High RAM', tone: TshopChipTone.bad),
              ),
            ),
          ),
        ),
      );

      expect(find.text('Cemu'), findsOneWidget);
      expect(find.text('Needs High RAM'), findsOneWidget);
      // Icon box is wrapped in Opacity(0.48) + ColorFiltered(grayscale) around
      // the full icon including its backdrop gradient.
      final opacityFinder = find.descendant(
        of: find.byType(TshopDetailTile),
        matching: find.byType(Opacity),
      );
      expect(opacityFinder, findsOneWidget);
      expect(tester.widget<Opacity>(opacityFinder).opacity, closeTo(0.48, 0.001));
      expect(
        find.descendant(
          of: opacityFinder,
          matching: find.byType(ColorFiltered),
        ),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('TshopDetailFrame arranges tiles in 2-column and 1-column grids', (tester) async {
      Widget buildFrame(int columns) => MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: Scaffold(
          body: SizedBox(
            width: 800,
            child: TshopDetailFrame(
              label: 'Emulators',
              columns: columns,
              tiles: [
                for (final name in const ['Dolphin', 'PPSSPP', 'melonDS'])
                  TshopDetailTile(
                    icon: MemoryImage(_transparentPng),
                    backdrop: _sampleBackdrop,
                    title: name,
                    description: 'Description for $name.',
                    badge: const TshopDetailBadge('12.0 MB'),
                  ),
              ],
            ),
          ),
        ),
      );

      await tester.pumpWidget(buildFrame(2));
      expect(find.text('Emulators'), findsOneWidget);
      expect(find.text('3'), findsOneWidget);
      final dolphinRect2 = tester.getRect(find.text('Dolphin'));
      final ppssppRect2 = tester.getRect(find.text('PPSSPP'));
      final melondsRect2 = tester.getRect(find.text('melonDS'));
      expect(dolphinRect2.top, closeTo(ppssppRect2.top, 0.5));
      expect(ppssppRect2.left, greaterThan(dolphinRect2.left));
      expect(melondsRect2.top, greaterThan(dolphinRect2.bottom));

      await tester.pumpWidget(buildFrame(1));
      final dolphinRect1 = tester.getRect(find.text('Dolphin'));
      final ppssppRect1 = tester.getRect(find.text('PPSSPP'));
      expect(ppssppRect1.top, greaterThan(dolphinRect1.bottom));
      expect(tester.takeException(), isNull);
    });
  });
}
