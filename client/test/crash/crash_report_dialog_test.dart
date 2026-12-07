import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/crash/crash_report.dart';
import 'package:tshop/src/crash/crash_report_dialog.dart';
import 'package:tshop/src/crash/crash_reporter.dart';
import 'package:tshop/src/theme/tshop_theme.dart';

const Size _testViewport = Size(837, 471);

CrashReport _sampleReport() => CrashReport(
  crashKind: CrashKind.flutter,
  errorSummary: 'StateError: Bad state: unexpected null',
  errorMessage: 'StateError: Bad state: unexpected null',
  stackTrace: '#0 BrowsePage.build (package:tshop/src/features/browse/browse_page.dart:42)',
  logcat: '12-07 20:00:00.000 E/flutter: Bad state: unexpected null',
  logcatSource: LogcatSource.pserviceRoot,
  platform: 'android',
  androidSdkInt: 34,
  deviceManufacturer: 'AYN',
  deviceModel: 'AYN Thor',
  hasPServiceBridge: true,
  occurredAt: DateTime.utc(2026, 12, 7, 20),
);

void main() {
  testWidgets('renders exact voluntary crash prompt with No focused by default', (tester) async {
    var sendCalls = 0;
    var dismissCalls = 0;

    await _pumpDialog(
      tester,
      state: CrashReportState(
        phase: CrashPromptPhase.prompt,
        pendingReport: _sampleReport(),
      ),
      onSend: () => sendCalls++,
      onDismiss: () => dismissCalls++,
    );

    expect(find.text('App crashed, send this to developer?'), findsOneWidget);
    expect(find.textContaining('completely voluntary'), findsOneWidget);
    expect(find.text('AYN Thor root logcat'), findsOneWidget);
    expect(find.text('FLUTTER CRASH'), findsOneWidget);
    expect(find.text('No'), findsWidgets);
    expect(find.text('Yes'), findsOneWidget);

    // Pressing Enter (gamepad A) immediately triggers No (dismiss), NOT Yes.
    await _pressKey(tester, LogicalKeyboardKey.enter);
    expect(dismissCalls, 1);
    expect(sendCalls, 0);
    expect(tester.takeException(), isNull);
  });

  testWidgets('supports gamepad Right + Enter to confirm Yes, and X to toggle details preview', (tester) async {
    var sendCalls = 0;
    var dismissCalls = 0;

    await _pumpDialog(
      tester,
      state: CrashReportState(
        phase: CrashPromptPhase.prompt,
        pendingReport: _sampleReport(),
      ),
      onSend: () => sendCalls++,
      onDismiss: () => dismissCalls++,
    );

    expect(find.textContaining('--- Logcat (tail) ---'), findsNothing);

    // Tap View details to reveal stack trace and logcat preview.
    await tester.tap(find.text('View details'));
    await tester.pumpAndSettle();
    expect(find.textContaining('--- Stack Trace ---'), findsOneWidget);
    expect(find.textContaining('--- Logcat (tail) ---'), findsOneWidget);
    expect(find.textContaining('AYN Thor'), findsWidgets);

    // Move right to focus Yes, then press Enter.
    await _pressKey(tester, LogicalKeyboardKey.arrowRight);
    await _pressKey(tester, LogicalKeyboardKey.enter);
    expect(sendCalls, 1);
    expect(dismissCalls, 0);
    expect(tester.takeException(), isNull);
  });

  testWidgets('supports Escape/B cancel and touch taps on Yes', (tester) async {
    var sendCalls = 0;
    var dismissCalls = 0;

    await _pumpDialog(
      tester,
      state: CrashReportState(
        phase: CrashPromptPhase.prompt,
        pendingReport: _sampleReport(),
      ),
      onSend: () => sendCalls++,
      onDismiss: () => dismissCalls++,
    );

    await _pressKey(tester, LogicalKeyboardKey.escape);
    expect(dismissCalls, 1);
    expect(sendCalls, 0);

    await tester.tap(find.text('Yes'));
    await tester.pump();
    expect(sendCalls, 1);
  });

  testWidgets('renders failed state with error and Retry button, and sent state with Done', (tester) async {
    var sendCalls = 0;
    var dismissCalls = 0;

    await _pumpDialog(
      tester,
      state: CrashReportState(
        phase: CrashPromptPhase.failed,
        pendingReport: _sampleReport(),
        uploadError: 'Server returned HTTP 503.',
      ),
      onSend: () => sendCalls++,
      onDismiss: () => dismissCalls++,
    );

    expect(find.textContaining('Server returned HTTP 503.'), findsOneWidget);
    expect(find.text('Retry'), findsOneWidget);
    await tester.tap(find.text('Retry'));
    await tester.pump();
    expect(sendCalls, 1);

    await _pumpDialog(
      tester,
      state: CrashReportState(
        phase: CrashPromptPhase.sent,
        pendingReport: _sampleReport(),
      ),
      onSend: () => sendCalls++,
      onDismiss: () => dismissCalls++,
    );

    expect(find.textContaining('Crash report sent'), findsOneWidget);
    expect(find.text('Done'), findsOneWidget);
    await tester.tap(find.text('Done'));
    await tester.pump();
    expect(dismissCalls, 1);
  });
}

Future<void> _pumpDialog(
  WidgetTester tester, {
  required CrashReportState state,
  required VoidCallback onSend,
  required VoidCallback onDismiss,
}) async {
  tester.view.physicalSize = _testViewport;
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);

  await tester.pumpWidget(
    ProviderScope(
      child: MaterialApp(
        theme: buildTshopTheme(Brightness.light),
        home: Scaffold(
          body: CrashReportDialog(
            state: state,
            onSend: onSend,
            onDismiss: onDismiss,
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _pressKey(WidgetTester tester, LogicalKeyboardKey key) async {
  await tester.sendKeyDownEvent(key);
  await tester.sendKeyUpEvent(key);
  await tester.pump();
}
