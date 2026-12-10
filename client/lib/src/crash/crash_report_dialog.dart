import 'dart:async';
import 'dart:math' as math;
import 'dart:ui' show ImageFilter;

import 'package:flutter_hooks/flutter_hooks.dart';
import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/crash/crash_report.dart';
import 'package:tshop/src/crash/crash_reporter.dart';
import 'package:tshop/src/input/gamepad_action.dart';
import 'package:tshop/src/input/gamepad_scope.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/pad_glyph.dart';
import 'package:tshop/src/theme/widgets/tshop_button.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_chrome.dart';

const Color _scrimOverlayColor = Color(0x7A0A0E18);
const double _backdropBlurSigma = 6;
const double _maxDialogWidth = 500;
const double _dialogWidthFraction = 0.9;
const int _previewMaxChars = 1200;

const BoxShadow _dialogLiftShadow = BoxShadow(
  color: Color(0x590A0E18),
  offset: Offset(0, 24),
  blurRadius: 60,
);

/// Voluntary crash reporting prompt overlay shown when an unhandled error or
/// native crash occurs.
///
/// Defaults gamepad focus to **No** so button mashing during a crash never
/// submits a report accidentally.
class CrashReportDialog extends HookConsumerWidget {
  /// Creates the crash report confirmation dialog.
  const CrashReportDialog({
    required this.state,
    required this.onSend,
    required this.onDismiss,
    super.key,
  });

  /// Active crash prompt state.
  final CrashReportState state;

  /// Invoked when the user explicitly selects **Yes** (or **Retry**).
  final VoidCallback onSend;

  /// Invoked when the user selects **No**, **Done**, or cancels.
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final report = state.pendingReport;
    if (report == null) {
      return const SizedBox.shrink();
    }

    final tokens = context.tshop;
    final textTheme = Theme.of(context).textTheme;
    // Focus starts on "No" (false) so accidental A presses never send data.
    final yesFocused = useState(false);
    final showDetails = useState(false);

    useEffect(() {
      yesFocused.value = false;
      showDetails.value = false;
      return null;
    }, <Object?>[report.occurredAt, report.errorSummary]);

    void handleAction(GamepadAction action) {
      switch (state.phase) {
        case CrashPromptPhase.idle:
          return;
        case CrashPromptPhase.sending:
          return;
        case CrashPromptPhase.sent:
          if (action == GamepadAction.confirm || action == GamepadAction.back) {
            onDismiss();
          }
          return;
        case CrashPromptPhase.prompt:
        case CrashPromptPhase.failed:
          switch (action) {
            case GamepadAction.left:
              yesFocused.value = false;
            case GamepadAction.right:
              yesFocused.value = true;
            case GamepadAction.confirm:
              if (yesFocused.value) {
                onSend();
              } else {
                onDismiss();
              }
            case GamepadAction.back:
              onDismiss();
            case GamepadAction.secondary:
              showDetails.value = !showDetails.value;
            case GamepadAction.up:
            case GamepadAction.down:
            case GamepadAction.searchOrRetry:
            case GamepadAction.tabPrev:
            case GamepadAction.tabNext:
            case GamepadAction.menu:
              break;
          }
      }
    }

    final viewportWidth = MediaQuery.sizeOf(context).width;
    final cardWidth = math.min(
      _maxDialogWidth,
      viewportWidth * _dialogWidthFraction,
    );

