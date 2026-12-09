import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/input/controller_required_gate.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/theme/tshop_theme.dart';

void main() {
  testWidgets('renders child when host does not require a controller', (tester) async {
    final controller = StreamController<ControllerLayoutInfo>.broadcast();
    addTearDown(controller.close);
    final services = _FakeGateAppServices(
      initial: const ControllerLayoutInfo(
        glyphMode: PadFaceGlyphMode.direct,
        source: 'default',
        hasAttachedController: false,
      ),
      stream: controller.stream,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [appServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: buildTshopTheme(Brightness.light),
          home: const ControllerRequiredGate(
            child: Scaffold(body: Text('Main Store')),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Main Store'), findsOneWidget);
    expect(find.text('Connect a game controller'), findsNothing);
  });

  testWidgets('blocks app when controller is required and missing, and exits on button or remote Select', (tester) async {
    final controller = StreamController<ControllerLayoutInfo>.broadcast();
    addTearDown(controller.close);
    final services = _FakeGateAppServices(
      initial: const ControllerLayoutInfo(
        glyphMode: PadFaceGlyphMode.direct,
        source: 'default',
        hasAttachedController: false,
        requiresController: true,
      ),
      stream: controller.stream,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [appServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: buildTshopTheme(Brightness.dark),
          home: const ControllerRequiredGate(
            child: Scaffold(body: Text('Main Store')),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Main Store'), findsNothing);
    expect(find.text('CONTROLLER REQUIRED'), findsOneWidget);
    expect(find.text('Connect a game controller'), findsOneWidget);
    expect(find.text('Exit tShop'), findsOneWidget);

    await tester.tap(find.text('Exit tShop'));
    await tester.pump();
    expect(services.exitCalls, 1);

    await tester.sendKeyEvent(LogicalKeyboardKey.select);
    await tester.pump();
    expect(services.exitCalls, 2);

    await tester.sendKeyEvent(LogicalKeyboardKey.enter);
    await tester.pump();
    expect(services.exitCalls, 3);
  });

  testWidgets('unlocks automatically when a controller connects and re-locks when disconnected', (tester) async {
    final controller = StreamController<ControllerLayoutInfo>.broadcast();
    addTearDown(controller.close);
    final services = _FakeGateAppServices(
      initial: const ControllerLayoutInfo(
        glyphMode: PadFaceGlyphMode.direct,
        source: 'default',
        hasAttachedController: false,
        requiresController: true,
      ),
      stream: controller.stream,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [appServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: buildTshopTheme(Brightness.dark),
          home: const ControllerRequiredGate(
            child: Scaffold(body: Text('Main Store')),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Connect a game controller'), findsOneWidget);

    controller.add(
      const ControllerLayoutInfo(
        glyphMode: PadFaceGlyphMode.direct,
        source: 'external-standard',
        requiresController: true,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Main Store'), findsOneWidget);
    expect(find.text('Connect a game controller'), findsNothing);

    controller.add(
      const ControllerLayoutInfo(
        glyphMode: PadFaceGlyphMode.direct,
        source: 'default',
        hasAttachedController: false,
        requiresController: true,
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Connect a game controller'), findsOneWidget);
    expect(find.text('Main Store'), findsNothing);
  });
}

final class _FakeGateAppServices implements AppServices {
  _FakeGateAppServices({
    required this.initial,
    required this.stream,
  }) : _delegate = StubAppServices(
         talker: Talker(settings: TalkerSettings(useConsoleLogs: false)),
       );

  final ControllerLayoutInfo initial;
  final Stream<ControllerLayoutInfo> stream;
  final StubAppServices _delegate;
  int exitCalls = 0;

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
  Future<void> enqueueInstall({required String packageName, required Uri apk}) =>
      _delegate.enqueueInstall(packageName: packageName, apk: apk);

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
  Future<void> exitApp() async {
    exitCalls++;
  }
}
