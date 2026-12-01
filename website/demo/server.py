"""Serves the poster generator and saves the pictures it draws, for the demo library.

Run from anywhere:  python3 website/demo/server.py
Then open http://127.0.0.1:8777/demo/index.html in a browser and wait for it to say "done".
"""
import base64, json, os
from http.server import SimpleHTTPRequestHandler, HTTPServer

SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(SITE, 'demo', 'art')


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=SITE, **kwargs)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        path = os.path.normpath(os.path.join(ART, body['name']))
        if not path.startswith(ART + os.sep):
            self.send_response(400); self.end_headers(); return
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as file:
            file.write(base64.b64decode(body['data'].split(',')[1]))
        self.send_response(200); self.end_headers(); self.wfile.write(b'ok')

    def log_message(self, *args):
        pass


HTTPServer(('127.0.0.1', 8777), Handler).serve_forever()
