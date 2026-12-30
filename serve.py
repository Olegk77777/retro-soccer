#!/usr/bin/env python3
# Локальный дев-сервер. То же, что `python3 -m http.server`, но с запретом кэширования:
# браузер каждый раз берёт свежие файлы, и правки видны сразу без «жёсткого обновления».
import http.server
import os

# Порт можно задать переменной окружения PORT (нужно превью-панели Claude,
# когда 8123 занят другим сервером); по умолчанию — прежний 8123
PORT = int(os.environ.get('PORT', 8123))


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # no-store МАЛО. Встроенный браузер превью его игнорирует и продолжает
        # отдавать ES-модули и .glb из своего кэша: правку видно только после
        # закрытия вкладки. Добавляем no-cache и max-age=0 — с ними ревалидация
        # обязательна, а слабый ETag от SimpleHTTPRequestHandler всё равно не
        # выдаётся, значит каждый запрос идёт на сервер.
        self.send_header('Cache-Control',
                         'no-store, no-cache, max-age=0, must-revalidate')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()


class Server(http.server.ThreadingHTTPServer):
    # Игра просит на старте больше двухсот файлов разом. Очередь по умолчанию
    # (5 соединений) переполнялась, и часть файлов приходила с обрывом связи:
    # то пропадал звук трибун, то не собирался весь матч.
    request_queue_size = 128


if __name__ == '__main__':
    print(f'Дев-сервер запущен: http://localhost:{PORT} (кэш выключен)')
    try:
        Server(('', PORT), NoCacheHandler).serve_forever()
    except KeyboardInterrupt:
        print('\nСервер остановлен')
