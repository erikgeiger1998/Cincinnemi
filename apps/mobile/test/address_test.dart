import 'package:cincinnemi/address.dart';
import 'package:flutter_test/flutter_test.dart';

List<String> tried(String input) => [
  for (final uri in parseServerAddress(input)) uri.toString(),
];

void main() {
  test('addresses on the home network may use http', () {
    expect(tried('192.168.1.50'), [
      'http://192.168.1.50:8484',
      'http://192.168.1.50',
      'https://192.168.1.50',
    ]);
    expect(tried(' 10.0.0.5:9000 '), [
      'http://10.0.0.5:9000',
      'https://10.0.0.5:9000',
    ]);
    expect(tried('http://192.168.1.50'), [
      'http://192.168.1.50:8484',
      'http://192.168.1.50',
    ]);
    expect(tried('http://192.168.1.50:80'), ['http://192.168.1.50']);
    expect(tried('nas.local').first, 'http://nas.local:8484');
    expect(tried('cincinnemi').first, 'http://cincinnemi:8484');
    expect(tried('[fd00::5]:8484').first, 'http://[fd00::5]:8484');
    expect(tried('100.101.1.2').first, 'http://100.101.1.2:8484');
  });

  test('web addresses use https', () {
    expect(tried('cinema.example.com'), ['https://cinema.example.com']);
    expect(tried('https://cinema.example.com/settings?a=1'), [
      'https://cinema.example.com',
    ]);
    expect(tried('cinema.example.com:8443'), [
      'https://cinema.example.com:8443',
    ]);
    expect(tried('8.8.8.8'), ['https://8.8.8.8']);
    expect(tried('172.32.0.1'), ['https://172.32.0.1']);
  });

  test('unsafe and broken addresses are refused', () {
    for (final input in [
      '',
      'http://cinema.example.com',
      'http://8.8.8.8',
      'ftp://nas.local',
      'user:secret@nas.local',
      'not an address',
      '192.168.1.50:99999',
    ]) {
      expect(
        () => parseServerAddress(input),
        throwsA(isA<AddressError>()),
        reason: input,
      );
    }
  });

  test('look-alike names are not treated as local', () {
    for (final host in [
      '192.168.1.50.example.com',
      'localhost.example.com',
      'fdic.gov',
      '3232235826',
    ]) {
      expect(isLocalHost(host), isFalse, reason: host);
    }
  });
}
