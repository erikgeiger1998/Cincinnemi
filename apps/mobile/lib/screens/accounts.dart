import 'package:flutter/material.dart';

import '../api.dart';
import '../i18n.dart';
import '../icons.dart';
import '../models.dart';
import '../session.dart';
import '../theme.dart';
import '../tv_keyboard.dart';
import '../ui.dart';
import '../widgets.dart';

/// Signing in, and the "Who's watching?" screen.
class AccountScreen extends StatefulWidget {
  const AccountScreen({super.key, required this.session});
  final Session session;

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  final _username = TextEditingController();
  final _password = TextEditingController();
  Profile? _locked;
  bool _adding = false;
  bool _busy = false;
  String? _error;

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } on ApiError catch (error) {
      _error = error.message;
    }
    if (mounted) setState(() => _busy = false);
  }

  void _signIn() => _run(
    () => widget.session.signIn(
      _locked?.username ?? _username.text.trim(),
      _password.text,
    ),
  );

  void _choose(Profile profile) {
    if (profile.needsPassword) {
      setState(() {
        _locked = profile;
        _password.clear();
        _error = null;
      });
    } else {
      _run(() => widget.session.switchProfile(profile.id));
    }
  }

  @override
  void dispose() {
    _username.dispose();
    _password.dispose();
    super.dispose();
  }

  Widget _form() => ConstrainedBox(
    constraints: const BoxConstraints(maxWidth: 420),
    child: AutofillGroup(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_locked != null) ...[
            Center(child: Avatar(_locked!.avatar)),
            const SizedBox(height: 10),
            Center(
              child: Text(_locked!.name.toUpperCase(), style: marquee(30)),
            ),
          ] else ...[
            Text(tr('Sign in').toUpperCase(), style: marquee(34)),
            const SizedBox(height: 18),
            Field(
              label: tr('Username'),
              child: RemoteTextField(
                fieldKey: const ValueKey('username'),
                controller: _username,
                label: tr('Username'),
                autofocus: true,
                textInputAction: TextInputAction.next,
                autofillHints: const [AutofillHints.username],
                onDone: () => FocusScope.of(context).nextFocus(),
              ),
            ),
          ],
          const SizedBox(height: 14),
          Field(
            label: tr('Password'),
            child: RemoteTextField(
              fieldKey: const ValueKey('password'),
              controller: _password,
              label: tr('Password'),
              autofocus: _locked != null,
              obscureText: true,
              autofillHints: const [AutofillHints.password],
              onSubmitted: (_) => _signIn(),
            ),
          ),
          const SizedBox(height: 22),
          TicketButton(
            key: const ValueKey('sign-in'),
            expand: true,
            label: tr('Sign in'),
            onTap: _busy ? null : _signIn,
          ),
          if (_locked != null ||
              (_adding && widget.session.status!.profiles.isNotEmpty)) ...[
            const SizedBox(height: 12),
            FrameButton(
              glyph: Glyph.back,
              label: tr('Back to profiles'),
              onTap: () => setState(() {
                _locked = null;
                _adding = false;
                _error = null;
              }),
            ),
          ],
        ],
      ),
    ),
  );

  Widget _tile(
    String name,
    Widget picture,
    VoidCallback onTap, {
    bool autofocus = false,
  }) => SizedBox(
    width: 124,
    child: Framed(
      autofocus: autofocus,
      onTap: onTap,
      label: name,
      child: Padding(
        padding: const EdgeInsets.all(3),
        child: Column(
          children: [
            picture,
            const SizedBox(height: 8),
            Text(
              name,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: body(15, weight: 600, color: sand),
            ),
          ],
        ),
      ),
    ),
  );

  Widget _profiles(List<Profile> profiles) => Column(
    children: [
      Text(
        tr('Who’s watching?').toUpperCase(),
        textAlign: TextAlign.center,
        style: marquee(42, weight: 900),
      ),
      const SizedBox(height: 26),
      Wrap(
        alignment: WrapAlignment.center,
        spacing: 14,
        runSpacing: 16,
        children: [
          for (final (i, profile) in profiles.indexed)
            _tile(
              profile.name,
              Stack(
                children: [
                  Avatar(profile.avatar, size: 108),
                  if (profile.needsPassword)
                    const Positioned(
                      right: 6,
                      bottom: 6,
                      child: CIcon(Glyph.lock, size: 20, color: onAmber),
                    ),
                ],
              ),
              () => _choose(profile),
              autofocus: i == 0,
            ),
          _tile(
            tr('Add profile'),
            Container(
              width: 108,
              height: 108,
              decoration: BoxDecoration(
                color: panel,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: line),
              ),
              child: const Center(
                child: CIcon(Glyph.plus, size: 44, color: amber),
              ),
            ),
            () => setState(() => _adding = true),
          ),
        ],
      ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    final status = widget.session.status!;
    final Widget content;
    if (status.setupRequired) {
      content = Column(
        children: [
          Text(
            tr(
              'Open your server in a web browser first and create the administrator account.',
            ),
            textAlign: TextAlign.center,
            style: body(15, color: sand),
          ),
          const SizedBox(height: 18),
          TicketButton(
            label: tr('Try again'),
            glyph: Glyph.retry,
            autofocus: true,
            onTap: widget.session.refresh,
          ),
        ],
      );
    } else if (status.profiles.isNotEmpty && !_adding && _locked == null) {
      content = _profiles(status.profiles);
    } else {
      content = _form();
    }
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: Column(
              children: [
                const Logo(size: 36, stacked: true),
                const SizedBox(height: 32),
                content,
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 14),
                    child: Text(
                      _error!,
                      textAlign: TextAlign.center,
                      style: body(14, color: alarm),
                    ),
                  ),
                const SizedBox(height: 28),
                Pressable(
                  onTap: widget.session.disconnect,
                  label: tr('Change server'),
                  builder: (_, lit) => Padding(
                    padding: const EdgeInsets.all(8),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const CIcon(Glyph.server, size: 20, color: amber),
                        const SizedBox(width: 10),
                        Flexible(
                          child: Text(
                            '${tr('Change server')} · ${widget.session.api!.base.host}',
                            style: body(14, color: lit ? cream : dim),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
