#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# Приёмник кадров со стенда модели (tools/model-preview.html).
#
#   python3 tools/shot-server.py [папка]        # по умолчанию ~/Downloads/f98-shots
#
# Зачем. Скриншот панели превью — 800×450, по нему не судить ни о шнуровке, ни
# о фактуре ткани. Стенд рисует планы в холсты полного размера (при ?scale=2 —
# бутса 182 px, как в игре на 1080p), и эти холсты можно отправить сюда прямо
# из консоли панели:
#
#   const d = window.__dbg; d.rig.kitTex.needsUpdate = true; d.render(); d.render();
#   for (const c of document.querySelectorAll('#views .cell')) {
#     const name = c.querySelector('.cap').textContent;
#     await fetch('http://127.0.0.1:8199/save?name=after-' + name,
#                 { method: 'POST', body: c.querySelector('canvas').toDataURL('image/png') });
#   }
#
# ОБЯЗАТЕЛЬНО звать __dbg.render() перед снятием: пока панель выполняет JS,
# requestAnimationFrame страницы не тикает, и холсты хранят кадр ДО загрузки
# атласа — кит выходит чёрным при правильной картинке на экране (грабля
# 03.09.2026, База-знаний/ГРАБЛИ-И-ПРИЁМЫ.md).
import base64
import http.server
import os
import sys
from urllib.parse import parse_qs, urlparse

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser('~/Downloads/f98-shots')
PORT = 8199


class Handler(http.server.BaseHTTPRequestHandler):
    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_POST(self):
        q = parse_qs(urlparse(self.path).query)
        name = os.path.basename(q.get('name', ['shot'])[0])
        n = int(self.headers.get('Content-Length', 0))
        data = self.rfile.read(n).decode()
        b64 = data.split(',', 1)[1] if ',' in data else data
        try:
            with open(os.path.join(OUT, name + '.png'), 'wb') as f:
                f.write(base64.b64decode(b64))
            self.send_response(200)
        except (OSError, ValueError) as e:
            print('не записал', name, e)
            self.send_response(500)
        self._cors()
        self.end_headers()
        self.wfile.write(b'ok')

    def log_message(self, *a):
        pass


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    print(f'Приёмник кадров: http://127.0.0.1:{PORT}/save?name=<имя> → {OUT}')
    try:
        http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        pass
