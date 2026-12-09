import 'package:flutter/foundation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/platform/app_services_binding_stub.dart'
    if (dart.library.io) 'package:tshop/src/platform/app_services_binding_io.dart'
    as platform_binding;

const _demoRefuse = 'tShop demo cannot change packages on this host.';

const _stubDeviceInfo = DeviceInfo(
  supportedAbis: [],
  sdkInt: 0,
  hasPServiceBridge: false,
);

const _stubControllerLayout = ControllerLayoutInfo(
  glyphMode: PadFaceGlyphMode.direct,
  source: 'demo',
);

/// Hardware capabilities pretended by demo hosts (Linux, web, and other
/// non-Android targets), matching an AYN Thor handheld.
const Set<String> demoDeviceCapabilities = <String>{
  'ayn-thor',
  'dual-screen',
  'high-ram',
  'touchscreen',
};

/// Thrown when a device-only action is invoked on a host that cannot
/// do it. The web demo always throws this for install, uninstall, and
/// open.
final class AppServiceUnsupported implements Exception {
  /// Creates an exception with a [message] safe to log or show.
  const AppServiceUnsupported(this.message);

  /// Why the action did not run.
  final String message;

  @override
  String toString() => 'AppServiceUnsupported: $message';
}

/// Hardware and runtime capabilities reported by the host device.
@immutable
final class DeviceInfo {
  /// Creates a device-info snapshot.
  const DeviceInfo({
    required this.supportedAbis,
    required this.sdkInt,
    required this.hasPServiceBridge,
    this.androidRelease = '',
    this.buildInfo = '',
    this.appPackageName = '',
    this.appVersionCode = 0,
    this.appVersionName = '',
    this.deviceManufacturer = '',
    this.deviceModel = '',
    this.deviceBoard = '',
  });

  /// Supported Android ABIs in preference order (for example `arm64-v8a`).
  final List<String> supportedAbis;

  /// Android API level (`Build.VERSION.SDK_INT`), or `0` on non-Android hosts.
  final int sdkInt;

  /// Whether AYN Thor's `PServerBinder` root bridge is reachable.
  final bool hasPServiceBridge;

  /// Android OS release version (`Build.VERSION.RELEASE`), empty on non-Android.
  final String androidRelease;

  /// Coarse non-identifying build info (for example `AYN Thor (Thor_V1.0.3)`).
  final String buildInfo;

  /// Android `applicationId` of the running tShop process (empty on
  /// non-Android hosts).
  final String appPackageName;

  /// Android `versionCode` of the running tShop build (`0` when unknown).
  final int appVersionCode;

  /// Android `versionName` of the running tShop build (empty when unknown).
  final String appVersionName;

  /// Hardware manufacturer (`Build.MANUFACTURER`), empty when unknown.
  final String deviceManufacturer;

  /// Hardware model (`Build.MODEL`), empty when unknown.
  final String deviceModel;

  /// Hardware board (`Build.BOARD`), empty when unknown.
  final String deviceBoard;

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other is DeviceInfo &&
            listEquals(supportedAbis, other.supportedAbis) &&
            sdkInt == other.sdkInt &&
            hasPServiceBridge == other.hasPServiceBridge &&
            androidRelease == other.androidRelease &&
            buildInfo == other.buildInfo &&
            appPackageName == other.appPackageName &&
            appVersionCode == other.appVersionCode &&
            appVersionName == other.appVersionName &&
            deviceManufacturer == other.deviceManufacturer &&
            deviceModel == other.deviceModel &&
            deviceBoard == other.deviceBoard);
  }

  @override
  int get hashCode => Object.hash(
    Object.hashAll(supportedAbis),
    sdkInt,
    hasPServiceBridge,
    androidRelease,
    buildInfo,
    appPackageName,
    appVersionCode,
    appVersionName,
    deviceManufacturer,
    deviceModel,
    deviceBoard,
  );

  @override
  String toString() =>
      'DeviceInfo(supportedAbis: $supportedAbis, sdkInt: $sdkInt, '
      'androidRelease: $androidRelease, buildInfo: $buildInfo, '
      'hasPServiceBridge: $hasPServiceBridge, '
      'appPackageName: $appPackageName, appVersionCode: $appVersionCode, '
      'appVersionName: $appVersionName, '
      'deviceManufacturer: $deviceManufacturer, deviceModel: $deviceModel, '
      'deviceBoard: $deviceBoard)';
}

