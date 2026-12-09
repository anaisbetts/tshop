import 'package:flutter/services.dart';
import 'package:talker/talker.dart';
import 'package:tshop/src/platform/app_services.dart';

/// Method channel name for Android package and device operations.
const appServicesMethodChannelName = 'dev.anais.tshop/app_services';

/// Event channel name for Android APK installation lifecycle events.
const installEventsChannelName = 'dev.anais.tshop/install_events';

/// Event channel name for Android gamepad `AXIS_HAT_X/Y` d-pad events.
const gamepadHatChannelName = 'dev.anais.tshop/gamepad_hat';

/// Event channel name for live Android controller layout updates.
const controllerLayoutChannelName = 'dev.anais.tshop/controller_layout';

const _defaultMethodChannel = MethodChannel(appServicesMethodChannelName);
const _defaultInstallEventsChannel = EventChannel(installEventsChannelName);
const _defaultGamepadHatChannel = EventChannel(gamepadHatChannelName);
const _defaultControllerLayoutChannel = EventChannel(controllerLayoutChannelName);

/// Android [AppServices] implementation backed by Kotlin platform channels.
///
/// Communicates with `MainActivity`, `PServiceBridge`,
/// `PackageInstallerBridge`, `ControllerLayoutMonitor`, and `PackageScanner`
/// via [MethodChannel] and [EventChannel]. Safe to import on web (does not
/// depend on `dart:io`).
final class AndroidAppServices implements AppServices {
  /// Creates an Android platform-channel service client.
  AndroidAppServices({
    required this.talker,
    this._methodChannel = _defaultMethodChannel,
    this._installEventsChannel = _defaultInstallEventsChannel,
    this._gamepadHatChannel = _defaultGamepadHatChannel,
    this._controllerLayoutChannel = _defaultControllerLayoutChannel,
  });

  /// Logger used for channel diagnostics and parsing anomalies.
  final Talker talker;

  final MethodChannel _methodChannel;
  final EventChannel _installEventsChannel;
  final EventChannel _gamepadHatChannel;
  final EventChannel _controllerLayoutChannel;

  Stream<InstallEvent>? _installEvents;
  Stream<GamepadHatEvent>? _gamepadHatEvents;
  Stream<ControllerLayoutInfo>? _controllerLayoutEvents;

  @override
  bool get canInstall => true;

  @override
  Future<DeviceInfo> deviceInfo() async {
    try {
      final raw = await _methodChannel.invokeMapMethod<String, Object?>(
        'deviceInfo',
      );
      if (raw == null) {
        talker.warning('android: deviceInfo returned null');
        return const DeviceInfo(
          supportedAbis: [],
          sdkInt: 0,
          hasPServiceBridge: false,
        );
      }
      return _parseDeviceInfo(raw);
    } on PlatformException catch (error, stackTrace) {
      talker.error('android: deviceInfo failed', error, stackTrace);
      rethrow;
    }
  }

  @override
  Future<List<InstalledPackage>> scanInstalled() async {
    try {
      final rawList = await _methodChannel.invokeListMethod<Object?>(
        'scanInstalled',
      );
      if (rawList == null) {
        return const [];
      }
      final packages = <InstalledPackage>[];
      for (final item in rawList) {
        final parsed = _parseInstalledPackage(item, talker);
        if (parsed != null) {
          packages.add(parsed);
        }
      }
      return List<InstalledPackage>.unmodifiable(packages);
    } on PlatformException catch (error, stackTrace) {
      talker.error('android: scanInstalled failed', error, stackTrace);
      rethrow;
    }
  }

  @override
  Future<Set<String>> metCapabilities() async {
    try {
      final rawList = await _methodChannel.invokeListMethod<Object?>(
        'metCapabilities',
      );
      if (rawList == null) {
        return const <String>{};
      }
      final capabilities = <String>{
        for (final item in rawList)
          if (item is String && item.trim().isNotEmpty) item.trim(),
      };
      return Set<String>.unmodifiable(capabilities);
    } on PlatformException catch (error, stackTrace) {
      talker.error('android: metCapabilities failed', error, stackTrace);
      rethrow;
    }
  }

