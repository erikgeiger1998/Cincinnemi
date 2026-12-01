/// Turns what a person types into the addresses worth trying.
///
/// Addresses inside a home network may use plain http. Everything else must use https,
/// so that passwords never cross the internet unprotected.
library;

class AddressError implements Exception {
  const AddressError(this.message);
  final String message;

  @override
  String toString() => message;
}

const defaultPort = 8484;

bool isLocalHost(String host) {
  final name = host.toLowerCase();
  if (name == 'localhost' || name == '::1') return true;
  for (final suffix in const ['.local', '.lan', '.home.arpa', '.internal']) {
    if (name.endsWith(suffix)) return true;
  }
  if (name.contains(':')) {
    // IPv6 addresses reserved for private and link-local use.
    return RegExp(r'^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):').hasMatch(name);
  }
  final parts = name.split('.');
  final numbers = parts.map(int.tryParse).toList();
  if (parts.length == 4 &&
      numbers.every((n) => n != null && n >= 0 && n <= 255)) {
    final a = numbers[0]!, b = numbers[1]!;
    return a == 10 ||
        a == 127 ||
        (a == 172 && b >= 16 && b <= 31) ||
        (a == 192 && b == 168) ||
        (a == 169 && b == 254) ||
        // Used by Tailscale and similar private networks.
        (a == 100 && b >= 64 && b <= 127);
  }
  // A single word such as "nas" can only be a computer on this network.
  return parts.length == 1 && RegExp(r'[a-z]').hasMatch(name);
}

/// The candidates to try, best first.
List<Uri> parseServerAddress(String input) {
  var text = input.trim();
  if (text.isEmpty)
    throw const AddressError('Enter the address of your server.');
  final typedScheme = RegExp(r'^[a-zA-Z][a-zA-Z0-9+.-]*://').hasMatch(text);
  final probe = Uri.tryParse(typedScheme ? text : 'https://$text');
  if (probe == null ||
      probe.host.isEmpty ||
      probe.host.contains(' ') ||
      probe.host.contains('%')) {
    throw const AddressError('That does not look like a server address.');
  }
  if (probe.userInfo.isNotEmpty) {
    throw const AddressError(
      'Leave the username and password out of the address.',
    );
  }
  if (typedScheme && probe.scheme != 'http' && probe.scheme != 'https') {
    throw const AddressError('The address must start with http or https.');
  }
  final local = isLocalHost(probe.host);
  if (typedScheme && probe.scheme == 'http' && !local) {
    throw const AddressError(
      'Addresses outside your home network must use https.',
    );
  }

  Uri at(String scheme, int? port) =>
      Uri(scheme: scheme, host: probe.host, port: port);
  // Uri drops a port that is the default for its scheme, so look at the text too.
  final authority = text
      .replaceFirst(RegExp(r'^[a-zA-Z][a-zA-Z0-9+.-]*://'), '')
      .split(RegExp(r'[/?#]'))
      .first;
  final explicit = RegExp(r':(\d{1,5})$').firstMatch(authority);
  final port = explicit == null ? null : int.parse(explicit.group(1)!);
  if (port != null && (port < 1 || port > 65535)) {
    throw const AddressError('That does not look like a server address.');
  }

  if (typedScheme) {
    if (port != null || probe.scheme == 'https')
      return [at(probe.scheme, port)];
    return [at('http', defaultPort), at('http', null)];
  }
  if (!local) return [at('https', port)];
  if (port != null) return [at('http', port), at('https', port)];
  return [at('http', defaultPort), at('http', null), at('https', null)];
}