/// Result of capturing native logcat output on the host device.
@immutable
final class LogcatCapture {
  /// Creates a captured logcat snapshot.
  const LogcatCapture({
    required this.output,
    required this.source,
  });

  /// Empty capture used when native logcat is unavailable.
  static const empty = LogcatCapture(output: '', source: 'none');

  /// Captured logcat text (empty when unavailable).
  final String output;

  /// Origin of [output]: `pservice_root`, `app_logcat`, `talker`, or `none`.
  final String source;

  @override
  bool operator ==(Object other) {
    return identical(this, other) || (other is LogcatCapture && output == other.output && source == other.source);
  }

  @override
  int get hashCode => Object.hash(output, source);

  @override
  String toString() => 'LogcatCapture(source: $source, length: ${output.length})';
}

/// A package present on the device, as Library and tile marks need it.
@immutable
final class InstalledPackage {
  /// Creates an installed-package record.
  const InstalledPackage({
    required this.packageName,
    required this.versionCode,
    required this.signingSha256,
    this._signingSha256s,
  });

  /// Android package name.
  final String packageName;

  /// Installed version code.
  final int versionCode;

  /// Primary signing-certificate SHA-256, lowercase hex, for other-source
  /// comparison.
  final String signingSha256;

  final List<String>? _signingSha256s;

  /// All signing-certificate SHA-256 digests (current signers and lineage),
  /// lowercase hex.
  List<String> get signingSha256s {
    final explicit = _signingSha256s;
    if (explicit != null) {
      return List<String>.unmodifiable(explicit);
    }
    return signingSha256.isEmpty ? const [] : <String>[signingSha256];
  }

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other is InstalledPackage &&
            packageName == other.packageName &&
            versionCode == other.versionCode &&
            signingSha256 == other.signingSha256 &&
            listEquals(signingSha256s, other.signingSha256s));
  }

  @override
  int get hashCode => Object.hash(
    packageName,
    versionCode,
    signingSha256,
    Object.hashAll(signingSha256s),
  );

  @override
  String toString() =>
      'InstalledPackage(packageName: $packageName, versionCode: $versionCode, '
      'signingSha256: $signingSha256, signingSha256s: $signingSha256s)';
}

/// Lifecycle event emitted while installing an APK on Android.
@immutable
sealed class InstallEvent {
  /// Creates an install lifecycle event for [packageName].
  const InstallEvent({
    required this.packageName,
    required this.sessionId,
  });

  /// Target Android package name.
  final String packageName;

  /// Android `PackageInstaller` session id, or `0` for `PServiceBridge`.
  final int sessionId;
}

/// The system package installer requires user confirmation to complete.
final class InstallAwaitingConfirmation extends InstallEvent {
  /// Creates an awaiting-confirmation event.
  const InstallAwaitingConfirmation({
    required super.packageName,
    required super.sessionId,
  });

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other is InstallAwaitingConfirmation && packageName == other.packageName && sessionId == other.sessionId);
  }

  @override
  int get hashCode => Object.hash(packageName, sessionId);

  @override
  String toString() =>
      'InstallAwaitingConfirmation(packageName: $packageName, '
      'sessionId: $sessionId)';
}

/// The APK installation completed successfully.
final class InstallSucceeded extends InstallEvent {
  /// Creates an install-succeeded event.
  const InstallSucceeded({
    required super.packageName,
    required super.sessionId,
  });

