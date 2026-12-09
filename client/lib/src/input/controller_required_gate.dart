import 'dart:async';
import 'dart:math' as math;

import 'package:hooks_riverpod/hooks_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:tshop/src/input/gamepad_action.dart';
import 'package:tshop/src/input/gamepad_scope.dart';
import 'package:tshop/src/input/input_providers.dart';
import 'package:tshop/src/platform/app_services.dart';
import 'package:tshop/src/theme/tshop_tokens.dart';
import 'package:tshop/src/theme/widgets/tshop_button.dart';
import 'package:tshop/src/theme/widgets/tshop_chip.dart';
import 'package:tshop/src/theme/widgets/tshop_wallpaper.dart';

const double _maxCardWidth = 540;
const double _cardWidthFraction = 0.88;
const double _badgeSize = 68;
const double _badgeIconSize = 36;

/// Blocks the app behind a full-screen [ControllerRequiredScreen] whenever the
/// host requires a game controller (for example Android TV) and none is
/// attached.
class ControllerRequiredGate extends ConsumerWidget {
  /// Creates a controller requirement gate around [child].
  const ControllerRequiredGate({
    required this.child,
    super.key,
  });

  /// Main app subtree rendered when a controller is attached or not required.
  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final controllerMissing = ref.watch(controllerRequiredMissingProvider);
    if (!controllerMissing) {
      return child;
    }

    final services = ref.read(appServicesProvider);
    return ControllerRequiredScreen(
      onExit: () => unawaited(services.exitApp()),
    );
  }
}

/// Full-screen error shown on Android TV / touchless hosts when only a remote
/// is present and no game controller is connected.
class ControllerRequiredScreen extends StatelessWidget {
  /// Creates the full-screen controller-required error view.
  const ControllerRequiredScreen({
    required this.onExit,
    super.key,
  });

  /// Invoked when the user selects the Exit button via remote or pointer.
  final VoidCallback onExit;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tshop;
    final textTheme = Theme.of(context).textTheme;
    final viewportWidth = MediaQuery.sizeOf(context).width;
    final cardWidth = math.min(_maxCardWidth, viewportWidth * _cardWidthFraction);

    void handleAction(GamepadAction action) {
      if (action == GamepadAction.confirm) {
        onExit();
      }
    }

    return TshopGamepadScope(
      onAction: handleAction,
      ignoreWhenTextInputFocused: false,
      child: PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) {
            onExit();
          }
        },
        child: Scaffold(
          body: TshopWallpaper(
            child: SafeArea(
              child: Center(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(24),
                  child: Semantics(
                    scopesRoute: true,
                    explicitChildNodes: true,
                    namesRoute: true,
                    label: 'Game controller required',
                    child: Container(
                      width: cardWidth,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 28,
                        vertical: 28,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.card,
                        borderRadius: BorderRadius.circular(
                          TshopMetrics.shelfRadius,
                        ),
                        border: Border.all(color: tokens.hairline),
                        boxShadow: tokens.cardShadow,
                      ),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Container(
                            width: _badgeSize,
                            height: _badgeSize,
                            decoration: BoxDecoration(
                              color: TshopBrand.bad.withValues(alpha: 0.14),
                              shape: BoxShape.circle,
                            ),
                            child: Icon(
                              Icons.sports_esports_rounded,
                              size: _badgeIconSize,
                              color: tokens.badInk,
                            ),
                          ),
                          const SizedBox(height: 16),
                          const TshopChip(
                            'CONTROLLER REQUIRED',
                            tone: TshopChipTone.bad,
                          ),
                          const SizedBox(height: 14),
                          Text(
                            'Connect a game controller',
                            textAlign: TextAlign.center,
                            style: textTheme.headlineSmall?.copyWith(
                              fontSize: 24,
                              fontWeight: FontWeight.w900,
                              color: tokens.ink,
                            ),
                          ),
                          const SizedBox(height: 10),
                          Text(
                            'tShop requires a game controller and cannot be used with a TV remote alone. '
                            'Connect a Bluetooth or USB controller to continue, or exit tShop.',
                            textAlign: TextAlign.center,
                            style: textTheme.bodyMedium?.copyWith(
                              fontSize: 15,
                              color: tokens.ink2,
                              height: 1.45,
                            ),
                          ),
                          const SizedBox(height: 24),
                          TshopButton(
                            label: 'Exit tShop',
                            pad: null,
                            tone: TshopButtonTone.retry,
                            focused: true,
                            onPressed: onExit,
                          ),
                          const SizedBox(height: 16),
                          Text(
                            'Waiting for a controller…',
                            textAlign: TextAlign.center,
                            style: textTheme.bodySmall?.copyWith(
                              color: tokens.ink3,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
