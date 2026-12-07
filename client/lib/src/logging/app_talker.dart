import 'dart:collection';

import 'package:flutter/foundation.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:talker_flutter/talker_flutter.dart';

const int _defaultMaxLogLines = 250;

/// Bounded in-memory ring buffer capturing recent Talker lines for voluntary
/// crash reports when native Android logcat is unavailable.
final class CrashLogBuffer {
  /// Creates a buffer keeping at most [maxLines] recent log lines.
  CrashLogBuffer({this.maxLines = _defaultMaxLogLines});

  /// Maximum number of lines retained in memory.
  final int maxLines;

  final Queue<String> _lines = Queue<String>();

  /// Appends [message] (split on newlines) to the ring buffer.
  void add(String message) {
    if (message.isEmpty || maxLines <= 0) {
      return;
    }
    for (final line in message.split('\n')) {
      final trimmed = line.trimRight();
      if (trimmed.isEmpty) {
        continue;
      }
      if (_lines.length >= maxLines) {
        _lines.removeFirst();
      }
      _lines.addLast(trimmed);
    }
  }

  /// Returns all buffered lines joined by newlines, or empty string if none.
  String dump() => _lines.join('\n');

  /// Clears all buffered lines.
  void clear() => _lines.clear();
}

/// Process-wide ring buffer of recent Talker log lines.
final CrashLogBuffer appCrashLogBuffer = CrashLogBuffer();

/// Builds the process-wide [Talker]. Debug keeps history; release logs
/// warnings and up to logcat (Android) or the browser console (web).
Talker createAppTalker({CrashLogBuffer? crashLogBuffer}) {
  final buffer = crashLogBuffer ?? appCrashLogBuffer;
  return TalkerFlutter.init(
    settings: TalkerSettings(
      // ignore: avoid_redundant_argument_values, false in release.
      useHistory: kDebugMode,
    ),
    logger: TalkerLogger(
      output: (message) {
        buffer.add(message);
        _writeTalkerLine(message);
      },
      settings: TalkerLoggerSettings(
        level: kDebugMode ? LogLevel.debug : LogLevel.warning,
      ),
    ),
  );
}

/// Shared Talker used by app code, Dio, and the router observer.
final talkerProvider = Provider<Talker>((ref) => createAppTalker());

/// Shared bounded in-memory log buffer used as fallback when native logcat is unavailable.
final crashLogBufferProvider = Provider<CrashLogBuffer>((ref) => appCrashLogBuffer);

void _writeTalkerLine(String message) {
  if (kIsWeb) {
    // Talker is the console sink on web; app code still uses Talker.
    // ignore: avoid_print
    print(message);
    return;
  }
  debugPrint(message);
}
