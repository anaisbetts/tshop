import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';
import 'package:tshop/src/settings/settings_store.dart';

const String _settingsFileName = 'tshop_settings.json';

/// Callback returning the base directory used by [FileSettingsStore].
typedef SettingsDirectoryProvider = Future<Directory> Function();

/// Local filesystem [SettingsStore] for Android and desktop targets.
class FileSettingsStore implements SettingsStore {
  /// Creates a [FileSettingsStore] backed by [directoryProvider].
  FileSettingsStore({SettingsDirectoryProvider? directoryProvider})
    : _directoryProvider = directoryProvider ?? getApplicationSupportDirectory;

  final SettingsDirectoryProvider _directoryProvider;

  @override
  Future<UserSettings> read() async {
    try {
      final file = await _settingsFile();
      if (!file.existsSync()) {
        return const UserSettings();
      }
      final decoded = jsonDecode(await file.readAsString());
      if (decoded is Map<String, dynamic>) {
        return UserSettings.fromJson(decoded);
      }
      return const UserSettings();
    } on Object {
      return const UserSettings();
    }
  }

  @override
  Future<void> write(UserSettings settings) async {
    final file = await _settingsFile();
    final parent = file.parent;
    if (!parent.existsSync()) {
      await parent.create(recursive: true);
    }
    final tempFile = File('${file.path}.tmp');
    await tempFile.writeAsString(jsonEncode(settings.toJson()), flush: true);
    await tempFile.rename(file.path);
  }

  Future<File> _settingsFile() async {
    final baseDir = await _directoryProvider();
    return File('${baseDir.path}/$_settingsFileName');
  }
}

/// Creates a [FileSettingsStore] backed by application support storage.
SettingsStore createPlatformSettingsStore() => FileSettingsStore();
