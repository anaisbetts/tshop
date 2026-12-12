import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/theme/tshop_theme.dart';
import 'package:tshop/src/theme/widgets/focus_breath.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_progress_fill.dart';
import 'package:tshop/src/theme/widgets/tshop_surfaces.dart';
import 'package:tshop/src/theme/widgets/tshop_tile.dart';
import 'package:tshop/src/theme/widgets/tshop_wallpaper.dart';

void main() {
  testWidgets('a long subtitle ellipsizes without moving the title or resizing the shelf', (tester) async {
    const shelf = Key('shelf');
    Future<void> show(String title, String summary) => tester.pumpWidget(
      MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: MediaQuery(
          data: const MediaQueryData(textScaler: TextScaler.linear(1.2)),
          child: Center(
            child: SizedBox(
              width: 320,
              child: Column(
                children: [
                  TshopInfoStrip(title: title, summary: summary),
                  const Expanded(child: SizedBox.expand(key: shelf)),
                ],
              ),
            ),
          ),
        ),
      ),
    );

    await show('First', 'Short.');
    final titlePosition = tester.getTopLeft(find.text('First'));
    final shelfBounds = tester.getRect(find.byKey(shelf));
    final lineHeight = tester.getSize(find.text('Short.')).height;
    const wrapped = 'A longer subtitle that wraps onto the next line.';
    await show('Second', wrapped);
    expect(tester.getSize(find.text(wrapped)).height, lineHeight);
    expect(tester.widget<Text>(find.text(wrapped)).overflow, TextOverflow.ellipsis);
    expect(tester.getTopLeft(find.text('Second')), titlePosition);
    expect(tester.getRect(find.byKey(shelf)), shelfBounds);
    await show('Third', '');
    expect(tester.getRect(find.byKey(shelf)), shelfBounds);
  });

  testWidgets('focus lifts the tile, leaves the tap target in place and stops ticking', (tester) async {
    var taps = 0;
    Future<void> show({required bool focused, bool reduced = false}) => tester.pumpWidget(
      MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: reduced),
          child: Center(
            child: TshopActionTile(
              icon: Icons.upgrade_rounded,
              label: 'Update All',
              focused: focused,
              onTap: () => taps++,
            ),
          ),
        ),
      ),
    );
    final tile = find.byType(TshopActionTile);
    final icon = find.byIcon(Icons.upgrade_rounded);
    await show(focused: false);
    final hitBox = tester.getRect(tile);
    final restingY = tester.getCenter(icon).dy;
    await show(focused: true);
    await tester.pump(const Duration(milliseconds: 75));
    expect(tester.getCenter(icon).dy, lessThan(restingY));
    expect(tester.getRect(tile), hitBox);
    await tester.tap(tile);
    expect(taps, 1);
    await tester.pump(const Duration(milliseconds: 600));
    final focusedY = tester.getCenter(icon).dy;
    expect(tester.binding.hasScheduledFrame, isFalse);

    await show(focused: false, reduced: true);
    expect(tester.getCenter(icon).dy, restingY);
    await show(focused: true, reduced: true);
    expect(tester.getCenter(icon).dy, focusedY);
    await tester.pump();
    expect(tester.binding.hasScheduledFrame, isFalse);
  });

  testWidgets('download fill starts at the reported amount and can snap mid-animation', (tester) async {
    Future<void> show(double value, {bool reduced = false}) => tester.pumpWidget(
      MediaQuery(
        data: MediaQueryData(disableAnimations: reduced),
        child: Center(
          child: SizedBox(width: 100, height: 7, child: TshopProgressFill(value: value)),
        ),
      ),
    );
    double width() => tester.getSize(find.byType(DecoratedBox)).width;
    await show(0.25);
    expect(width(), 25);
    await show(0.75);
    await tester.pump(const Duration(milliseconds: 50));
    expect(width(), inExclusiveRange(25, 75));
    await show(1, reduced: true);
    expect(width(), 100);
  });

  testWidgets('top bar switches cleanly when reduced motion toggles mid-transition', (tester) async {
    Future<void> show(TshopDestination destination, {required bool reduced}) => tester.pumpWidget(
      MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: reduced),
          child: Scaffold(
            body: Center(
              child: TshopTopBar(
                destination: destination,
                onDestination: (_) {},
              ),
            ),
          ),
        ),
      ),
    );

    await show(TshopDestination.browse, reduced: false);
    await show(TshopDestination.library, reduced: false);
    await tester.pump(const Duration(milliseconds: 50));
    await show(TshopDestination.library, reduced: true);
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(tester.binding.hasScheduledFrame, isFalse);
  });

  testWidgets('focus stage glides focus ring, recoils on edge bump, and settles', (tester) async {
    final keyA = GlobalKey();
    final keyB = GlobalKey();
    Future<void> show({
      required int focusedIndex,
      Offset bumpDirection = Offset.zero,
      int bumpTick = 0,
      bool reduced = false,
    }) => tester.pumpWidget(
      MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: MediaQuery(
          data: MediaQueryData(disableAnimations: reduced),
          child: Scaffold(
            body: Center(
              child: TshopFocusStage(
                focusedKey: focusedIndex == 0 ? keyA : keyB,
                radius: 18,
                bumpDirection: bumpDirection,
                bumpTick: bumpTick,
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  spacing: 16,
                  children: [
                    KeyedSubtree(
                      key: keyA,
                      child: TshopActionTile(
                        icon: Icons.star_rounded,
                        label: 'First',
                        focused: focusedIndex == 0,
                      ),
                    ),
                    KeyedSubtree(
                      key: keyB,
                      child: TshopActionTile(
                        icon: Icons.bolt_rounded,
                        label: 'Second',
                        focused: focusedIndex == 1,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );

    await show(focusedIndex: 0);
    await tester.pumpAndSettle();
    final restingX = tester.getCenter(find.byIcon(Icons.star_rounded)).dx;

    // Edge bump nudges left, then returns to rest with no lingering frames.
    await show(focusedIndex: 0, bumpDirection: const Offset(-1, 0), bumpTick: 1);
    await tester.pump(const Duration(milliseconds: 50));
    expect(tester.getCenter(find.byIcon(Icons.star_rounded)).dx, lessThan(restingX));
    await tester.pumpAndSettle();
    expect(tester.getCenter(find.byIcon(Icons.star_rounded)).dx, closeTo(restingX, 0.01));

    // Moving focus glides smoothly and settles without pending frames.
    await show(focusedIndex: 1, bumpDirection: const Offset(-1, 0), bumpTick: 1);
    await tester.pump(const Duration(milliseconds: 40));
    await tester.pumpAndSettle();
    expect(tester.binding.hasScheduledFrame, isFalse);
  });

  testWidgets('top bar pill tracks PageView scroll position live', (tester) async {
    final pageController = PageController();
    addTearDown(pageController.dispose);

    await tester.pumpWidget(
      MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: Scaffold(
          body: Column(
            children: [
              TshopTopBar(
                destination: TshopDestination.browse,
                pageController: pageController,
                onDestination: (_) {},
              ),
              Expanded(
                child: PageView(
                  controller: pageController,
                  children: const [
                    SizedBox.expand(child: Text('Page 0')),
                    SizedBox.expand(child: Text('Page 1')),
                    SizedBox.expand(child: Text('Page 2')),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );

    final tabBar = tester.widget<TabBar>(find.byType(TabBar));
    expect(tabBar.controller!.animation!.value, closeTo(0, 0.01));

    pageController.jumpTo(tester.getSize(find.byType(PageView)).width * 0.4);
    await tester.pump();
    expect(tabBar.controller!.animation!.value, closeTo(0.4, 0.02));

    // Reset and verify programmatic tab switches (e.g. L/R shoulder buttons)
    // move monotonically without bouncing backwards past 0.5.
    pageController.jumpTo(0);
    await tester.pump();
    await tester.pumpWidget(
      MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: Scaffold(
          body: Column(
            children: [
              TshopTopBar(
                destination: TshopDestination.library,
                pageController: pageController,
                onDestination: (_) {},
              ),
              Expanded(
                child: PageView(
                  controller: pageController,
                  children: const [
                    SizedBox.expand(child: Text('Page 0')),
                    SizedBox.expand(child: Text('Page 1')),
                    SizedBox.expand(child: Text('Page 2')),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
    pageController.animateToPage(
      1,
      duration: const Duration(milliseconds: 250),
      curve: Curves.easeOutCubic,
    );
    var prev = 0.0;
    for (var i = 0; i < 16; i++) {
      await tester.pump(const Duration(milliseconds: 20));
      final value = tabBar.controller!.animation!.value;
      expect(value, greaterThanOrEqualTo(prev - 0.001));
      prev = value;
    }
    await tester.pumpAndSettle();
    expect(tabBar.controller!.index, 1);
    expect(tabBar.controller!.animation!.value, closeTo(1.0, 0.001));
  });

  testWidgets('wallpaper accepts ambient tint and snaps under reduced motion', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: buildTshopTheme(Brightness.dark),
        home: const MediaQuery(
          data: MediaQueryData(disableAnimations: true),
          child: TshopWallpaper(
            ambientTint: Color(0xFF3D7CF2),
            child: SizedBox.expand(),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(tester.takeException(), isNull);
    expect(tester.binding.hasScheduledFrame, isFalse);
  });
}
