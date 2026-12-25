"""Serve the Pages checkout and smoke-test the public landing and its local assets."""
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urljoin, urlsplit
from urllib.request import urlopen


class Images(HTMLParser):
    def __init__(self):
        super().__init__()
        self.sources = []

    def handle_starttag(self, tag, attrs):
        if tag == 'img':
            self.sources.append(dict(attrs)['src'])


with ThreadingHTTPServer(('127.0.0.1', 0), SimpleHTTPRequestHandler) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{server.server_port}/'
    try:
        for page in ('index.html', 'privacy.html', 'terms.html', 'about.html', 'contact.html'):
            with urlopen(urljoin(base, page), timeout=5) as response:
                html = response.read().decode()
            assert '<h1' in html, page
            assert 'activity upload' not in html.lower(), page
            if page == 'index.html':
                images = Images()
                images.feed(html)
                assert 'assets/screenshots/dashboard-hero.png' in images.sources
                for src in images.sources:
                    assert not urlsplit(src).netloc and src.startswith('assets/screenshots/'), src
                    with urlopen(urljoin(base, src), timeout=5) as image:
                        assert image.headers.get_content_type() == 'image/png', src
                        assert image.read().startswith(b'\x89PNG\r\n\x1a\n'), src
    finally:
        server.shutdown()
