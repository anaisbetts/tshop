import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/input/gamepad_action.dart';
import 'package:tshop/src/input/input_providers.dart';
import 'package:tshop/src/platform/app_services.dart';

void main() {
  group('GamepadActionMapper keyboard mapping', () {
    test('maps gamepad and desktop keyboard keys to GamepadAction', () {
      final mapper = GamepadActionMapper();
      addTearDown(mapper.dispose);

      expect(mapper.mapKey(LogicalKeyboardKey.arrowUp), GamepadAction.up);
      expect(mapper.mapKey(LogicalKeyboardKey.arrowDown), GamepadAction.down);
      expect(mapper.mapKey(LogicalKeyboardKey.arrowLeft), GamepadAction.left);
      expect(mapper.mapKey(LogicalKeyboardKey.arrowRight), GamepadAction.right);

      expect(
        mapper.mapKey(LogicalKeyboardKey.gameButtonA),
        GamepadAction.confirm,
      );
      expect(mapper.mapKey(LogicalKeyboardKey.enter), GamepadAction.confirm);
      expect(mapper.mapKey(LogicalKeyboardKey.space), GamepadAction.confirm);

      expect(mapper.mapKey(LogicalKeyboardKey.gameButtonB), GamepadAction.back);
      expect(mapper.mapKey(LogicalKeyboardKey.escape), GamepadAction.back);
      expect(mapper.mapKey(LogicalKeyboardKey.backspace), GamepadAction.back);

      expect(
        mapper.mapKey(LogicalKeyboardKey.gameButtonX),
        GamepadAction.secondary,
      );
      expect(mapper.mapKey(LogicalKeyboardKey.keyX), GamepadAction.secondary);

      expect(
        mapper.mapKey(LogicalKeyboardKey.gameButtonY),
        GamepadAction.searchOrRetry,
      );
      expect(
        mapper.mapKey(LogicalKeyboardKey.keyY),
        GamepadAction.searchOrRetry,
      );
      expect(
        mapper.mapKey(LogicalKeyboardKey.slash),
        GamepadAction.searchOrRetry,
      );

      expect(
        mapper.mapKey(LogicalKeyboardKey.gameButtonLeft1),
        GamepadAction.tabPrev,
      );
      expect(
        mapper.mapKey(LogicalKeyboardKey.bracketLeft),
        GamepadAction.tabPrev,
      );
      expect(mapper.mapKey(LogicalKeyboardKey.keyQ), GamepadAction.tabPrev);

      expect(
        mapper.mapKey(LogicalKeyboardKey.gameButtonRight1),
        GamepadAction.tabNext,
      );
      expect(
        mapper.mapKey(LogicalKeyboardKey.bracketRight),
        GamepadAction.tabNext,
      );
      expect(mapper.mapKey(LogicalKeyboardKey.keyE), GamepadAction.tabNext);

      expect(
        mapper.mapKey(LogicalKeyboardKey.gameButtonStart),
        GamepadAction.menu,
      );
      expect(mapper.mapKey(LogicalKeyboardKey.keyZ), isNull);
    });

    test('enforces 100 ms repeat cooldown for held D-pad directions', () {
      var now = DateTime.utc(2026, 11, 27, 12);
      final mapper = GamepadActionMapper(clock: () => now);
      addTearDown(mapper.dispose);

      // Initial press fires immediately.
      expect(
        mapper.handleKeyEvent(
          _down(PhysicalKeyboardKey.arrowRight, LogicalKeyboardKey.arrowRight),
        ),
        GamepadAction.right,
      );

      // Repeats before 100 ms are suppressed.
      now = now.add(const Duration(milliseconds: 40));
      expect(
        mapper.handleKeyEvent(
          _repeat(
            PhysicalKeyboardKey.arrowRight,
            LogicalKeyboardKey.arrowRight,
          ),
        ),
        isNull,
      );

      now = now.add(const Duration(milliseconds: 59));
      expect(
        mapper.handleKeyEvent(
          _repeat(
            PhysicalKeyboardKey.arrowRight,
            LogicalKeyboardKey.arrowRight,
          ),
        ),
        isNull,
      );

      // At exactly 100 ms since initial press, repeat fires.
      now = now.add(const Duration(milliseconds: 1));
      expect(
        mapper.handleKeyEvent(
          _repeat(
            PhysicalKeyboardKey.arrowRight,
            LogicalKeyboardKey.arrowRight,
          ),
        ),
        GamepadAction.right,
      );

      // Next repeat gated again until another 100 ms elapses.
      now = now.add(const Duration(milliseconds: 80));
      expect(
        mapper.handleKeyEvent(
          _repeat(
            PhysicalKeyboardKey.arrowRight,
            LogicalKeyboardKey.arrowRight,
          ),
        ),
        isNull,
      );

      now = now.add(const Duration(milliseconds: 20));
      expect(
        mapper.handleKeyEvent(
          _repeat(
            PhysicalKeyboardKey.arrowRight,
            LogicalKeyboardKey.arrowRight,
          ),
        ),
        GamepadAction.right,
      );
    });

    test('never repeats face or shoulder buttons while held', () {
      var now = DateTime.utc(2026, 11, 27, 12);
      final mapper = GamepadActionMapper(clock: () => now);
      addTearDown(mapper.dispose);

      final nonRepeating = <(PhysicalKeyboardKey, LogicalKeyboardKey, GamepadAction)>[
        (
          PhysicalKeyboardKey.enter,
          LogicalKeyboardKey.gameButtonA,
          GamepadAction.confirm,
        ),
        (
          PhysicalKeyboardKey.escape,
          LogicalKeyboardKey.gameButtonB,
          GamepadAction.back,
        ),
        (
          PhysicalKeyboardKey.keyX,
          LogicalKeyboardKey.gameButtonX,
          GamepadAction.secondary,
        ),
        (
          PhysicalKeyboardKey.keyY,
          LogicalKeyboardKey.gameButtonY,
          GamepadAction.searchOrRetry,
        ),
        (
          PhysicalKeyboardKey.keyQ,
          LogicalKeyboardKey.gameButtonLeft1,
          GamepadAction.tabPrev,
        ),
        (
          PhysicalKeyboardKey.keyE,
          LogicalKeyboardKey.gameButtonRight1,
          GamepadAction.tabNext,
        ),
        (
          PhysicalKeyboardKey.f1,
          LogicalKeyboardKey.gameButtonStart,
          GamepadAction.menu,
        ),
      ];

      for (final (physical, logical, expected) in nonRepeating) {
        expect(mapper.handleKeyEvent(_down(physical, logical)), expected);

        // Even well past 100 ms, repeats and duplicate KeyDowns are suppressed.
        now = now.add(const Duration(milliseconds: 500));
        expect(mapper.handleKeyEvent(_repeat(physical, logical)), isNull);
        expect(mapper.handleKeyEvent(_down(physical, logical)), isNull);

        // Releasing allows the next press to fire cleanly.
        expect(mapper.handleKeyEvent(_up(physical, logical)), isNull);
        expect(mapper.handleKeyEvent(_down(physical, logical)), expected);
        expect(mapper.handleKeyEvent(_up(physical, logical)), isNull);
      }
    });

    test(
      'AYN Thor shim tracks physical keys and ignores mismatched/stray key-ups',
      () {
        var now = DateTime.utc(2026, 11, 27, 12);
        final mapper = GamepadActionMapper(clock: () => now);
        addTearDown(mapper.dispose);

        // Stray KeyUpEvent for an unpressed key is ignored cleanly.
        final strayResult = mapper.processKeyEvent(
          _up(PhysicalKeyboardKey.keyA, LogicalKeyboardKey.keyA),
        );
        expect(strayResult, GamepadKeyResult.unhandled);
        expect(mapper.pressedPhysicalKeys, isEmpty);

        // Press A on physical key `enter` with logical `gameButtonA`.
        expect(
          mapper.handleKeyEvent(
            _down(PhysicalKeyboardKey.enter, LogicalKeyboardKey.gameButtonA),
          ),
          GamepadAction.confirm,
        );
        expect(mapper.pressedPhysicalKeys, {PhysicalKeyboardKey.enter});

        // Thor driver sends mismatched logical key on repeat: still suppressed
        // as non-repeating face button because physical key is tracked.
        now = now.add(const Duration(milliseconds: 250));
        final repeatResult = mapper.processKeyEvent(
          _repeat(PhysicalKeyboardKey.enter, LogicalKeyboardKey.keyZ),
        );
        expect(repeatResult, GamepadKeyResult.consumed);

        // Thor driver sends mismatched logical key on key-up: physical key is
        // still released properly.
        final upResult = mapper.processKeyEvent(
          _up(PhysicalKeyboardKey.enter, LogicalKeyboardKey.keyZ),
        );
        expect(upResult, GamepadKeyResult.consumed);
        expect(mapper.pressedPhysicalKeys, isEmpty);

        // Next press of A works again immediately.
        expect(
          mapper.handleKeyEvent(
            _down(PhysicalKeyboardKey.enter, LogicalKeyboardKey.gameButtonA),
          ),
          GamepadAction.confirm,
        );
      },
    );
  });

  group('GamepadActionMapper hat events', () {
    testWidgets(
      'translates hat events, repeats every 100 ms while held, and cancels '
      'on neutral',
      (tester) async {
        final mapper = GamepadActionMapper();
        addTearDown(mapper.dispose);

        final received = <GamepadAction>[];

        // Neutral emits nothing.
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 0, y: 0),
          received.add,
        );
        expect(received, isEmpty);

        // Hold right: fires immediately, waits 400 ms initial hold delay, then
        // repeats every 100 ms.
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 1, y: 0),
          received.add,
        );
        expect(received, [GamepadAction.right]);

        // Duplicate identical hat event while held does not double-fire.
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 1, y: 0),
          received.add,
        );
        expect(received, [GamepadAction.right]);

        await tester.pump(const Duration(milliseconds: 399));
        expect(received, [GamepadAction.right]);

        await tester.pump(const Duration(milliseconds: 1));
        expect(received, [GamepadAction.right, GamepadAction.right]);

        await tester.pump(const Duration(milliseconds: 100));
        expect(received, [
          GamepadAction.right,
          GamepadAction.right,
          GamepadAction.right,
        ]);

        // Rolling direction to down fires immediately and resets initial delay.
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 0, y: 1),
          received.add,
        );
        expect(received.last, GamepadAction.down);

        await tester.pump(const Duration(milliseconds: 399));
        expect(received.sublist(3), [GamepadAction.down]);

        await tester.pump(const Duration(milliseconds: 1));
        expect(received.sublist(3), [GamepadAction.down, GamepadAction.down]);

        await tester.pump(const Duration(milliseconds: 100));
        expect(received.sublist(3), [
          GamepadAction.down,
          GamepadAction.down,
          GamepadAction.down,
        ]);

        // Returning to (0, 0) cancels repeat timer.
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 0, y: 0),
          received.add,
        );
        final countAtNeutral = received.length;
        await tester.pump(const Duration(milliseconds: 500));
        expect(received.length, countAtNeutral);
      },
    );

    test('maps cardinal hat directions cleanly', () {
      final mapper = GamepadActionMapper();
      addTearDown(mapper.dispose);

      expect(mapper.mapHat(const GamepadHatEvent(x: 0, y: 0)), isNull);
      expect(
        mapper.mapHat(const GamepadHatEvent(x: -1, y: 0)),
        GamepadAction.left,
      );
      expect(
        mapper.mapHat(const GamepadHatEvent(x: 1, y: 0)),
        GamepadAction.right,
      );
      expect(
        mapper.mapHat(const GamepadHatEvent(x: 0, y: -1)),
        GamepadAction.up,
      );
      expect(
        mapper.mapHat(const GamepadHatEvent(x: 0, y: 1)),
        GamepadAction.down,
      );
    });

    testWidgets(
      'deduplicates simultaneous hat + key D-pad press (hat first) and keeps '
      '100 ms repeat cadence without double-step at start or release',
      (tester) async {
        var now = DateTime.utc(2026, 11, 27, 12);
        final mapper = GamepadActionMapper(clock: () => now);
        addTearDown(mapper.dispose);

        final received = <GamepadAction>[];

        // Hat arrives first.
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 1, y: 0),
          received.add,
        );
        expect(received, [GamepadAction.right]);

        // Paired KeyDownEvent for the same D-pad press is consumed without
        // emitting a second move.
        now = now.add(const Duration(milliseconds: 2));
        final downResult = mapper.processKeyEvent(
          _down(PhysicalKeyboardKey.arrowRight, LogicalKeyboardKey.arrowRight),
        );
        expect(downResult, GamepadKeyResult.consumed);
        expect(received, [GamepadAction.right]);

        // Holding past the 400 ms initial delay repeats once even if
        // KeyRepeatEvent also arrives, then continues at 100 ms cadence.
        now = now.add(const Duration(milliseconds: 398));
        await tester.pump(const Duration(milliseconds: 400));
        expect(received, [GamepadAction.right, GamepadAction.right]);

        final repeatResult = mapper.processKeyEvent(
          _repeat(
            PhysicalKeyboardKey.arrowRight,
            LogicalKeyboardKey.arrowRight,
          ),
        );
        expect(repeatResult, GamepadKeyResult.consumed);
        expect(received, [GamepadAction.right, GamepadAction.right]);

        now = now.add(const Duration(milliseconds: 100));
        await tester.pump(const Duration(milliseconds: 100));
        expect(received, [
          GamepadAction.right,
          GamepadAction.right,
          GamepadAction.right,
        ]);

        // Releasing both hat and key emits no extra move.
        now = now.add(const Duration(milliseconds: 20));
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 0, y: 0),
          received.add,
        );
        final upResult = mapper.processKeyEvent(
          _up(PhysicalKeyboardKey.arrowRight, LogicalKeyboardKey.arrowRight),
        );
        expect(upResult, GamepadKeyResult.consumed);
        await tester.pump(const Duration(milliseconds: 300));
        expect(received, [
          GamepadAction.right,
          GamepadAction.right,
          GamepadAction.right,
        ]);
      },
    );

    testWidgets(
      'deduplicates simultaneous key + hat D-pad press (key first) and '
      'delayed cross-source events after quick release',
      (tester) async {
        var now = DateTime.utc(2026, 11, 27, 12);
        final mapper = GamepadActionMapper(clock: () => now);
        addTearDown(mapper.dispose);

        final received = <GamepadAction>[];

        // KeyDown arrives first.
        final downResult = mapper.processKeyEvent(
          _down(PhysicalKeyboardKey.arrowDown, LogicalKeyboardKey.arrowDown),
        );
        expect(
          downResult,
          const GamepadKeyResult(handled: true, action: GamepadAction.down),
        );
        received.add(downResult.action!);

        // Paired hat event arrives 2 ms later: must not double-fire.
        now = now.add(const Duration(milliseconds: 2));
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 0, y: 1),
          received.add,
        );
        expect(received, [GamepadAction.down]);

        // Holding past the 400 ms initial delay repeats once.
        now = now.add(const Duration(milliseconds: 400));
        await tester.pump(const Duration(milliseconds: 400));
        expect(received, [GamepadAction.down, GamepadAction.down]);

        // Release both without extra move.
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 0, y: 0),
          received.add,
        );
        expect(
          mapper.processKeyEvent(
            _up(PhysicalKeyboardKey.arrowDown, LogicalKeyboardKey.arrowDown),
          ),
          GamepadKeyResult.consumed,
        );
        await tester.pump(const Duration(milliseconds: 200));
        expect(received, [GamepadAction.down, GamepadAction.down]);

        // Quick tap where hat returns to neutral right before a delayed
        // KeyDownEvent arrives for the same press: still only 1 move.
        now = now.add(const Duration(milliseconds: 200));
        mapper.handleHatEvent(
          const GamepadHatEvent(x: -1, y: 0),
          received.add,
        );
        now = now.add(const Duration(milliseconds: 10));
        mapper.handleHatEvent(
          const GamepadHatEvent(x: 0, y: 0),
          received.add,
        );
        now = now.add(const Duration(milliseconds: 2));
        expect(
          mapper.processKeyEvent(
            _down(PhysicalKeyboardKey.arrowLeft, LogicalKeyboardKey.arrowLeft),
          ),
          GamepadKeyResult.consumed,
        );
        expect(
          mapper.processKeyEvent(
            _up(PhysicalKeyboardKey.arrowLeft, LogicalKeyboardKey.arrowLeft),
          ),
          GamepadKeyResult.consumed,
        );
        expect(received, [
          GamepadAction.down,
          GamepadAction.down,
          GamepadAction.left,
        ]);
      },
    );

    test('preserves rapid manual double-taps on keyboard-only input', () {
      var now = DateTime.utc(2026, 11, 27, 12);
      final mapper = GamepadActionMapper(clock: () => now);
      addTearDown(mapper.dispose);

      expect(
        mapper.handleKeyEvent(
          _down(PhysicalKeyboardKey.arrowRight, LogicalKeyboardKey.arrowRight),
        ),
        GamepadAction.right,
      );
      now = now.add(const Duration(milliseconds: 30));
      expect(
        mapper.handleKeyEvent(
          _up(PhysicalKeyboardKey.arrowRight, LogicalKeyboardKey.arrowRight),
        ),
        isNull,
      );
      now = now.add(const Duration(milliseconds: 30));
      expect(
        mapper.handleKeyEvent(
          _down(PhysicalKeyboardKey.arrowRight, LogicalKeyboardKey.arrowRight),
        ),
        GamepadAction.right,
      );
    });
  });

  group('padFaceGlyphModeProvider', () {
    test('defaults to direct and follows manual overrides and cycling', () {
      final container = ProviderContainer();
      addTearDown(container.dispose);

      expect(container.read(padGlyphOverrideProvider), PadGlyphOverride.auto);
      expect(container.read(padFaceGlyphModeProvider), PadFaceGlyphMode.direct);

      container.read(padGlyphOverrideProvider.notifier).setOverride(PadGlyphOverride.swapped);
      expect(container.read(padFaceGlyphModeProvider), PadFaceGlyphMode.swapped);

      container.read(padGlyphOverrideProvider.notifier).cycle();
      expect(container.read(padGlyphOverrideProvider), PadGlyphOverride.auto);
      expect(container.read(padFaceGlyphModeProvider), PadFaceGlyphMode.direct);

      container.read(padGlyphOverrideProvider.notifier).cycle();
      expect(container.read(padGlyphOverrideProvider), PadGlyphOverride.direct);

      container.read(padGlyphOverrideProvider.notifier).cycle();
      expect(container.read(padGlyphOverrideProvider), PadGlyphOverride.swapped);
    });

    test('follows live controllerLayoutEvents stream and respects override', () async {
      final controller = StreamController<ControllerLayoutInfo>.broadcast();
      addTearDown(controller.close);
      final services = _FakeLayoutAppServices(
        initial: const ControllerLayoutInfo(
          glyphMode: PadFaceGlyphMode.swapped,
          source: 'moorechip-xbox',
        ),
        stream: controller.stream,
      );

      final container = ProviderContainer(
        overrides: [appServicesProvider.overrideWithValue(services)],
      );
      addTearDown(container.dispose);

      // Keep provider alive and wait for initial controllerLayout() seed.
      final sub = container.listen(padFaceGlyphModeProvider, (_, _) {});
      addTearDown(sub.close);

      await Future<void>.delayed(Duration.zero);
      expect(container.read(padFaceGlyphModeProvider), PadFaceGlyphMode.swapped);
      expect(
        describeControllerLayout(container.read(controllerLayoutInfoProvider)),
        'AYN Xbox Style (B confirms)',
      );

      // User toggles Thor Quick Setting to Odin/Nintendo Style.
      controller.add(
        const ControllerLayoutInfo(
          glyphMode: PadFaceGlyphMode.direct,
          source: 'moorechip-nintendo',
        ),
      );
      await Future<void>.delayed(Duration.zero);
      expect(container.read(padFaceGlyphModeProvider), PadFaceGlyphMode.direct);
      expect(
        describeControllerLayout(container.read(controllerLayoutInfoProvider)),
        'AYN Nintendo Style (A confirms)',
      );

      // Manual override wins over stream updates until reset to auto.
      container.read(padGlyphOverrideProvider.notifier).setOverride(PadGlyphOverride.swapped);
      expect(container.read(padFaceGlyphModeProvider), PadFaceGlyphMode.swapped);

      controller.add(
        const ControllerLayoutInfo(
          glyphMode: PadFaceGlyphMode.direct,
          source: 'external-standard',
        ),
      );
      await Future<void>.delayed(Duration.zero);
      expect(container.read(padFaceGlyphModeProvider), PadFaceGlyphMode.swapped);

      container.read(padGlyphOverrideProvider.notifier).setOverride(PadGlyphOverride.auto);
      expect(container.read(padFaceGlyphModeProvider), PadFaceGlyphMode.direct);
    });
  });
}

