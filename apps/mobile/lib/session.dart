import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'api.dart';
import 'i18n.dart';
import 'models.dart';

/// Where the app keeps what it remembers. Tests replace it with a map.
abstract class Vault {
  Future<String?> read(String key);
  Future<void> write(String key, String? value);
}

class SecureVault implements Vault {
  static const _storage = FlutterSecureStorage();

  @override
  Future<String?> read(String key) => _storage.read(key: key);

  @override
  Future<void> write(String key, String? value) => value == null
      ? _storage.delete(key: key)
      : _storage.write(key: key, value: value);
}

/// The server the app is connected to and who is watching.
class Session extends ChangeNotifier {
  Session(this.vault);
  final Vault vault;

  Api? api;
  ServerStatus? status;
  String? problem;
  bool loading = true;

  /// The last address typed, offered again on the connect screen.
  String lastAddress = '';

  User? get user => status?.user;

  Future<void> restore() async {
    try {
      lastAddress = await vault.read('address') ?? '';
      final server = await vault.read('server');
      if (server != null) {
        final stored = await vault.read('cookies');
        _use(
          Uri.parse(server),
          stored == null
              ? {}
              : Map<String, String>.from(jsonDecode(stored) as Map),
        );
      }
    } on Exception {
      // Storage that cannot be read is treated as a new installation.
      api = null;
    }
    await refresh();
  }

  void _use(Uri server, Map<String, String> cookies) {
    api?.close();
    late final Api created;
    created = Api(
      server,
      cookies,
      () => vault.write('cookies', jsonEncode(created.cookies)),
    );
    created.onSignedOut = () {
      if (status?.user != null) refresh();
    };
    api = created;
  }

  Future<void> connect(String address) async {
    final server = await Api.find(address);
    final changed = api?.base != server;
    lastAddress = address.trim();
    await vault.write('address', lastAddress);
    await vault.write('server', server.toString());
    // Sign-in details belong to one server only.
    if (changed) await vault.write('cookies', null);
    _use(server, changed ? {} : api!.cookies);
    await refresh();
  }

  Future<void> disconnect() async {
    api?.close();
    api = null;
    status = null;
    problem = null;
    await vault.write('server', null);
    await vault.write('cookies', null);
    notifyListeners();
  }

  Future<void> refresh() async {
    final current = api;
    if (current == null) {
      loading = false;
      setLanguage(PlatformDispatcher.instance.locale.languageCode);
      notifyListeners();
      return;
    }
    try {
      final answer = ServerStatus(await current.get('/api/status') as Json);
      if (api != current) return;
      status = answer;
      problem = null;
      final chosen = answer.user?.preferences.appLanguage ?? '';
      setLanguage(
        chosen.isEmpty
            ? PlatformDispatcher.instance.locale.languageCode
            : chosen,
      );
    } on ApiError catch (error) {
      problem = error.message;
    }
    loading = false;
    notifyListeners();
  }

  Future<void> signIn(String username, String password) async {
    await api!.post('/api/login', {'username': username, 'password': password});
    await refresh();
  }

  Future<void> switchProfile(int id) async {
    await api!.post('/api/profiles/switch', {'userId': id});
    await refresh();
  }

  /// Back to "Who's watching?", keeping the profiles on this device.
  Future<void> leave() async {
    await api!.post('/api/profiles/leave');
    await refresh();
  }

  Future<void> signOut() async {
    await api!.post('/api/logout');
    await refresh();
  }

  Future<void> savePreferences(Map<String, Object> preferences) async {
    await api!.patch('/api/me', {'preferences': preferences});
    await refresh();
  }
}