  @override
  bool operator ==(Object other) {
    return identical(this, other) || (other is InstallSucceeded && packageName == other.packageName && sessionId == other.sessionId);
  }

  @override
  int get hashCode => Object.hash(packageName, sessionId);

  @override
  String toString() => 'InstallSucceeded(packageName: $packageName, sessionId: $sessionId)';
}

/// The APK installation failed or was aborted by the user.
final class InstallFailed extends InstallEvent {
  /// Creates an install-failed event.
  const InstallFailed({
    required super.packageName,
    required super.sessionId,
    required this.message,
    this.aborted = false,
    this.reason,
  });

  /// Human-readable error message from the installer.
  final String message;

  /// Whether the user cancelled or dismissed the confirmation prompt.
  final bool aborted;

  /// Optional canonical wire failure reason reported by the native installer.
  final String? reason;

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other is InstallFailed &&
            packageName == other.packageName &&
            sessionId == other.sessionId &&
            message == other.message &&
            aborted == other.aborted &&
            reason == other.reason);
  }

  @override
  int get hashCode => Object.hash(packageName, sessionId, message, aborted, reason);

  @override
  String toString() =>
      'InstallFailed(packageName: $packageName, sessionId: $sessionId, '
      'reason: $reason, message: $message, aborted: $aborted)';
}

/// How semantic Android face buttons (`A`/`B`/`X`/`Y`) map to the letters
/// printed on the active controller's physical shell.
enum PadFaceGlyphMode {
  /// Semantic letters match the printed shell directly (`A` confirms, `B`
  /// cancels, `X` secondary, `Y` search). Used on AYN/Moorechip handhelds in
  /// Odin/Nintendo mode (`flip_button_layout == 0`) and on standard
  /// Xbox/Android controllers.
  direct,

  /// Semantic letters are swapped relative to the printed shell (`B` confirms,
  /// `A` cancels, `Y` secondary, `X` search). Used on AYN/Moorechip handhelds
  /// in Xbox mode (`flip_button_layout == 1`) and external Nintendo Switch
  /// controllers.
  swapped,
}

/// Active controller layout snapshot reported by the host platform.
@immutable
final class ControllerLayoutInfo {
  /// Creates a controller layout snapshot.
  const ControllerLayoutInfo({
    required this.glyphMode,
    required this.source,
    this.builtInDisconnected = false,
    this.hasAttachedController = true,
    this.requiresController = false,
  });

  /// Default layout when no platform-specific remapping is active.
  static const defaultDirect = ControllerLayoutInfo(
    glyphMode: PadFaceGlyphMode.direct,
    source: 'default',
  );

  /// Whether on-screen face-button glyphs render directly or swapped.
  final PadFaceGlyphMode glyphMode;

  /// Platform source tag (for example `moorechip-xbox`, `moorechip-nintendo`,
  /// `external-standard`, `external-nintendo`, `default`, or `demo`).
  final String source;

  /// Whether a built-in Moorechip gamepad is currently in Disconnect mode.
  final bool builtInDisconnected;

  /// Whether at least one game controller is currently attached to the host.
  final bool hasAttachedController;

  /// Whether the host requires an attached game controller (for example,
  /// Android TV or another touchless device with only a remote).
  final bool requiresController;

  /// Whether the host requires a game controller and none is attached.
  bool get isControllerMissing => requiresController && !hasAttachedController;

  @override
  bool operator ==(Object other) {
    return identical(this, other) ||
        (other is ControllerLayoutInfo &&
            glyphMode == other.glyphMode &&
            source == other.source &&
            builtInDisconnected == other.builtInDisconnected &&
            hasAttachedController == other.hasAttachedController &&
            requiresController == other.requiresController);
  }

  @override
  int get hashCode => Object.hash(
    glyphMode,
    source,
    builtInDisconnected,
    hasAttachedController,
    requiresController,
  );