    return TshopGamepadScope(
      onAction: handleAction,
      child: Semantics(
        scopesRoute: true,
        explicitChildNodes: true,
        namesRoute: true,
        label: 'App crashed, send this to developer?',
        child: Stack(
          fit: StackFit.expand,
          children: [
            GestureDetector(
              onTap: state.phase == CrashPromptPhase.sending ? null : onDismiss,
              behavior: HitTestBehavior.opaque,
              child: BackdropFilter(
                filter: ImageFilter.blur(
                  sigmaX: _backdropBlurSigma,
                  sigmaY: _backdropBlurSigma,
                ),
                child: const ColoredBox(color: _scrimOverlayColor),
              ),
            ),
            SafeArea(
              child: Center(
                child: GestureDetector(
                  onTap: () {},
                  child: Container(
                    width: cardWidth,
                    constraints: const BoxConstraints(maxHeight: 420),
                    padding: const EdgeInsets.fromLTRB(18, 18, 18, 10),
                    decoration: BoxDecoration(
                      color: tokens.card,
                      borderRadius: BorderRadius.circular(
                        TshopMetrics.shelfRadius,
                      ),
                      boxShadow: <BoxShadow>[
                        ...tokens.cardShadow,
                        _dialogLiftShadow,
                      ],
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      spacing: 10,
                      children: [
                        _CrashHeader(
                          report: report,
                          isCapturingLogcat: state.isCapturingLogcat,
                        ),
                        Flexible(
                          child: SingleChildScrollView(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              spacing: 8,
                              children: [
                                Text(
                                  _bodyMessage(state),
                                  style: textTheme.bodyMedium?.copyWith(
                                    color: tokens.ink2,
                                    height: 1.35,
                                  ),
                                ),
                                Container(
                                  padding: const EdgeInsets.all(10),
                                  decoration: BoxDecoration(
                                    color: tokens.chip,
                                    borderRadius: BorderRadius.circular(
                                      TshopMetrics.cardRadius,
                                    ),
                                  ),
                                  child: Text(
                                    report.errorSummary,
                                    maxLines: 3,
                                    overflow: TextOverflow.ellipsis,
                                    style: textTheme.bodySmall?.copyWith(
                                      color: tokens.ink,
                                      fontFamily: 'monospace',
                                      height: 1.35,
                                    ),
                                  ),
                                ),
                                if (state.phase == CrashPromptPhase.failed && state.uploadError != null)
                                  Text(
                                    'Could not send report: ${state.uploadError}',
                                    style: textTheme.bodySmall?.copyWith(
                                      color: tokens.badInk,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                if (showDetails.value) _CrashDetailsPreview(report: report),
                              ],
                            ),
                          ),
                        ),
                        _CrashActionsBar(
                          state: state,
                          yesFocused: yesFocused.value,
                          showDetails: showDetails.value,
                          onSelectNo: () {
                            yesFocused.value = false;
                            onDismiss();
                          },
                          onSelectYes: () {
                            yesFocused.value = true;
                            onSend();
                          },
                          onToggleDetails: () => showDetails.value = !showDetails.value,
                        ),
                        _CrashLegend(
                          phase: state.phase,
                          showDetails: showDetails.value,
                          onToggleDetails: () => showDetails.value = !showDetails.value,
                          onDismiss: onDismiss,
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Overlay host that watches [crashReportControllerProvider] and renders
/// [CrashReportDialog] whenever a voluntary crash prompt is active.
class CrashReportOverlay extends ConsumerWidget {
  /// Creates an overlay host rendering [child] beneath any active crash dialog.
  const CrashReportOverlay({required this.child, super.key});

  /// Main app subtree underneath the modal overlay.
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final crashState = ref.watch(crashReportControllerProvider);
    final controller = ref.read(crashReportControllerProvider.notifier);

    return Stack(
      fit: StackFit.expand,
      children: [
        child,
        if (crashState.isVisible)
          CrashReportDialog(
            state: crashState,
            onSend: () => unawaited(controller.sendPendingCrash()),
            onDismiss: () => unawaited(controller.dismissPendingCrash()),
          ),
      ],
    );
  }
}

class _CrashHeader extends StatelessWidget {
  const _CrashHeader({
    required this.report,
    required this.isCapturingLogcat,
  });

  final CrashReport report;
  final bool isCapturingLogcat;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final textTheme = Theme.of(context).textTheme;

    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.start,
      spacing: 6,
      children: [
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            TshopChip(
              '${report.crashKind.displayLabel.toUpperCase()} CRASH',
              tone: TshopChipTone.bad,
            ),
            if (isCapturingLogcat)
              const TshopChip('Capturing logcat…', tone: TshopChipTone.accent)
            else
              TshopChip(
                report.logcatSource.displayLabel,
                tone: report.logcatSource == LogcatSource.pserviceRoot ? TshopChipTone.accent : TshopChipTone.plain,
              ),
          ],
        ),
        Text(
          'App crashed, send this to developer?',
          style: textTheme.headlineSmall?.copyWith(
            fontSize: 20,
            fontWeight: FontWeight.w900,
            color: tokens.ink,
          ),
        ),
      ],
    );
  }
}

class _CrashDetailsPreview extends StatelessWidget {
  const _CrashDetailsPreview({required this.report});

  final CrashReport report;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final textTheme = Theme.of(context).textTheme;
    final preview = _buildDetailsPreviewText(report);

    return Container(
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: tokens.chip,
        borderRadius: BorderRadius.circular(TshopMetrics.cardRadius),
        border: Border.all(color: tokens.hairline),
      ),
      child: SelectableText(
        preview,
        style: textTheme.bodySmall?.copyWith(
          color: tokens.ink2,
          fontFamily: 'monospace',
          fontSize: 11,
          height: 1.3,
        ),
      ),
    );
  }
}

class _CrashActionsBar extends StatelessWidget {
  const _CrashActionsBar({
    required this.state,
    required this.yesFocused,
    required this.showDetails,
    required this.onSelectNo,
    required this.onSelectYes,
    required this.onToggleDetails,
  });

  final CrashReportState state;
  final bool yesFocused;
  final bool showDetails;
  final VoidCallback onSelectNo;
  final VoidCallback onSelectYes;
  final VoidCallback onToggleDetails;

  @override
  Widget build(BuildContext context) {
    switch (state.phase) {
      case CrashPromptPhase.idle:
        return const SizedBox.shrink();
      case CrashPromptPhase.sending:
        return const Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TshopButton(
              label: 'Sending…',
              pad: null,
              tone: TshopButtonTone.disabled,
            ),
          ],
        );
      case CrashPromptPhase.sent:
        return Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            TshopButton(
              label: 'Done',
              tone: TshopButtonTone.open,
              focused: true,
              onPressed: onSelectNo,
            ),
          ],
        );
      case CrashPromptPhase.prompt:
      case CrashPromptPhase.failed:
        final confirmLabel = state.phase == CrashPromptPhase.failed ? 'Retry' : 'Yes';
        return Wrap(
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: 8,
          runSpacing: 8,
          children: [
            TshopButton(
              label: showDetails ? 'Hide details' : 'View details',
              pad: PadButton.x,
              tone: TshopButtonTone.ghost,
              small: true,
              onPressed: onToggleDetails,
            ),
            Row(
              mainAxisSize: MainAxisSize.min,
              spacing: 10,
              children: [
                TshopButton(
                  label: 'No',
                  pad: !yesFocused ? PadButton.a : PadButton.b,
                  tone: TshopButtonTone.quiet,
                  focused: !yesFocused,
                  onPressed: onSelectNo,
                ),
                TshopButton(
                  label: confirmLabel,
                  pad: yesFocused ? PadButton.a : null,
                  tone: state.phase == CrashPromptPhase.failed ? TshopButtonTone.retry : TshopButtonTone.primary,
                  focused: yesFocused,
                  onPressed: onSelectYes,
                ),
              ],
            ),
          ],
        );
    }
  }
}

class _CrashLegend extends StatelessWidget {
  const _CrashLegend({
    required this.phase,
    required this.showDetails,
    required this.onToggleDetails,
    required this.onDismiss,
  });

  final CrashPromptPhase phase;
  final bool showDetails;
  final VoidCallback onToggleDetails;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    if (phase == CrashPromptPhase.sending) {
      return const SizedBox.shrink();
    }
    if (phase == CrashPromptPhase.sent) {
      return TshopLegend(
        left: const <LegendItem>[],
        right: <LegendItem>[
          LegendItem(button: PadButton.a, label: 'Close', onTap: onDismiss),
        ],
      );
    }
    return TshopLegend(
      left: <LegendItem>[
        const LegendItem(button: PadButton.dpad, label: 'Choose'),
        LegendItem(
          button: PadButton.x,
          label: showDetails ? 'Hide details' : 'Details',
          onTap: onToggleDetails,
        ),
      ],
      right: <LegendItem>[
        LegendItem(button: PadButton.b, label: 'No', onTap: onDismiss),
      ],
    );
  }
}

String _bodyMessage(CrashReportState state) {
  return switch (state.phase) {
    CrashPromptPhase.sent => 'Crash report sent to the tShop developer. Thank you for helping fix this!',
    CrashPromptPhase.sending => 'Sending your crash report and captured logs to the tShop server…',
    CrashPromptPhase.failed => 'Sending is completely voluntary. You can retry sending this report or discard it.',
    CrashPromptPhase.prompt || CrashPromptPhase.idle =>
      'Sending is completely voluntary - nothing is sent unless you choose Yes. '
          'If you agree, this error trace, device model, and captured logcat output will be sent to the tShop server.',
  };
}

String _buildDetailsPreviewText(CrashReport report) {
  final buffer = StringBuffer()
    ..writeln('Platform: ${report.platform}${report.androidSdkInt != null ? ' (API ${report.androidSdkInt})' : ''}')
    ..writeln('Logcat source: ${report.logcatSource.displayLabel}');
  if (report.deviceModel != null && report.deviceModel!.isNotEmpty) {
    buffer.writeln('Device: ${report.deviceManufacturer ?? ''} ${report.deviceModel}'.trim());
  }
  if (report.stackTrace != null && report.stackTrace!.isNotEmpty) {
    buffer
      ..writeln('\n--- Stack Trace ---')
      ..writeln(_truncate(report.stackTrace!, _previewMaxChars));
  }
  if (report.logcat != null && report.logcat!.isNotEmpty) {
    buffer
      ..writeln('\n--- Logcat (tail) ---')
      ..writeln(_tail(report.logcat!, _previewMaxChars));
  }
  return buffer.toString().trim();
}

String _truncate(String value, int maxChars) {
  if (value.length <= maxChars) {
    return value;
  }
  return '${value.substring(0, maxChars)}\n… (truncated preview)';
}

String _tail(String value, int maxChars) {
  if (value.length <= maxChars) {
    return value;
  }
  return '… (showing tail)\n${value.substring(value.length - maxChars)}';
}
