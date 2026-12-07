import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:tshop/src/app.dart';
import 'package:tshop/src/crash/crash_report.dart';
import 'package:tshop/src/crash/crash_reporter.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/settings/settings_providers.dart';
import 'package:tshop/src/settings/settings_store.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final talker = createAppTalker();
  final appServices = bindAppServices(talker: talker);
  final settingsStore = createDefaultSettingsStore();
  var initialSettings = const UserSettings();
  try {
    initialSettings = await settingsStore.read();
  } on Object catch (error, stackTrace) {
    talker.warning(
      'Failed to load saved settings; falling back to defaults.',
      error,
      stackTrace,
    );
  }
  if (!appServices.canInstall) {
    talker.info(
      'Demo mode: app services are stubbed; installs will not run.',
    );
  }

  final container = ProviderContainer(
    overrides: [
      talkerProvider.overrideWithValue(talker),
      appServicesProvider.overrideWithValue(appServices),
      settingsStoreProvider.overrideWithValue(settingsStore),
      initialUserSettingsProvider.overrideWithValue(initialSettings),
    ],
  );

  final previousFlutterError = FlutterError.onError;
  FlutterError.onError = (details) {
    previousFlutterError?.call(details);
    container
        .read(crashReportControllerProvider.notifier)
        .reportError(
          details.exception,
          details.stack,
          kind: CrashKind.flutter,
        );
  };

  PlatformDispatcher.instance.onError = (error, stack) {
    container
        .read(crashReportControllerProvider.notifier)
        .reportError(
          error,
          stack,
        );
    return true;
  };

  runApp(
    UncontrolledProviderScope(
      container: container,
      child: const TshopApp(),
    ),
  );
}
