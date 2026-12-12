import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:go_router/go_router.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/catalog/catalog_provider.dart';
import 'package:tshop/src/config/tshop_config.dart';
import 'package:tshop/src/input/gamepad_action.dart';
import 'package:tshop/src/input/gamepad_scope.dart';
import 'package:tshop/src/input/input_providers.dart';
import 'package:tshop/src/install/install_queue_provider.dart';
import 'package:tshop/src/logging/app_talker.dart';
import 'package:tshop/src/routing/app_routes.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/pad_glyph.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';
import 'package:tshop/src/theme/widgets/tshop_settings.dart';
import 'package:tshop/src/theme/widgets/tshop_surfaces.dart';
import 'package:tshop/src/theme/widgets/tshop_wallpaper.dart';
import 'package:url_launcher/url_launcher.dart';

const String _libraryPath = '/library';
const String _settingsPath = '/settings';
const double _settingsMaxWidth = 760;
const double _policyColumnsBreakpoint = 520;
const List<String> _shortMonths = <String>[
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
final Uri _sourceCodeUri = Uri.parse('https://github.com/anaisbetts/tshop');

/// Callback invoked when [SettingsPage] opens an external URL.
typedef SettingsUrlLauncher = Future<bool> Function(Uri uri);

enum _SettingsRowId {
  buttonLabels,
  checkUpdates,
  catalogTimestamp,
  privacyMode,
  publicStats,
  sourceCode,
  licenses,
}

/// Settings and About screen for tShop.
class SettingsPage extends HookConsumerWidget {
  /// Creates the Settings page.
  const SettingsPage({
    super.key,
    this.embedded = false,
    this.isActive = true,
    this.onDestination,
    this.urlLauncher,
  });

  /// Whether this page is hosted inside the shared top-level tab shell.
  final bool embedded;

  /// Whether this tab is currently active inside the top-level pager.
  final bool isActive;

  /// Optional callback for top-level tab navigation.
  final ValueChanged<TshopDestination>? onDestination;

  /// Optional external URL launcher override for tests.
  final SettingsUrlLauncher? urlLauncher;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final config = ref.watch(tshopConfigProvider);
    final deviceInfo = ref.watch(deviceInfoProvider).value;
    final catalogAsync = ref.watch(catalogProvider);
    final libraryCount = ref.watch(libraryBadgeCountProvider);
    final privacyMode = ref.watch(privacyModeProvider);
    final controllerLayout = ref.watch(controllerLayoutInfoProvider);
    final glyphOverride = ref.watch(padGlyphOverrideProvider);
    final talker = ref.watch(talkerProvider);

    final catalogState = catalogAsync.value;
    final catalog = catalogState?.catalog;
    final isOnline = catalogState != null ? !catalogState.isOffline : !catalogAsync.hasError;
    final isRefreshing = catalogState?.isRefreshing ?? false;
    final statsUri = config.statsUri;

    const rowIds = _SettingsRowId.values;

    final focusedRow = useState<_SettingsRowId>(rowIds.first);
    final effectiveFocus = rowIds.contains(focusedRow.value) ? focusedRow.value : rowIds.first;
    final rowKeys = useMemoized(
      () => <_SettingsRowId, GlobalKey>{
        for (final id in _SettingsRowId.values) id: GlobalKey(),
      },
    );

    void focusRow(_SettingsRowId id) {
      focusedRow.value = id;
      final rowContext = rowKeys[id]?.currentContext;
      final rowObject = rowContext?.findRenderObject();
      final scrollable = rowContext == null ? null : Scrollable.maybeOf(rowContext);
      if (rowContext != null && rowObject != null && rowObject.attached && scrollable != null) {
        scrollable.position.ensureVisible(
          rowObject,
          duration: MediaQuery.disableAnimationsOf(rowContext) ? Duration.zero : const Duration(milliseconds: 140),
          curve: Curves.easeOut,
          alignmentPolicy: ScrollPositionAlignmentPolicy.keepVisibleAtEnd,
        );
      }
    }

    void goToDestination(TshopDestination destination) {
      if (onDestination != null) {
        onDestination!(destination);
        return;
      }
      _navigateToDestination(context, destination);
    }

    void setPrivacyMode(bool enabled) {
      focusedRow.value = _SettingsRowId.privacyMode;
      unawaited(HapticFeedback.lightImpact());
      ref.read(privacyModeProvider.notifier).setEnabled(enabled: enabled);
    }

    void togglePrivacyMode() {
      setPrivacyMode(!privacyMode);
    }

    void cycleButtonLabels() {
      focusedRow.value = _SettingsRowId.buttonLabels;
      unawaited(HapticFeedback.lightImpact());
      ref.read(padGlyphOverrideProvider.notifier).cycle();
    }

    void checkForUpdatesNow() {
      focusedRow.value = _SettingsRowId.checkUpdates;
      if (isRefreshing) {
        return;
      }
      unawaited(ref.read(catalogProvider.notifier).refresh(forceRefresh: true));
    }

    Future<void> openExternal(Uri uri, _SettingsRowId rowId) async {
      focusedRow.value = rowId;
      final launcher = urlLauncher ?? _defaultLaunchUrl;
      try {
        await launcher(uri);
      } on Object catch (error, stackTrace) {
        talker.error('Failed to launch $uri', error, stackTrace);
      }
    }

    final versionLabel = _formatVersion(
      versionName: deviceInfo?.appVersionName ?? '',
      versionCode: deviceInfo?.appVersionCode ?? 0,
    );

    void openLicenses() {
      focusedRow.value = _SettingsRowId.licenses;
      showLicensePage(
        context: context,
        applicationName: 'tShop',
        applicationVersion: versionLabel,
      );
    }

    void activateRow(_SettingsRowId rowId) {
      switch (rowId) {
        case _SettingsRowId.privacyMode:
          togglePrivacyMode();
        case _SettingsRowId.buttonLabels:
          cycleButtonLabels();
        case _SettingsRowId.checkUpdates:
          checkForUpdatesNow();
        case _SettingsRowId.catalogTimestamp:
          focusRow(_SettingsRowId.catalogTimestamp);
        case _SettingsRowId.publicStats:
          unawaited(openExternal(statsUri, _SettingsRowId.publicStats));
        case _SettingsRowId.sourceCode:
          unawaited(openExternal(_sourceCodeUri, _SettingsRowId.sourceCode));
        case _SettingsRowId.licenses:
          openLicenses();
      }
    }

    void moveFocus(int delta) {
      final currentIndex = rowIds.indexOf(effectiveFocus);
      final nextIndex = (currentIndex + delta).clamp(0, rowIds.length - 1);
      if (nextIndex != currentIndex) {
        focusRow(rowIds[nextIndex]);
        unawaited(HapticFeedback.selectionClick());
      } else {
        unawaited(HapticFeedback.lightImpact());
      }
    }

    void handleAction(GamepadAction action) {
      switch (action) {
        case GamepadAction.tabPrev:
          goToDestination(TshopDestination.library);
        case GamepadAction.tabNext:
          goToDestination(TshopDestination.browse);
        case GamepadAction.up:
          moveFocus(-1);
        case GamepadAction.down:
          moveFocus(1);
        case GamepadAction.confirm:
          activateRow(effectiveFocus);
        case GamepadAction.left:
        case GamepadAction.right:
        case GamepadAction.back:
        case GamepadAction.secondary:
        case GamepadAction.searchOrRetry:
        case GamepadAction.menu:
          break;
      }
    }

    final confirmActionLabel = switch (effectiveFocus) {
      _SettingsRowId.privacyMode => 'Toggle',
      _SettingsRowId.buttonLabels => 'Change',
      _SettingsRowId.checkUpdates => 'Check',
      _SettingsRowId.catalogTimestamp => null,
      _SettingsRowId.publicStats || _SettingsRowId.sourceCode || _SettingsRowId.licenses => 'Open',
    };

    final generalRows = <TshopSettingsRow>[
      TshopSettingsRow(
        key: rowKeys[_SettingsRowId.buttonLabels],
        title: 'Button labels',
        description: 'Override face-button glyphs. Detected: ${describeControllerLayout(controllerLayout)}.',
        focused: effectiveFocus == _SettingsRowId.buttonLabels,
        onTap: cycleButtonLabels,
        trailing: TshopRowValue(describePadGlyphOverride(glyphOverride)),
      ),
      TshopSettingsRow(
        key: rowKeys[_SettingsRowId.checkUpdates],
        title: 'Check for updates now',
        description: 'Refresh the signed catalog and check installed apps for updates.',
        focused: effectiveFocus == _SettingsRowId.checkUpdates,
        onTap: checkForUpdatesNow,
        trailing: TshopRowValue(
          isRefreshing ? 'Checking…' : _formatLastChecked(catalogState?.lastCheckedAt),
        ),
      ),
      TshopSettingsRow(
        key: rowKeys[_SettingsRowId.catalogTimestamp],
        title: 'Catalog',
        description: 'Last published catalog snapshot.',
        focused: effectiveFocus == _SettingsRowId.catalogTimestamp,
        onTap: () => focusRow(_SettingsRowId.catalogTimestamp),
        trailing: TshopRowValue(_formatCatalogTimestamp(catalog?.generatedAt)),
      ),
    ];

    final privacyRows = <TshopSettingsRow>[
      TshopSettingsRow(
        key: rowKeys[_SettingsRowId.privacyMode],
        title: 'Privacy Mode',
        description:
            'Do not send any anonymized information to the shop. APKs download directly from the publisher '
            '(such as GitHub) and never fall back to tShop on failure. Downloads will likely be slower '
            'and could hit rate limits.',
        focused: effectiveFocus == _SettingsRowId.privacyMode,
        onTap: togglePrivacyMode,
        trailing: TshopSwitch(
          value: privacyMode,
          onChanged: setPrivacyMode,
        ),
      ),
      TshopSettingsRow(
        key: rowKeys[_SettingsRowId.publicStats],
        title: 'Public stats',
        description: 'Every download number tShop has - opens in your browser.',
        focused: effectiveFocus == _SettingsRowId.publicStats,
        onTap: () => unawaited(openExternal(statsUri, _SettingsRowId.publicStats)),
        trailing: const TshopRowValue('Open ↗'),
      ),
    ];

    final aboutRows = <TshopSettingsRow>[
      TshopSettingsRow(
        key: rowKeys[_SettingsRowId.sourceCode],
        title: 'Source code',
        description: 'Browse the source repository and report issues on GitHub.',
        focused: effectiveFocus == _SettingsRowId.sourceCode,
        onTap: () => unawaited(openExternal(_sourceCodeUri, _SettingsRowId.sourceCode)),
        trailing: const TshopRowValue('github.com/anaisbetts/tshop ↗'),
      ),
      TshopSettingsRow(
        key: rowKeys[_SettingsRowId.licenses],
        title: 'Open-source licenses',
        focused: effectiveFocus == _SettingsRowId.licenses,
        onTap: openLicenses,
        trailing: const TshopRowValue('›'),
      ),
    ];

    final pageContent = Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 8,
        children: [
          TshopInfoStrip(
            title: 'Settings',
            summary: privacyMode ? 'Privacy Mode enabled · APKs download directly from upstream.' : null,
            chips: <TshopChip>[
              if (privacyMode) const TshopChip('Privacy Mode', tone: TshopChipTone.accent),
              if (config.channel != TshopChannel.release) TshopChip(config.channel.displayName),
            ],
          ),
          Expanded(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              child: Align(
                alignment: Alignment.topLeft,
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: _settingsMaxWidth),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: 12,
                    children: [
                      TshopSettingsPanel(rows: generalRows),
                      _PrivacyPolicyCard(rows: privacyRows),
                      _SettingsSectionCard(
                        heading: 'About tShop',
                        rows: aboutRows,
                        child: TshopFacts(<(String, String)>[
                          ('Channel', config.channel.displayName),
                          ('Catalog URL', config.catalogBaseUrl.toString()),
                          if (deviceInfo != null && deviceInfo.appPackageName.isNotEmpty) ('Package', deviceInfo.appPackageName),
                          if (versionLabel != null) ('Version', versionLabel),
                        ]),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          TshopLegend(
            left: <LegendItem>[
              const LegendItem(button: PadButton.dpad, label: 'Move'),
              if (confirmActionLabel != null)
                LegendItem(
                  button: PadButton.a,
                  label: confirmActionLabel,
                  onTap: () => activateRow(effectiveFocus),
                ),
            ],
          ),
        ],
      ),
    );

    if (embedded) {
      return TshopGamepadScope(
        enabled: isActive,
        onAction: handleAction,
        child: pageContent,
      );
    }

    return TshopGamepadScope(
      enabled: isActive,
      onAction: handleAction,
      child: Scaffold(
        body: TshopWallpaper(
          child: SafeArea(
            child: Padding(
              padding: const EdgeInsets.only(top: 10, bottom: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: 8,
                children: [
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 14),
                    child: TshopTopBar(
                      destination: TshopDestination.settings,
                      libraryCount: libraryCount,
                      online: isOnline,
                      onDestination: goToDestination,
                    ),
                  ),
                  Expanded(child: pageContent),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _SettingsSectionCard extends StatelessWidget {
  const _SettingsSectionCard({
    required this.heading,
    required this.child,
    required this.rows,
  });

  final String heading;
  final Widget child;
  final List<TshopSettingsRow> rows;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    return Container(
      decoration: BoxDecoration(
        color: tokens.card,
        borderRadius: BorderRadius.circular(TshopMetrics.shelfRadius),
        boxShadow: tokens.cardShadow,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(20, 14, 20, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              spacing: 6,
              children: [
                Text(
                  heading.toUpperCase(),
                  style: text.labelMedium?.copyWith(
                    color: tokens.ink3,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 0.48,
                  ),
                ),
                DefaultTextStyle.merge(style: text.bodyMedium, child: child),
              ],
            ),
          ),
          if (rows.isNotEmpty) ...[
            Divider(
              height: 1,
              indent: 20,
              endIndent: 20,
              color: rows.first.focused ? Colors.transparent : tokens.hairline,
            ),
            Padding(
              padding: const EdgeInsets.all(6),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: 2,
                children: [
                  for (var i = 0; i < rows.length; i++) ...[
                    if (i > 0)
                      Divider(
                        height: 1,
                        indent: 14,
                        endIndent: 14,
                        color: rows[i].focused || rows[i - 1].focused ? Colors.transparent : tokens.hairline,
                      ),
                    rows[i],
                  ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _PrivacyPolicyCard extends StatelessWidget {
  const _PrivacyPolicyCard({required this.rows});

  final List<TshopSettingsRow> rows;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final text = Theme.of(context).textTheme;
    final headingStyle = text.labelMedium?.copyWith(
      color: tokens.ink,
      fontWeight: FontWeight.w800,
    );
    final bulletStyle = text.bodySmall?.copyWith(
      color: tokens.ink2,
      height: 1.35,
    );

    final keptColumn = _PolicyBulletList(
      heading: 'Kept, per day',
      headingStyle: headingStyle,
      bulletStyle: bulletStyle,
      items: const <String>[
        'App, version, and APK variant fetched',
        'Whether it was an install or an update',
        'On failed installs: failure reason, Android OS version, and coarse build info',
        'UTC day and a count',
      ],
    );
    final neverKeptColumn = _PolicyBulletList(
      heading: 'Never kept',
      headingStyle: headingStyle,
      bulletStyle: bulletStyle,
      items: const <String>[
        'IP address or user-agent',
        'Device or advertising IDs',
        'Your other apps, searches, or browsing',
        'Successful install confirmations',
      ],
    );

    return _SettingsSectionCard(
      heading: 'What tShop knows about you',
      rows: rows,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 10,
        children: [
          Text(
            'tShop counts completed APK downloads. On failed installs, it also records '
            'the failure reason with Android OS version and coarse build info. '
            'No account, no device identifier, no automatic crash reporter, no SDK phoning home. '
            'If tShop crashes, it asks before sending anything - crash reports are only sent when you choose Yes.',
            style: text.bodyMedium?.copyWith(color: tokens.ink, height: 1.35),
          ),
          LayoutBuilder(
            builder: (context, constraints) {
              if (constraints.maxWidth >= _policyColumnsBreakpoint) {
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  spacing: 20,
                  children: [
                    Expanded(child: keptColumn),
                    Expanded(child: neverKeptColumn),
                  ],
                );
              }
              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                spacing: 10,
                children: [keptColumn, neverKeptColumn],
              );
            },
          ),
          Text(
            'Everyone sees the same public stats page. Privacy Mode fetches APKs directly from '
            'the publisher instead, so downloads are not counted at all and never fall back to tShop. '
            'Catalog and artwork fetches stay on tShop static hosting and are not analytics events.',
            style: bulletStyle,
          ),
        ],
      ),
    );
  }
}

class _PolicyBulletList extends StatelessWidget {
  const _PolicyBulletList({
    required this.heading,
    required this.items,
    this.headingStyle,
    this.bulletStyle,
  });

  final String heading;
  final List<String> items;
  final TextStyle? headingStyle;
  final TextStyle? bulletStyle;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: 3,
      children: [
        Text(heading, style: headingStyle),
        for (final item in items) Text('• $item', style: bulletStyle),
      ],
    );
  }
}

Future<bool> _defaultLaunchUrl(Uri uri) {
  return launchUrl(uri, mode: LaunchMode.externalApplication);
}

String? _formatVersion({required String versionName, required int versionCode}) {
  if (versionCode <= 0) {
    return versionName.isNotEmpty ? versionName : null;
  }
  if (versionName.isNotEmpty) {
    return '$versionName ($versionCode)';
  }
  return '$versionCode';
}

String _formatLastChecked(DateTime? checkedAt) {
  if (checkedAt == null) {
    return 'Not checked yet';
  }
  final local = checkedAt.toLocal();
  final hour = local.hour.toString().padLeft(2, '0');
  final minute = local.minute.toString().padLeft(2, '0');
  return 'Last checked $hour:$minute';
}

String _formatCatalogTimestamp(DateTime? generatedAt) {
  if (generatedAt == null) {
    return 'Not loaded';
  }
  final utc = generatedAt.toUtc();
  final month = _shortMonths[utc.month - 1];
  final hour = utc.hour.toString().padLeft(2, '0');
  final minute = utc.minute.toString().padLeft(2, '0');
  return '${utc.day} $month ${utc.year}, $hour:$minute UTC';
}

void _navigateToDestination(
  BuildContext context,
  TshopDestination destination,
) {
  switch (destination) {
    case TshopDestination.browse:
      context.go(AppRoutes.home);
    case TshopDestination.library:
      context.go(_libraryPath);
    case TshopDestination.settings:
      context.go(_settingsPath);
  }
}