  @override
  Future<ControllerLayoutInfo> controllerLayout() async {
    try {
      final raw = await _methodChannel.invokeMapMethod<String, Object?>(
        'controllerLayout',
      );
      if (raw == null) {
        return ControllerLayoutInfo.defaultDirect;
      }
      return _parseControllerLayout(raw, talker) ?? ControllerLayoutInfo.defaultDirect;
    } on PlatformException catch (error, stackTrace) {
      talker.error('android: controllerLayout failed', error, stackTrace);
      rethrow;
    }
  }

  @override
  Future<bool> canRequestPackageInstalls() async {
    try {
      final granted = await _methodChannel.invokeMethod<bool>(
        'canRequestPackageInstalls',
      );
      return granted ?? false;
    } on PlatformException catch (error, stackTrace) {
      talker.error(
        'android: canRequestPackageInstalls failed',
        error,
        stackTrace,
      );
      rethrow;
    }
  }

  @override
  Future<void> installApkFile({
    required String packageName,
    required String filePath,
  }) async {
    try {
      await _methodChannel.invokeMethod<void>(
        'installApkFile',
        <String, Object?>{
          'packageName': packageName,
          'filePath': filePath,
        },
      );
    } on PlatformException catch (error, stackTrace) {
      talker.error(
        'android: installApkFile failed for $packageName',
        error,
        stackTrace,
      );
      rethrow;
    }
  }

  @override
  Future<bool> launchPendingConfirmation({required String packageName}) async {
    try {
      final launched = await _methodChannel.invokeMethod<bool>(
        'launchPendingConfirmation',
        <String, Object?>{'packageName': packageName},
      );
      return launched ?? false;
    } on PlatformException catch (error, stackTrace) {
      talker.error(
        'android: launchPendingConfirmation failed for $packageName',
        error,
        stackTrace,
      );
      rethrow;
    }
  }

  @override
  Future<void> cancelPendingConfirmation({required String packageName}) async {
    try {
      await _methodChannel.invokeMethod<void>(
        'cancelPendingConfirmation',
        <String, Object?>{'packageName': packageName},
      );
    } on PlatformException catch (error, stackTrace) {
      talker.error(
        'android: cancelPendingConfirmation failed for $packageName',
        error,
        stackTrace,
      );
      rethrow;
    }
  }

  @override
  Stream<InstallEvent> get installEvents {
    return _installEvents ??= _installEventsChannel.receiveBroadcastStream().expand<InstallEvent>((raw) {
      final parsed = _parseInstallEvent(raw, talker);
      return parsed == null ? const [] : <InstallEvent>[parsed];
    });
  }

  @override
  Stream<GamepadHatEvent> get gamepadHatEvents {
    return _gamepadHatEvents ??= _gamepadHatChannel.receiveBroadcastStream().expand<GamepadHatEvent>((raw) {
      final parsed = _parseGamepadHatEvent(raw, talker);
      return parsed == null ? const [] : <GamepadHatEvent>[parsed];
    });
  }

  @override
  Stream<ControllerLayoutInfo> get controllerLayoutEvents {
    return _controllerLayoutEvents ??= _controllerLayoutChannel.receiveBroadcastStream().expand<ControllerLayoutInfo>((raw) {
      final parsed = _parseControllerLayout(raw, talker);
      return parsed == null ? const [] : <ControllerLayoutInfo>[parsed];
    });
  }

  @override
  Future<void> enqueueInstall({
    required String packageName,
    required Uri apk,
  }) async {
    if (apk.isScheme('file')) {
      return installApkFile(
        packageName: packageName,
        filePath: apk.toFilePath(),
      );
    }
    throw const AppServiceUnsupported(
      'enqueueInstall requires a local file URI; download the APK and call '
      'installApkFile.',
    );
  }

  @override
  Future<void> enqueueUninstall({required String packageName}) async {
    try {
      await _methodChannel.invokeMethod<void>(
        'uninstallPackage',
        <String, Object?>{'packageName': packageName},
      );
    } on PlatformException catch (error, stackTrace) {
      talker.error(
        'android: uninstallPackage failed for $packageName',
        error,
        stackTrace,
      );
      rethrow;
    }
  }

  @override
  Future<void> openInstalled({required String packageName}) async {
    try {
      final opened = await _methodChannel.invokeMethod<bool>(
        'openInstalled',
        <String, Object?>{'packageName': packageName},
      );
      if (opened != true) {
        talker.warning('android: no launch intent for $packageName');
      }
    } on PlatformException catch (error, stackTrace) {
      talker.error(
        'android: openInstalled failed for $packageName',
        error,
        stackTrace,
      );
      rethrow;
    }
  }

