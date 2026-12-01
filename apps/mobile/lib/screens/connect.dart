import 'package:flutter/material.dart';

import '../address.dart';
import '../api.dart';
import '../i18n.dart';
import '../session.dart';
import '../theme.dart';
import '../ui.dart';
import '../widgets.dart';

/// The first screen: where is the server?
class ConnectScreen extends StatefulWidget {
  const ConnectScreen({super.key, required this.session});
  final Session session;

  @override
  State<ConnectScreen> createState() => _ConnectScreenState();
}

class _ConnectScreenState extends State<ConnectScreen> {
  late final _address = TextEditingController(text: widget.session.lastAddress);
  bool _busy = false;
  String? _error;

  Future<void> _connect() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.session.connect(_address.text);
    } on AddressError catch (error) {
      _error = tr(error.message);
    } on ApiError catch (error) {
      _error = error.message;
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  void dispose() {
    _address.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SafeArea(
      child: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Logo(size: 46, stacked: true, align: CrossAxisAlignment.start),
                const SizedBox(height: 4),
                const SectionTitle('', padding: EdgeInsets.zero),
                const SizedBox(height: 34),
                Text(
                  tr('Connect to your server').toUpperCase(),
                  style: marquee(34, height: 1.02),
                ),
                const SizedBox(height: 10),
                Text(
                  tr(
                    'Type the address of your Cincinnemi server. It can be a local address, such as 192.168.1.50, or a web address, such as https://cinema.example.com.',
                  ),
                  style: body(14, color: sand),
                ),
                const SizedBox(height: 24),
                Field(
                  label: tr('Server address'),
                  child: TextField(
                    key: const ValueKey('address'),
                    controller: _address,
                    autofocus: true,
                    autocorrect: false,
                    enableSuggestions: false,
                    keyboardType: TextInputType.url,
                    textInputAction: TextInputAction.go,
                    onSubmitted: (_) => _connect(),
                    style: body(17),
                    decoration: const InputDecoration(hintText: '192.168.1.50'),
                  ),
                ),
                if (_error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(_error!, style: body(14, color: alarm)),
                  ),
                const SizedBox(height: 22),
                TicketButton(
                  key: const ValueKey('connect'),
                  expand: true,
                  label: tr(_busy ? 'Connecting…' : 'Connect'),
                  onTap: _busy ? null : _connect,
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}
