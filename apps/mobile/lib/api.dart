import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'address.dart';
import 'i18n.dart';

class ApiError implements Exception {
  const ApiError(this.status, this.message);
  final int status;
  final String message;

  @override
  String toString() => message;
}

/// Talks to one Cincinnemi server and keeps its sign-in cookies.
class Api {
  Api(this.base, [Map<String, String>? cookies, this.onCookies])
    : cookies = {...?cookies};

  final Uri base;
  final Map<String, String> cookies;
  final void Function()? onCookies;

  /// Called when the server says the viewer is no longer signed in.
  void Function()? onSignedOut;

  final HttpClient _client = HttpClient()
    ..connectionTimeout = const Duration(seconds: 8);

  Uri url(String path) => base.resolve(path);

  /// Headers for images and video, which the player loads by itself.
  Map<String, String> get headers => cookies.isEmpty
      ? {}
      : {
          'Cookie': cookies.entries
              .map((e) => '${e.key}=${e.value}')
              .join('; '),
        };

  Future<dynamic> get(String path) async => _json(await _send('GET', path));
  Future<dynamic> post(
    String path, [
    Object body = const <String, Object>{},
  ]) async => _json(await _send('POST', path, body));
  Future<dynamic> patch(String path, Object body) async =>
      _json(await _send('PATCH', path, body));
  Future<dynamic> delete(String path) async =>
      _json(await _send('DELETE', path));
  Future<String> text(String path) async => (await _send('GET', path));

  dynamic _json(String body) {
    try {
      return jsonDecode(body);
    } on FormatException {
      throw ApiError(
        0,
        tr('The server sent an answer that could not be read.'),
      );
    }
  }

  Future<String> _send(String method, String path, [Object? body]) async {
    try {
      final request = await _client.openUrl(method, url(path));
      // Following a redirect could hand the cookies to another site.
      request.followRedirects = false;
      headers.forEach(request.headers.set);
      if (body != null) {
        request.headers.contentType = ContentType.json;
        request.add(utf8.encode(jsonEncode(body)));
      }
      final response = await request.close().timeout(
        const Duration(seconds: 60),
      );
      final answer = await response.transform(utf8.decoder).join();
      _keep(response.cookies);
      if (response.statusCode >= 200 && response.statusCode < 300)
        return answer;
      var message = 'HTTP ${response.statusCode}';
      try {
        final decoded = jsonDecode(answer);
        if (decoded is Map && decoded['error'] is String)
          message = tr(decoded['error'] as String);
      } on FormatException {
        // The status code is all there is to report.
      }
      if (response.statusCode == 401 && path != '/api/login')
        onSignedOut?.call();
      throw ApiError(response.statusCode, message);
    } on ApiError {
      rethrow;
    } on Exception {
      throw ApiError(
        0,
        tr('The server cannot be reached. Check your connection.'),
      );
    }
  }

  void _keep(List<Cookie> received) {
    if (received.isEmpty) return;
    for (final cookie in received) {
      if (cookie.value.isEmpty || cookie.maxAge == 0) {
        cookies.remove(cookie.name);
      } else {
        cookies[cookie.name] = cookie.value;
      }
    }
    onCookies?.call();
  }

  void close() => _client.close(force: true);

  /// Finds a Cincinnemi server at the typed address and returns where it really is.
  static Future<Uri> find(String input, {HttpClient? client}) async {
    final candidates = parseServerAddress(input);
    final http =
        client ??
        (HttpClient()..connectionTimeout = const Duration(seconds: 6));
    String problem = 'The server cannot be reached. Check your connection.';
    try {
      for (final candidate in candidates) {
        try {
          final request = await http.getUrl(candidate.resolve('/api/health'));
          final response = await request.close().timeout(
            const Duration(seconds: 8),
          );
          final body = await response
              .transform(utf8.decoder)
              .join()
              .timeout(const Duration(seconds: 8));
          var found = candidate;
          if (response.redirects.isNotEmpty) {
            final target = candidate.resolveUri(
              response.redirects.last.location,
            );
            // Never accept a move from a protected address to an unprotected one.
            if (target.scheme == 'http' &&
                (candidate.scheme == 'https' || !isLocalHost(target.host))) {
              problem = 'Addresses outside your home network must use https.';
              continue;
            }
            found = Uri(
              scheme: target.scheme,
              host: target.host,
              port: target.hasPort ? target.port : null,
            );
          }
          final answer = response.statusCode == 200 ? jsonDecode(body) : null;
          if (answer is Map && answer['ok'] == true) {
            if (answer['app'] == 'cincinnemi') return found;
            // Servers older than 0.4 do not name themselves.
            final status = await (await http.getUrl(
              found.resolve('/api/status'),
            )).close();
            final details = jsonDecode(
              await status.transform(utf8.decoder).join(),
            );
            if (details is Map && details.containsKey('setupRequired'))
              return found;
          }
          problem = 'That address answers, but it is not a Cincinnemi server.';
        } on HandshakeException {
          problem = 'The security certificate of that address is not valid.';
        } on FormatException {
          problem = 'That address answers, but it is not a Cincinnemi server.';
        } on Exception {
          // Try the next candidate.
        }
      }
      throw ApiError(0, tr(problem));
    } finally {
      if (client == null) http.close(force: true);
    }
  }
}