  @override
  Future<void> notifyUpdates({required int count}) async {
    talker.debug(
      'android: notifyUpdates($count) skipped until notifications land',
    );
  }

  @override
  Future<void> openInstallPermissionSettings() async {
    try {
      await _methodChannel.invokeMethod<void>('openInstallPermissionSettings');
    } on PlatformException catch (error, stackTrace) {
      talker.error(
        'android: openInstallPermissionSettings failed',
        error,
        stackTrace,
      );
      rethrow;
    }
  }

  @override
  Future<void> requestNotificationPermission() async {
    talker.debug(
      'android: requestNotificationPermission skipped until notifications land',
    );
  }

  @override
  Future<void> configureCrashReporter({
    required Uri serverBaseUrl,
    required String channel,
    required String userAgent,
  }) async {
    try {
      await _methodChannel.invokeMethod<void>(
        'configureCrashReporter',
        <String, Object?>{
          'serverBaseUrl': serverBaseUrl.toString(),
          'channel': channel,
          'userAgent': userAgent,
        },
      );
    } on PlatformException catch (error, stackTrace) {
      talker.warning(
        'android: configureCrashReporter failed',
        error,
        stackTrace,
      );
    }
  }

  @override
  Future<LogcatCapture> captureLogcat() async {
    try {
      final raw = await _methodChannel.invokeMapMethod<String, Object?>(
        'captureLogcat',
      );
      if (raw == null) {
        return LogcatCapture.empty;
      }
      final output = raw['output'] is String ? raw['output']! as String : '';
      final source = raw['source'] is String && (raw['source']! as String).isNotEmpty ? raw['source']! as String : 'none';
      return LogcatCapture(output: output, source: source);
    } on PlatformException catch (error, stackTrace) {
      talker.warning('android: captureLogcat failed', error, stackTrace);
      return LogcatCapture.empty;
    }
  }

  @override
  Future<Map<String, Object?>?> readPendingCrashReport() async {
    try {
      final raw = await _methodChannel.invokeMapMethod<String, Object?>(
        'readPendingCrashReport',
      );
      return raw;
    } on PlatformException catch (error, stackTrace) {
      talker.warning(
        'android: readPendingCrashReport failed',
        error,
        stackTrace,
      );
      return null;
    }
  }

  @override
  Future<void> clearPendingCrashReport() async {
    try {
      await _methodChannel.invokeMethod<void>('clearPendingCrashReport');
    } on PlatformException catch (error, stackTrace) {
      talker.warning(
        'android: clearPendingCrashReport failed',
        error,
        stackTrace,
      );
    }
  }

  @override
  Future<void> exitApp() async {
    try {
      await _methodChannel.invokeMethod<void>('exitApp');
    } on PlatformException catch (error, stackTrace) {
      talker.warning('android: exitApp failed, falling back to SystemNavigator.pop', error, stackTrace);
      await SystemNavigator.pop();
    }
  }
}

DeviceInfo _parseDeviceInfo(Map<String, Object?> raw) {
  final abisRaw = raw['supportedAbis'];
  final supportedAbis = abisRaw is List<Object?> ? abisRaw.whereType<String>().toList(growable: false) : const <String>[];
  final sdkInt = (raw['sdkInt'] as num?)?.toInt() ?? 0;
  final androidRelease = raw['androidRelease'] is String ? raw['androidRelease']! as String : '';
  final buildInfo = raw['buildInfo'] is String ? raw['buildInfo']! as String : '';
  final hasPServiceBridge = raw['hasPServiceBridge'] == true;
  final appPackageName = raw['appPackageName'] is String ? raw['appPackageName']! as String : '';
  final appVersionCode = (raw['appVersionCode'] as num?)?.toInt() ?? 0;
  final appVersionName = raw['appVersionName'] is String ? raw['appVersionName']! as String : '';
  final deviceManufacturer = raw['deviceManufacturer'] is String ? raw['deviceManufacturer']! as String : '';
  final deviceModel = raw['deviceModel'] is String ? raw['deviceModel']! as String : '';
  final deviceBoard = raw['deviceBoard'] is String ? raw['deviceBoard']! as String : '';
  return DeviceInfo(
    supportedAbis: supportedAbis,
    sdkInt: sdkInt,
    androidRelease: androidRelease,
    buildInfo: buildInfo,
    hasPServiceBridge: hasPServiceBridge,
    appPackageName: appPackageName,
    appVersionCode: appVersionCode,
    appVersionName: appVersionName,
    deviceManufacturer: deviceManufacturer,
    deviceModel: deviceModel,
    deviceBoard: deviceBoard,
  );
}

