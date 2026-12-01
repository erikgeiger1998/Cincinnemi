/*
 * Turns what a person types into the addresses worth trying. Plain http is allowed only
 * inside a home network. The mobile app follows the same rules (lib/address.dart).
 * Written in older JavaScript, because televisions update slowly.
 */
(function (root) {
  'use strict';

  var DEFAULT_PORT = 8484;

  function isLocalHost(host) {
    var name = host.toLowerCase().replace(/^\[|\]$/g, '');
    if (name === 'localhost' || name === '::1') return true;
    if (/\.(local|lan|home\.arpa|internal)$/.test(name)) return true;
    if (name.indexOf(':') !== -1) return /^(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(name);
    var ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(name);
    if (ip) {
      var a = Number(ip[1]);
      var b = Number(ip[2]);
      return (
        a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
        (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
      );
    }
    return name.indexOf('.') === -1 && /[a-z]/.test(name);
  }

  function parse(input) {
    var text = String(input).trim();
    if (!text) throw new Error('Enter the address of your server.');
    var scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//.exec(text);
    if (scheme && !/^https?$/i.test(scheme[1])) throw new Error('The address must start with http or https.');
    var authority = text.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '').split(/[/?#]/)[0];
    if (authority.indexOf('@') !== -1) throw new Error('Leave the username and password out of the address.');
    var parts = /^(\[[0-9a-fA-F:]+\]|[^\s:[\]%\\]+)(?::(\d{1,5}))?$/.exec(authority);
    if (!parts) throw new Error('That does not look like a server address.');
    var host = parts[1].toLowerCase();
    var port = parts[2] ? Number(parts[2]) : null;
    if (port !== null && (port < 1 || port > 65535)) throw new Error('That does not look like a server address.');
    // Browsers read bare numbers as addresses, so refuse the ambiguous forms.
    if (/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+))*$/i.test(host) && !/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) {
      throw new Error('That does not look like a server address.');
    }
    var local = isLocalHost(host);
    var typed = scheme ? scheme[1].toLowerCase() : null;
    if (typed === 'http' && !local) throw new Error('Addresses outside your home network must use https.');

    function at(protocol, number) {
      var usual = protocol === 'http' ? 80 : 443;
      return protocol + '://' + host + (number && number !== usual ? ':' + number : '');
    }
    if (typed) {
      if (port !== null || typed === 'https') return [at(typed, port)];
      return [at('http', DEFAULT_PORT), at('http', null)];
    }
    if (!local) return [at('https', port)];
    if (port !== null) return [at('http', port), at('https', port)];
    return [at('http', DEFAULT_PORT), at('http', null), at('https', null)];
  }

  root.cincinnemiAddress = { parse: parse, isLocalHost: isLocalHost };
})(typeof window === 'undefined' ? globalThis : window);
