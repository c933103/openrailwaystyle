"""No dependencies or remote resources. Serve only the test files on loopback."""
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from time import sleep
import sys
root=Path(__file__).resolve().parent
files={p.name:p for p in (root/'generated').iterdir() if p.is_file() and not p.is_symlink()}
files.update({s:root/s for s in ['demo.html','scene.mjs','runtime.mjs','clusters.mjs','coverage.mjs']})
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url=urlsplit(self.path)
        f=files.get(url.path[1:] or 'demo.html')
        if not f: return self.send_error(404)
        query=parse_qs(url.query)
        if f.suffix=='.otf':
            if 'delay' in query: sleep(min(10,max(0,int(query['delay'][0])))/1.)
            if 'fail' in query: return self.send_error(503)
        data=f.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type',{'.html':'text/html; charset=utf-8','.json':'application/json','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.otf':'font/otf','.woff2':'font/woff2'}.get(f.suffix,'application/octet-stream'))
        self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        try:self.wfile.write(data)
        except (BrokenPipeError,ConnectionResetError):pass
    def log_message(self,*args): pass
if __name__=='__main__':
    httpd=ThreadingHTTPServer(('127.0.0.1',int(sys.argv[1]) if len(sys.argv)>1 else 8637),Handler)
    print('Open http://127.0.0.1:%d/   •   Ctrl+C to stop'%httpd.server_port,flush=True)
    try:httpd.serve_forever()
    except KeyboardInterrupt:pass