InstalledPackage? _parseInstalledPackage(Object? raw, Talker talker) {
  if (raw is! Map<Object?, Object?>) {
    talker.warning('android: ignoring non-map installed package entry: $raw');
    return null;
  }
  final packageName = raw['packageName'];
  final versionCode = raw['versionCode'];
  if (packageName is! String || packageName.isEmpty || versionCode is! num) {
    talker.warning('android: ignoring malformed installed package: $raw');
    return null;
  }
  final primarySha256 = raw['signingSha256'] is String ? raw['signingSha256']! as String : '';
  final allRaw = raw['signingSha256s'];
  final allSha256s = allRaw is List<Object?> ? allRaw.whereType<String>().toList(growable: false) : null;
  return InstalledPackage(
    packageName: packageName,
    versionCode: versionCode.toInt(),
    signingSha256: primarySha256,
    signingSha256s: allSha256s,
  );
}

InstallEvent? _parseInstallEvent(Object? raw, Talker talker) {
  if (raw is! Map<Object?, Object?>) {
    talker.warning('android: ignoring non-map install event: $raw');
    return null;
  }
  final type = raw['type'];
  final packageName = raw['packageName'] is String ? raw['packageName']! as String : '';
  final sessionId = (raw['sessionId'] as num?)?.toInt() ?? -1;

  switch (type) {
    case 'awaiting_confirmation':
      return InstallAwaitingConfirmation(
        packageName: packageName,
        sessionId: sessionId,
      );
    case 'succeeded':
      return InstallSucceeded(
        packageName: packageName,
        sessionId: sessionId,
      );
    case 'failed':
      final message = raw['message'] is String ? raw['message']! as String : 'Install failed';
      final aborted = raw['aborted'] == true;
      final reason = raw['reason'] is String && (raw['reason']! as String).isNotEmpty ? raw['reason']! as String : null;
      return InstallFailed(
        packageName: packageName,
        sessionId: sessionId,
        message: message,
        aborted: aborted,
        reason: reason,
      );
    default:
      talker.warning('android: ignoring unknown install event: $raw');
      return null;
  }
}

GamepadHatEvent? _parseGamepadHatEvent(Object? raw, Talker talker) {
  if (raw is! Map<Object?, Object?>) {
    talker.warning('android: ignoring non-map gamepad hat event: $raw');
    return null;
  }
  final xRaw = raw['x'];
  final yRaw = raw['y'];
  if (xRaw is! num || yRaw is! num) {
    talker.warning('android: ignoring malformed gamepad hat event: $raw');
    return null;
  }
  return GamepadHatEvent(
    x: _clampHatAxis(xRaw.toInt()),
    y: _clampHatAxis(yRaw.toInt()),
  );
}

int _clampHatAxis(int value) {
  if (value < -1) return -1;
  if (value > 1) return 1;
  return value;
}

ControllerLayoutInfo? _parseControllerLayout(Object? raw, Talker talker) {
  if (raw is! Map<Object?, Object?>) {
    talker.warning('android: ignoring non-map controller layout event: $raw');
    return null;
  }
  final modeRaw = raw['glyphMode'];
  final glyphMode = switch (modeRaw) {
    'direct' => PadFaceGlyphMode.direct,
    'swapped' => PadFaceGlyphMode.swapped,
    _ => null,
  };
  if (glyphMode == null) {
    talker.warning('android: ignoring unknown controller glyphMode: $raw');
    return null;
  }
  final source = raw['source'] is String && (raw['source']! as String).isNotEmpty ? raw['source']! as String : 'default';
  final builtInDisconnected = raw['builtInDisconnected'] == true;
  final hasAttachedController = raw['hasAttachedController'] != false;
  final requiresController = raw['requiresController'] == true;
  return ControllerLayoutInfo(
    glyphMode: glyphMode,
    source: source,
    builtInDisconnected: builtInDisconnected,
    hasAttachedController: hasAttachedController,
    requiresController: requiresController,
  );
}
