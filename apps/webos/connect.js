(function () {
  'use strict';

  var KEY = 'cincinnemi:server';
  var WAIT_MS = 4000;
  var BACK = 461;

  var form = document.getElementById('connect');
  var field = document.getElementById('address');
  var button = document.getElementById('submit');
  var saved = document.getElementById('saved');
  var message = document.getElementById('error');
  var timer;

  function stored(value) {
    try {
      if (value === undefined) return localStorage.getItem(KEY);
      localStorage.setItem(KEY, value);
    } catch (error) {
      // Without storage the address is simply asked again.
    }
    return value || null;
  }

  function open(server) {
    // "store=1" leaves film requests out of the app that LG distributes.
    window.location.href = server + '/?tv=1&store=1';
  }

  /** Resolves with the server's address if a Cincinnemi server answers there. */
  function check(server) {
    return new Promise(function (resolve, reject) {
      var request = new XMLHttpRequest();
      request.open('GET', server + '/api/health');
      request.timeout = 7000;
      request.onload = function () {
        try {
          var answer = JSON.parse(request.responseText);
          if (answer.ok && answer.app === 'cincinnemi') return resolve(server);
        } catch (error) {
          // Not JSON, so not this kind of server.
        }
        reject(new Error('That address answers, but it is not an up-to-date Cincinnemi server.'));
      };
      request.onerror = request.ontimeout = function () {
        reject(new Error('The server cannot be reached. Check the address and your connection.'));
      };
      request.send();
    });
  }

  function find(candidates) {
    return check(candidates[0]).catch(function (error) {
      if (candidates.length === 1) throw error;
      return find(candidates.slice(1));
    });
  }

  function showForm() {
    clearTimeout(timer);
    saved.hidden = true;
    form.hidden = false;
    field.value = stored() || '';
    field.focus();
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    message.textContent = '';
    var candidates;
    try {
      candidates = window.cincinnemiAddress.parse(field.value);
    } catch (error) {
      message.textContent = error.message;
      return;
    }
    button.disabled = true;
    button.textContent = 'Connecting…';
    find(candidates).then(
      function (server) {
        stored(server);
        open(server);
      },
      function (error) {
        message.textContent = error.message;
        button.disabled = false;
        button.textContent = 'Connect';
      },
    );
  });

  // Arrow keys move between the controls.
  document.addEventListener('keydown', function (event) {
    if (event.keyCode === BACK) {
      if (window.webOS && window.webOS.platformBack) window.webOS.platformBack();
      else window.close();
      return;
    }
    if (event.keyCode !== 38 && event.keyCode !== 40) return;
    var controls = Array.prototype.filter.call(document.querySelectorAll('input, button'), function (element) {
      return element.offsetParent !== null && !element.disabled;
    });
    var index = controls.indexOf(document.activeElement) + (event.keyCode === 40 ? 1 : -1);
    if (controls[index]) {
      controls[index].focus();
      event.preventDefault();
    }
  });

  var server = stored();
  if (!server) {
    showForm();
    return;
  }
  // A moment to change the server before it opens by itself.
  saved.hidden = false;
  document.getElementById('where').textContent = server;
  document.getElementById('open').focus();
  document.getElementById('open').addEventListener('click', function () {
    clearTimeout(timer);
    open(server);
  });
  document.getElementById('change').addEventListener('click', showForm);
  timer = setTimeout(function () {
    check(server).then(open, function (error) {
      showForm();
      message.textContent = error.message;
    });
  }, WAIT_MS);
})();
