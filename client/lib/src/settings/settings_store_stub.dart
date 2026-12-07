import 'package:tshop/src/settings/settings_store.dart';

/// Web-safe fallback settings store backed by memory.
SettingsStore createPlatformSettingsStore() => InMemorySettingsStore();
