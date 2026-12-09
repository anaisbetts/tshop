import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/crash/crash_report.dart';
import 'package:tshop/src/crash/crash_reporter.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/platform/app_services.dart';

final class _RecordingCrashSender {
  final List<CrashReport> sentReports = <CrashReport>[];
  Exception? nextError;

  Future<void> call(CrashReport report) async {
    final err = nextError;
    if (err != null) {
      nextError = null;
      throw err;
    }
    sentReports.add(report);
  }
}

final class _CrashTestAppServices implements AppServices {
  _CrashTestAppServices({
    this.logcatCompleter,
    this.logcatResult = const LogcatCapture(
      output: '01-01 00:00:00.000 E/AndroidRuntime: FATAL EXCEPTION: main',
      source: 'pservice_root',
    ),
    this.pendingNativeCrash,
  }) : _delegate = StubAppServices(talker: Talker());

  final DeviceInfo device = const DeviceInfo(
    supportedAbis: <String>['arm64-v8a'],
    sdkInt: 34,
    hasPServiceBridge: true,
    appPackageName: 'dev.anais.tshop',
    appVersionCode: 99,
    appVersionName: '1.2.3',
    deviceManufacturer: 'AYN',
    deviceModel: 'AYN Thor',
    deviceBoard: 'thor',
  );
  final Completer<LogcatCapture>? logcatCompleter;
  final LogcatCapture logcatResult;
  Map<String, Object?>? pendingNativeCrash;
  final StubAppServices _delegate;

  int clearPendingCalls = 0;
  Uri? configuredBaseUrl;
  String? configuredChannel;

  @override
  bool get canInstall => true;

  @override
  Future<DeviceInfo> deviceInfo() async => device;

  @override
  Future<void> configureCrashReporter({
    required Uri serverBaseUrl,
    required String channel,
    required String userAgent,
  }) async {
    configuredBaseUrl = serverBaseUrl;
    configuredChannel = channel;
  }

  @override
  Future<LogcatCapture> captureLogcat() async {
    final completer = logcatCompleter;
    if (completer != null) {
      return completer.future;
    }
    return logcatResult;
  }

  @override
  Future<Map<String, Object?>?> readPendingCrashReport() async => pendingNativeCrash;

  @override
  Future<void> clearPendingCrashReport() async {
    clearPendingCalls++;
    pendingNativeCrash = null;
  }

  @override
  Future<void> exitApp() => _delegate.exitApp();

  @override
  Future<List<InstalledPackage>> scanInstalled() => _delegate.scanInstalled();

  @override
  Future<Set<String>> metCapabilities() => _delegate.metCapabilities();

  @override
  Future<ControllerLayoutInfo> controllerLayout() => _delegate.controllerLayout();

  @override
  Future<bool> canRequestPackageInstalls() => _delegate.canRequestPackageInstalls();

  @override
  Future<void> installApkFile({required String packageName, required String filePath}) =>
      _delegate.installApkFile(packageName: packageName, filePath: filePath);

  @override
  Future<bool> launchPendingConfirmation({required String packageName}) => _delegate.launchPendingConfirmation(packageName: packageName);

  @override
  Future<void> cancelPendingConfirmation({required String packageName}) => _delegate.cancelPendingConfirmation(packageName: packageName);

  @override
  Stream<InstallEvent> get installEvents => _delegate.installEvents;

  @override
  Stream<GamepadHatEvent> get gamepadHatEvents => _delegate.gamepadHatEvents;

  @override
  Stream<ControllerLayoutInfo> get controllerLayoutEvents => _delegate.controllerLayoutEvents;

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
}

