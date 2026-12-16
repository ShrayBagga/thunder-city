"""
Receives PNG frames from splat_render.html (data URLs POSTed as text) and saves them under <out dir>/<name>.
Localhost only; names are reduced to a bare *.png file name.

  python3 scripts/rocklin/splat_render_recv.py <out dir> [port=3998]
"""
import base64, os, re, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

OUT = sys.argv[1]; PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 3998
os.makedirs(OUT, exist_ok=True)

class H(BaseHTTPRequestHandler):
    def do_POST(self):
        n = int(self.headers.get('Content-Length', 0)); body = self.rfile.read(n).decode()
        name = os.path.basename(self.path.strip('/'))
        ok = re.fullmatch(r'[\w.+-]+\.png', name) and body.startswith('data:image/png;base64,')
        if ok: open(os.path.join(OUT, name), 'wb').write(base64.b64decode(body.split(',', 1)[1]))
        self.send_response(200 if ok else 400); self.send_header('Access-Control-Allow-Origin', 'http://localhost:3000'); self.end_headers()
        self.wfile.write(b'ok' if ok else b'bad')
    def do_OPTIONS(self):
        self.send_response(204); self.send_header('Access-Control-Allow-Origin', 'http://localhost:3000')
        self.send_header('Access-Control-Allow-Methods', 'POST'); self.end_headers()
    def log_message(self, *a): pass

HTTPServer(('127.0.0.1', PORT), H).serve_forever()