final class _FakeLayoutAppServices implements AppServices {
  _FakeLayoutAppServices({
    required this.initial,
    required this.stream,
  }) : _delegate = StubAppServices(talker: Talker());

  final ControllerLayoutInfo initial;
  final Stream<ControllerLayoutInfo> stream;
  final StubAppServices _delegate;

  @override
  bool get canInstall => _delegate.canInstall;

  @override
  Future<DeviceInfo> deviceInfo() => _delegate.deviceInfo();

  @override
  Future<List<InstalledPackage>> scanInstalled() => _delegate.scanInstalled();

  @override
  Future<Set<String>> metCapabilities() => _delegate.metCapabilities();

  @override
  Future<ControllerLayoutInfo> controllerLayout() async => initial;

  @override
  Future<bool> canRequestPackageInstalls() => _delegate.canRequestPackageInstalls();

  @override
  Future<void> installApkFile({
    required String packageName,
    required String filePath,
  }) => _delegate.installApkFile(packageName: packageName, filePath: filePath);

  @override
  Future<bool> launchPendingConfirmation({required String packageName}) => _delegate.launchPendingConfirmation(packageName: packageName);

  @override
  Future<void> cancelPendingConfirmation({required String packageName}) => _delegate.cancelPendingConfirmation(packageName: packageName);