void main() {
  test('reportError prompts without auto-sending and dismiss sends nothing', () async {
    final sender = _RecordingCrashSender();
    final services = _CrashTestAppServices();
    final container = _createContainer(services: services, sender: sender);
    addTearDown(container.dispose);

    final controller = container.read(crashReportControllerProvider.notifier)
      ..reportError(
        StateError('RenderBox was not laid out'),
        StackTrace.fromString('#0 main (package:tshop/main.dart:10)'),
        kind: CrashKind.flutter,
      );

    await Future<void>.delayed(Duration.zero);

    final state = container.read(crashReportControllerProvider);
    expect(state.isVisible, isTrue);
    expect(state.phase, CrashPromptPhase.prompt);
    expect(state.pendingReport?.crashKind, CrashKind.flutter);
    expect(state.pendingReport?.logcatSource, LogcatSource.pserviceRoot);
    expect(state.pendingReport?.deviceModel, 'AYN Thor');
    expect(sender.sentReports, isEmpty);

    await controller.dismissPendingCrash();
    expect(container.read(crashReportControllerProvider).isVisible, isFalse);
    expect(sender.sentReports, isEmpty);
  });

  test('sendPendingCrash awaits in-flight root logcat capture before uploading', () async {
    final logcatCompleter = Completer<LogcatCapture>();
    final sender = _RecordingCrashSender();
    final services = _CrashTestAppServices(logcatCompleter: logcatCompleter);
    final container = _createContainer(services: services, sender: sender);
    addTearDown(container.dispose);

    final controller = container.read(crashReportControllerProvider.notifier)
      ..reportError(
        Exception('Async crash'),
        StackTrace.fromString('#0 boom'),
      );

    expect(container.read(crashReportControllerProvider).isCapturingLogcat, isTrue);

    final sendFuture = controller.sendPendingCrash();
    expect(container.read(crashReportControllerProvider).phase, CrashPromptPhase.sending);
    expect(sender.sentReports, isEmpty);

    logcatCompleter.complete(
      const LogcatCapture(
        output: '=== app logcat ===\nE/tShop: crash line',
        source: 'pservice_root',
      ),
    );
    await sendFuture;

    expect(container.read(crashReportControllerProvider).phase, CrashPromptPhase.sent);
    expect(sender.sentReports, hasLength(1));
    final sent = sender.sentReports.single;
    expect(sent.logcatSource, LogcatSource.pserviceRoot);
    expect(sent.logcat, contains('crash line'));
    expect(sent.deviceManufacturer, 'AYN');
    expect(sent.deviceModel, 'AYN Thor');
    expect(sent.hasPServiceBridge, isTrue);
    expect(sent.channel, 'release');
  });

  test('falls back to in-memory Talker log buffer when native logcat is empty', () async {
    final sender = _RecordingCrashSender();
    final services = _CrashTestAppServices(logcatResult: LogcatCapture.empty);
    final logBuffer = CrashLogBuffer()..add('WARN: catalog retry\nERROR: failed decode');
    final container = _createContainer(
      services: services,
      sender: sender,
      logBuffer: logBuffer,
    );
    addTearDown(container.dispose);

    final controller = container.read(crashReportControllerProvider.notifier)
      ..reportError(const FormatException('bad json'), StackTrace.current);
    await Future<void>.delayed(Duration.zero);

    final report = container.read(crashReportControllerProvider).pendingReport!;
    expect(report.logcatSource, LogcatSource.talker);
    expect(report.logcat, contains('catalog retry'));
    await controller.dismissPendingCrash();
  });

  test('ignores cascading errors while a crash prompt is already open', () async {
    final sender = _RecordingCrashSender();
    final services = _CrashTestAppServices();
    final container = _createContainer(services: services, sender: sender);
    addTearDown(container.dispose);

    container.read(crashReportControllerProvider.notifier)
      ..reportError(StateError('first crash'), StackTrace.current)
      ..reportError(StateError('second cascading crash'), StackTrace.current);

    expect(
      container.read(crashReportControllerProvider).pendingReport?.errorSummary,
      contains('first crash'),
    );
  });

  test('upload failure enters failed phase and supports retry', () async {
    final sender = _RecordingCrashSender()..nextError = Exception('offline');
    final services = _CrashTestAppServices();
    final container = _createContainer(services: services, sender: sender);
    addTearDown(container.dispose);

    final controller = container.read(crashReportControllerProvider.notifier)..reportError(StateError('boom'), StackTrace.current);
    await Future<void>.delayed(Duration.zero);

    await controller.sendPendingCrash();
    expect(container.read(crashReportControllerProvider).phase, CrashPromptPhase.failed);
    expect(container.read(crashReportControllerProvider).uploadError, contains('offline'));
    expect(sender.sentReports, isEmpty);

    await controller.sendPendingCrash();
    expect(container.read(crashReportControllerProvider).phase, CrashPromptPhase.sent);
    expect(sender.sentReports, hasLength(1));
  });

  test('checkPendingNativeCrash loads persisted crash and clears on dismiss or send', () async {
    final sender = _RecordingCrashSender();
    final services = _CrashTestAppServices(
      pendingNativeCrash: <String, Object?>{
        'crashKind': 'android',
        'errorSummary': 'java.lang.IllegalStateException: native boom',
        'errorMessage': 'java.lang.IllegalStateException: native boom (thread=main)',
        'stackTrace': 'java.lang.IllegalStateException: native boom\n\tat dev.anais.tshop.Foo.bar',
        'logcat': '01-01 00:00:01.000 E/AndroidRuntime: FATAL EXCEPTION',
        'logcatSource': 'pservice_root',
        'platform': 'android',
        'androidSdkInt': 34,
        'deviceManufacturer': 'AYN',
        'deviceModel': 'AYN Thor',
        'hasPServiceBridge': true,
        'occurredAt': '2026-12-07T20:00:00.000Z',
      },
    );
    final container = _createContainer(services: services, sender: sender);
    addTearDown(container.dispose);

    final controller = container.read(crashReportControllerProvider.notifier);
    await controller.configureNativeBridge();
    expect(services.configuredBaseUrl, Uri.parse('https://tshop.dev'));
    expect(services.configuredChannel, 'release');

    await controller.checkPendingNativeCrash();
    final state = container.read(crashReportControllerProvider);
    expect(state.isVisible, isTrue);
    expect(state.fromNativePending, isTrue);
    expect(state.pendingReport?.crashKind, CrashKind.android);
    expect(state.pendingReport?.logcatSource, LogcatSource.pserviceRoot);
    expect(sender.sentReports, isEmpty);

    await controller.dismissPendingCrash();
    expect(services.clearPendingCalls, 1);
    expect(sender.sentReports, isEmpty);
  });
}

ProviderContainer _createContainer({
  required _CrashTestAppServices services,
  required _RecordingCrashSender sender,
  CrashLogBuffer? logBuffer,
}) {
  return ProviderContainer(
    overrides: [
      tshopConfigProvider.overrideWithValue(
        TshopConfig(
          catalogBaseUrl: Uri.parse('https://tshop.dev'),
          channel: TshopChannel.release,
        ),
      ),
      talkerProvider.overrideWithValue(Talker()),
      crashLogBufferProvider.overrideWithValue(logBuffer ?? CrashLogBuffer()),
      appServicesProvider.overrideWithValue(services),
      crashReportSenderProvider.overrideWithValue(sender.call),
    ],
  );
}
