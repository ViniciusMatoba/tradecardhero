"""Servidor de teste do renderizador, só em 127.0.0.1: expõe web/ e out/ (nunca rom/) e grava em
out/visual/ as imagens enviadas por web/tests/render_test.html.

  python tools/render_serve.py [porta=8102]
  abrir http://127.0.0.1:8102/web/tests/render_test.html
"""
import http.server
import os
import re
import sys
from functools import partial
from urllib.parse import parse_qs, urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'text/javascript', '.mjs': 'text/javascript'}

    def send_head(self):
        path = os.path.relpath(self.translate_path(self.path), ROOT).replace('\\', '/')
        if path.split('/')[0] not in ('web', 'out'):
            self.send_error(404)
            return None
        return super().send_head()

    def do_POST(self):
        url = urlsplit(self.path)
        name = parse_qs(url.query).get('name', [''])[0]
        host = self.headers.get('Host', '')
        origin = self.headers.get('Origin')
        if (url.path != '/save' or not re.fullmatch(r'[\w-]+\.(png|json)', name)
                or (origin and origin != f'http://{host}')):
            self.send_error(400)
            return
        data = self.rfile.read(int(self.headers['Content-Length']))
        folder = os.path.join(ROOT, 'out', 'visual')
        os.makedirs(folder, exist_ok=True)
        with open(os.path.join(folder, name), 'wb') as f:
            f.write(data)
        self.send_response(204)
        self.end_headers()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8102
    server = http.server.ThreadingHTTPServer(('127.0.0.1', port), partial(Handler, directory=ROOT))
    print(f'http://127.0.0.1:{port}/web/tests/render_test.html', flush=True)
    server.serve_forever()