  @override
  Stream<InstallEvent> get installEvents => _delegate.installEvents;

  @override
  Stream<GamepadHatEvent> get gamepadHatEvents => _delegate.gamepadHatEvents;

  @override
  Stream<ControllerLayoutInfo> get controllerLayoutEvents => stream;

  @override
  Future<void> enqueueInstall({
    required String packageName,
    required Uri apk,
  }) => _delegate.enqueueInstall(packageName: packageName, apk: apk);

  @override
  Future<void> enqueueUninstall({required String packageName}) => _delegate.enqueueUninstall(packageName: packageName);

  @override
  Future<void> openInstalled({required String packageName}) => _delegate.openInstalled(packageName: packageName);

  @override
  Future<void> notifyUpdates({required int count}) => _delegate.notifyUpdates(count: count);

  @override
  Future<void> openInstallPermissionSettings() => _delegate.openInstallPermissionSettings();

  @override
  Future<void> requestNotificationPermission() => _delegate.requestNotificationPermission();

  @override
  Future<void> configureCrashReporter({
    required Uri serverBaseUrl,
    required String channel,
    required String userAgent,
  }) => _delegate.configureCrashReporter(
    serverBaseUrl: serverBaseUrl,
    channel: channel,
    userAgent: userAgent,
  );

  @override
  Future<LogcatCapture> captureLogcat() => _delegate.captureLogcat();

  @override
  Future<Map<String, Object?>?> readPendingCrashReport() => _delegate.readPendingCrashReport();

  @override
  Future<void> clearPendingCrashReport() => _delegate.clearPendingCrashReport();

  @override
  Future<void> exitApp() => _delegate.exitApp();
}

KeyDownEvent _down(PhysicalKeyboardKey physical, LogicalKeyboardKey logical) {
  return KeyDownEvent(
    physicalKey: physical,
    logicalKey: logical,
    timeStamp: Duration.zero,
  );
}

KeyRepeatEvent _repeat(
  PhysicalKeyboardKey physical,
  LogicalKeyboardKey logical,
) {
  return KeyRepeatEvent(
    physicalKey: physical,
    logicalKey: logical,
    timeStamp: Duration.zero,
  );
}

KeyUpEvent _up(PhysicalKeyboardKey physical, LogicalKeyboardKey logical) {
  return KeyUpEvent(
    physicalKey: physical,
    logicalKey: logical,
    timeStamp: Duration.zero,
  );
}