  @override
  String toString() =>
      'ControllerLayoutInfo(glyphMode: $glyphMode, source: $source, '
      'builtInDisconnected: $builtInDisconnected, '
      'hasAttachedController: $hasAttachedController, '
      'requiresController: $requiresController)';
}

/// Quantized directional hat (`AXIS_HAT_X` / `AXIS_HAT_Y`) event from a
/// gamepad d-pad.
@immutable
final class GamepadHatEvent {
  /// Creates a hat event with [x] and [y] values in `{-1, 0, 1}`.
  const GamepadHatEvent({
    required this.x,
    required this.y,
  });

  /// Horizontal hat direction: `-1` left, `0` neutral, `1` right.
  final int x;

  /// Vertical hat direction: `-1` up, `0` neutral, `1` down.
  final int y;

  @override
  bool operator ==(Object other) {
    return identical(this, other) || (other is GamepadHatEvent && x == other.x && y == other.y);
  }

  @override
  int get hashCode => Object.hash(x, y);

  @override
  String toString() => 'GamepadHatEvent(x: $x, y: $y)';
}

/// Device-facing store operations.
///
/// The web target binds [StubAppServices] and must not install anything.
/// Android binds `AndroidAppServices` over platform channels.
abstract interface class AppServices {
  /// Whether this host can install, update, or uninstall APKs.
  bool get canInstall;

  /// Hardware ABIs, Android SDK level, and root-bridge availability.
  Future<DeviceInfo> deviceInfo();

  /// Packages on the device. Empty on the web demo.
  Future<List<InstalledPackage>> scanInstalled();

  /// Capability tags this device meets. Demo hosts report
  /// [demoDeviceCapabilities].
  Future<Set<String>> metCapabilities();

  /// Active controller face-button glyph layout detected by the host.
  Future<ControllerLayoutInfo> controllerLayout();

  /// Whether the app currently holds Android's "Install unknown apps" grant.
  Future<bool> canRequestPackageInstalls();

  /// Starts installing a local APK at [filePath] for [packageName].
  ///
  /// Install outcomes are emitted on [installEvents].
  Future<void> installApkFile({
    required String packageName,
    required String filePath,
  });

  /// Launches a pending `PackageInstaller` confirmation dialog for
  /// [packageName], returning `false` when no confirmation is pending.
  Future<bool> launchPendingConfirmation({required String packageName});

  /// Abandons any pending install confirmation for [packageName].
  Future<void> cancelPendingConfirmation({required String packageName});

  /// Broadcast stream of APK installation lifecycle events.
  Stream<InstallEvent> get installEvents;

  /// Broadcast stream of Android gamepad `AXIS_HAT_X/Y` d-pad events.
  Stream<GamepadHatEvent> get gamepadHatEvents;

  /// Broadcast stream of live controller layout changes from the host.
  Stream<ControllerLayoutInfo> get controllerLayoutEvents;

  /// Enqueue a download and package install.
  Future<void> enqueueInstall({
    required String packageName,
    required Uri apk,
  });

  /// Request that [packageName] be uninstalled.
  Future<void> enqueueUninstall({required String packageName});

  /// Open an installed app.
  Future<void> openInstalled({required String packageName});

  /// Show the Library-bound update notification.
  Future<void> notifyUpdates({required int count});

  /// Open the system screen for installing unknown apps.
  Future<void> openInstallPermissionSettings();

  /// Request notification permission.
  Future<void> requestNotificationPermission();

  /// Persists server URL, channel, and user-agent for native crash reporting.
  Future<void> configureCrashReporter({
    required Uri serverBaseUrl,
    required String channel,
    required String userAgent,
  });

  /// Captures logcat output on Android, preferring AYN Thor root (`PServiceBridge`).
  Future<LogcatCapture> captureLogcat();

  /// Reads any pending native crash report captured before process termination.
  Future<Map<String, Object?>?> readPendingCrashReport();

  /// Deletes any persisted pending native crash report from disk.
  Future<void> clearPendingCrashReport();

