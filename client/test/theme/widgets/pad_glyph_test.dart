import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/theme/tshop_theme.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/pad_glyph.dart';

void main() {
  group('visualPadButton', () {
    test('swapped mode remaps A/B and X/Y (Thor Xbox style)', () {
      expect(
        visualPadButton(PadButton.a, PadFaceGlyphMode.swapped),
        PadButton.b,
      );
      expect(
        visualPadButton(PadButton.b, PadFaceGlyphMode.swapped),
        PadButton.a,
      );
      expect(
        visualPadButton(PadButton.x, PadFaceGlyphMode.swapped),
        PadButton.y,
      );
      expect(
        visualPadButton(PadButton.y, PadFaceGlyphMode.swapped),
        PadButton.x,
      );
      expect(
        visualPadButton(PadButton.l, PadFaceGlyphMode.swapped),
        PadButton.l,
      );
    });

    test('direct mode keeps semantic letters (Thor Odin/Nintendo style & Xbox pads)', () {
      expect(visualPadButton(PadButton.a, PadFaceGlyphMode.direct), PadButton.a);
      expect(visualPadButton(PadButton.b, PadFaceGlyphMode.direct), PadButton.b);
      expect(visualPadButton(PadButton.x, PadFaceGlyphMode.direct), PadButton.x);
      expect(visualPadButton(PadButton.y, PadFaceGlyphMode.direct), PadButton.y);
      expect(visualPadButton(PadButton.l, PadFaceGlyphMode.direct), PadButton.l);
    });
  });

  group('PadGlyph', () {
    testWidgets('defaults to direct letters: A confirms, B cancels', (
      tester,
    ) async {
      await tester.pumpWidget(
        _host(
          const Row(
            children: [
              PadGlyph(PadButton.a),
              PadGlyph(PadButton.b),
              PadGlyph(PadButton.x),
              PadGlyph(PadButton.y),
            ],
          ),
        ),
      );

      expect(find.text('A'), findsOneWidget);
      expect(find.text('B'), findsOneWidget);
      expect(find.text('X'), findsOneWidget);
      expect(find.text('Y'), findsOneWidget);
      expect(_glyphColor(tester, 'A'), TshopBrand.padA);
      expect(_glyphColor(tester, 'B'), TshopBrand.padB);
      expect(_glyphColor(tester, 'X'), TshopBrand.padX);
      expect(_glyphColor(tester, 'Y'), TshopBrand.padY);
    });

    testWidgets('swapped scope renders B/A/Y/X with matching face colours', (
      tester,
    ) async {
      await tester.pumpWidget(
        _host(
          const PadLayoutScope(
            layout: PadFaceGlyphMode.swapped,
            child: Row(
              children: [
                PadGlyph(PadButton.a),
                PadGlyph(PadButton.b),
                PadGlyph(PadButton.x),
                PadGlyph(PadButton.y),
              ],
            ),
          ),
        ),
      );

      expect(find.text('B'), findsOneWidget);
      expect(find.text('A'), findsOneWidget);
      expect(find.text('Y'), findsOneWidget);
      expect(find.text('X'), findsOneWidget);
      expect(_glyphColor(tester, 'B'), TshopBrand.padB);
      expect(_glyphColor(tester, 'A'), TshopBrand.padA);
      expect(_glyphColor(tester, 'X'), TshopBrand.padX);
      expect(_glyphColor(tester, 'Y'), TshopBrand.padY);
    });
  });
}

Widget _host(Widget child) {
  return MaterialApp(
    theme: buildTshopTheme(Brightness.light),
    home: Scaffold(body: child),
  );
}

Color _glyphColor(WidgetTester tester, String letter) {
  final glyph = find.ancestor(
    of: find.text(letter),
    matching: find.byType(PadGlyph),
  );
  final container = tester.widget<Container>(
    find.descendant(of: glyph, matching: find.byType(Container)).first,
  );
  return (container.decoration! as BoxDecoration).color!;
}