  /// Exits the application cleanly on platforms that support it.
  Future<void> exitApp();
}

/// Binds device services for this process.
///
/// Android binds `AndroidAppServices`; web and non-Android hosts bind
/// [StubAppServices] without importing `dart:io` on web.
AppServices bindAppServices({required Talker talker}) {
  return platform_binding.bindPlatformAppServices(talker: talker);
}

/// Device services used by the app. Overridden at the composition root.
final appServicesProvider = Provider<AppServices>(
  (ref) => bindAppServices(talker: ref.watch(talkerProvider)),
);

/// Web and non-Android host: no package manager, no notifications.
final class StubAppServices implements AppServices {
  /// Creates stubs that log through [talker] and refuse installs.
  StubAppServices({required this.talker});

  /// Logger used when a stubbed action is skipped or refused.
  final Talker talker;

  @override
  bool get canInstall => false;

  @override
  Future<DeviceInfo> deviceInfo() async {
    talker.info('demo: returning stub device info');
    return _stubDeviceInfo;
  }

  @override
  Future<List<InstalledPackage>> scanInstalled() async {
    talker.info('demo: package scan is empty');
    return const [];
  }

  @override
  Future<Set<String>> metCapabilities() async {
    talker.info('demo: reporting AYN Thor device capabilities');
    return demoDeviceCapabilities;
  }

  @override
  Future<ControllerLayoutInfo> controllerLayout() async {
    return _stubControllerLayout;
  }

  @override
  Future<bool> canRequestPackageInstalls() async {
    talker.info('demo: install-unknown-apps permission is unavailable');
    return false;
  }

  @override
  Future<void> installApkFile({
    required String packageName,
    required String filePath,
  }) async {
    _refuse('install', '$packageName from $filePath');
  }

  @override
  Future<bool> launchPendingConfirmation({required String packageName}) async {
    talker.info('demo: no pending confirmation for $packageName');
    return false;
  }

  @override
  Future<void> cancelPendingConfirmation({required String packageName}) async {
    talker.info('demo: skipped cancelling confirmation for $packageName');
  }

  @override
  Stream<InstallEvent> get installEvents => const Stream<InstallEvent>.empty();

  @override
  Stream<GamepadHatEvent> get gamepadHatEvents => const Stream<GamepadHatEvent>.empty();

  @override
  Stream<ControllerLayoutInfo> get controllerLayoutEvents => const Stream<ControllerLayoutInfo>.empty();

  @override
  Future<void> enqueueInstall({
    required String packageName,
    required Uri apk,
  }) async {
    _refuse('install', '$packageName from $apk');
  }

  @override
  Future<void> enqueueUninstall({required String packageName}) async {
    _refuse('uninstall', packageName);
  }

  @override
  Future<void> openInstalled({required String packageName}) async {
    _refuse('open', packageName);
  }

  @override
  Future<void> notifyUpdates({required int count}) async {
    talker.info('demo: skipped update notification ($count)');
  }

  @override
  Future<void> openInstallPermissionSettings() async {
    talker.info('demo: skipped install-unknown-apps settings');
  }

  @override
  Future<void> requestNotificationPermission() async {
    talker.info('demo: skipped notification permission');
  }

  @override
  Future<void> configureCrashReporter({
    required Uri serverBaseUrl,
    required String channel,
    required String userAgent,
  }) async {
    talker.debug('demo: skipped configureCrashReporter($serverBaseUrl, $channel)');
  }

  @override
  Future<LogcatCapture> captureLogcat() async => LogcatCapture.empty;

  @override
  Future<Map<String, Object?>?> readPendingCrashReport() async => null;

  @override
  Future<void> clearPendingCrashReport() async {}

  @override
  Future<void> exitApp() async {
    talker.info('demo: skipped exitApp');
  }

  Never _refuse(String action, String detail) {
    talker.warning('demo: refused $action ($detail)');
    throw const AppServiceUnsupported(_demoRefuse);
  }
}
