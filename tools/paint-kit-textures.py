# -*- coding: utf-8 -*-
"""Атласы форм 512×512 — швы, канты, эмблемы, ФАКТУРА ТКАНИ и запечённая светотень.

    python3 tools/paint-kit-textures.py

Пишет игровые PNG в textures/kits/. Пересобирать после любой правки — файлы
считаются данными пака, но исходник разметки живёт здесь.

ЗАЧЕМ ЭТО ЗАМЕНИЛО tools/generate-kit-textures.mjs (24.08.2026)
-----------------------------------------------------------------
Прежний генератор рисовал атлас 64×64 однопиксельными прямоугольниками, а
src/kitnum.js увеличивал его в четыре раза БЕЗ СГЛАЖИВАНИЯ. Эмблема в 4×5
пикселей после такого увеличения читалась не знаком, а мусором на груди, а
швов и затенения на 64 не нарисовать вовсе — форма читалась наклейкой.

ЧТО ДОБАВИЛА РЕДАКЦИЯ 03.09.2026 (заказчик показал референс уровня FIFA)
---------------------------------------------------------------------------
Референс — рендер игровой модели современного футсима: ткань там читается
тканью не из-за полигонов, а из-за трёх вещей, которых у нас не было.

1. ФАКТУРА. Трикотаж — это мелкое зерно и переплетение, гетра — рубчик вдоль
   ноги, резинка отворота — рубчик крупнее. Слой `fine` кладётся БЕЗ
   размытия и в мипах сам сходит в ровный тон: на эфирном плане его нет, на
   заставке (бутса 146–217 px) он и делает «ткань вместо пластика».
2. СКЛАДКИ, А НЕ ПЯТНА. Складка — это ПАРА «свет + тень» рядом, а не тёмная
   черта: у прежней редакции были только тёмные линии, и они читались грязью.
   Складки живут в размытом слое `sh`; их размах поднят так, чтобы тоновый
   размах затенения внутри основного цвета (p05…p95, замер kit-metrics) вырос
   с ~20 % медианы до ~30–35 %, как на референсе.
3. ЧЕСТНАЯ РАЗВЁРТКА. Прежняя редакция ошибалась в ориентации ДВУХ зон, и
   ошибка была видна только на модели: у РУКАВА fy 0.25 — это ВЕРХ, 0.75 —
   подмышка (угол 0 в ring_yz — вперёд, дальше вверх), а не «0 и 1 — шов под
   мышкой»; полосы adidas печатались ПОД рукавом. У ГЕТРЫ fx 0 — ГОЛЕНЬ
   (перёд), fx 1 — икра, а складывается она по БОКАМ (fx 0.5), и «бока в
   тени» затемняли щиток. Замерено по tools/build-player-mesh.py и стендом.
   Окантовка горловины раньше рисовалась ДИСКОМ на полотне — на модели это
   висело «ожерельем» на 5 см ниже шеи: верхняя кромка зоны И ЕСТЬ горловина
   (верхнее кольцо торса — основание шеи), значит кант — полоса по верху.

Разрешение 256 → 512 нужно ОДНОМУ плану — заставке: бутса там 146–217 px, а
её зона на 256 — 64 текселя. Память: 22 холста по 1 МБ с мипами ≈ 30 МБ
против 7.7 — на iPad это терпимо, вызовов отрисовки не прибавилось.
Ретро-характер даёт ТВ-проход кинескопа, а не бедность исходника.

ЛИЦЕНЗИОННЫЙ СЛОЙ НЕ ТРОНУТ. На выходе те же восемь файлов по тем же путям:
реальная атрибутика — в brazil-*/france-*, публичная выдумка — в legends-*.

СХЕМА АТЛАСА — та же, что в textures/kits/README.md, координаты по-прежнему
в СЕТКЕ 64 (умножаются на S = 8 при растеризации).

КАК ЛОЖИТСЯ РАЗВЁРТКА (замерено по build-player-mesh.py, важно для рисования):
  ПЕРЕД/СПИНА: fy 0 — подол, 1 — ГОРЛОВИНА (верхнее кольцо торса = основание
           шеи); fx 0..1 — от бока до бока. Верхние 8 % зоны — скат плеча.
  РУКАВ:   fx 0 — пройма, 1 — манжета; fy 0 — перёд, 0.25 — ВЕРХ, 0.5 — зад,
           0.75 — ПОДМЫШКА, 1 — снова перёд.
  БОКА:    однотонная зона, туда уходят боковые грани торса.
  ШОРТЫ:   fy 0 — подол, 1 — пояс; fx 0 и 1 — БОКА, fx 0.5 — И перед, И спина.
           То есть нарисовать спереди одно, а сзади другое НЕЛЬЗЯ: развёртка
           складывает их пополам. Рисуем симметрично.
  ГЕТРА:   fy 0 — щиколотка, 1 — верх отворота; fx 0 — ГОЛЕНЬ, 1 — ИКРА,
           0.5 — бока (там складывается). Обе ноги одинаково.
  БУТСА:   fx 0 — носок, 1 — пятка; fy — АБСОЛЮТНАЯ высота над газоном в
           долях BOOT_V_SPAN (10.5 см). Верх колодки в каждом столбце разный
           (профиль BOOT читается прямо из сборщика), выше него зона не
           используется.
"""
import json
import math
import os
import re
import sys

try:
    from PIL import Image, ImageDraw, ImageFilter
except ImportError:  # pragma: no cover
    sys.exit('Нужен Pillow: python3 -m pip install --user Pillow')
try:
    import numpy as np
except ImportError:  # pragma: no cover
    sys.exit('Нужен numpy: python3 -m pip install --user numpy')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'textures/kits')
MESH_SRC = os.path.join(ROOT, 'tools/build-player-mesh.py')

GRID = 64          # историческая сетка разметки, в ней заданы все координаты
S = 8              # во сколько раз атлас плотнее сетки
ATLAS = GRID * S   # 512

# Растеризуем с запасом и уменьшаем в конце: у Pillow нет сглаживания линий,
# а нам нужны косые швы и галочки без лесенки.
SS = 3             # суперсэмплинг
W = ATLAS * SS

# Зерно фактуры повторяемое: пересборка обязана давать тот же файл бит в бит,
# иначе каждый прогон будет менять восемь PNG в git без причины.
RNG_SEED = 1998


# ---------------------------------------------------------------------------
#  Зоны (в сетке 64, (0,0) — НИЗ СЛЕВА, как в README)
# ---------------------------------------------------------------------------
Z_FRONT = (0, 32, 32, 64)
Z_BACK = (32, 32, 64, 64)
Z_SLEEVE = (0, 16, 16, 32)
Z_SIDE = (16, 16, 32, 32)
Z_SHORTS = (32, 16, 64, 32)
Z_SOCK = (0, 0, 16, 16)
Z_BOOT = (16, 0, 32, 16)
Z_COLLAR = (32, 8, 64, 16)
Z_SPARE = (32, 0, 64, 8)


# ---------------------------------------------------------------------------
#  Профиль бутсы — читается ИЗ СБОРЩИКА, а не копируется. Кант подошвы,
#  шнуровка и задник рисуются по высоте колодки в каждом столбце, и стоит
#  профилю измениться, рисунок обязан поехать вместе с ним, а не отдельно.
# ---------------------------------------------------------------------------
def load_boot_profile():
    src = open(MESH_SRC, encoding='utf-8').read()
    m = re.search(r'^BOOT = \[(.*?)^\]', src, re.S | re.M)
    span = re.search(r'^BOOT_V_SPAN = ([0-9.]+)', src, re.M)
    if not m or not span:
        sys.exit('Не нашёл BOOT/BOOT_V_SPAN в tools/build-player-mesh.py')
    rows = []
    for line in m.group(1).splitlines():
        line = line.split('#')[0].strip().strip(',')
        if not line:
            continue
        rows.append(tuple(float(v) for v in line.strip('()').split(',')))
    return rows, float(span.group(1))


BOOT, BOOT_V_SPAN = load_boot_profile()
BOOT_T0, BOOT_T1 = BOOT[0][0], BOOT[-1][0]


def boot_fx(t):
    """t вдоль стопы (м) → fx зоны: 0 носок, 1 пятка (как в сборщике)."""
    return 1.0 - (t - BOOT_T0) / (BOOT_T1 - BOOT_T0)


def boot_top(fx):
    """Верх колодки (fy) в столбце fx — линейная интерполяция профиля."""
    t = BOOT_T0 + (1.0 - fx) * (BOOT_T1 - BOOT_T0)
    for i in range(len(BOOT) - 1):
        a, b = BOOT[i], BOOT[i + 1]
        if a[0] <= t <= b[0]:
            k = (t - a[0]) / max(1e-9, b[0] - a[0])
            return (a[3] + (b[3] - a[3]) * k) / BOOT_V_SPAN
    return (BOOT[0][3] if t < BOOT[0][0] else BOOT[-1][3]) / BOOT_V_SPAN


def boot_bottom(fx):
    t = BOOT_T0 + (1.0 - fx) * (BOOT_T1 - BOOT_T0)
    for i in range(len(BOOT) - 1):
        a, b = BOOT[i], BOOT[i + 1]
        if a[0] <= t <= b[0]:
            k = (t - a[0]) / max(1e-9, b[0] - a[0])
            return (a[2] + (b[2] - a[2]) * k) / BOOT_V_SPAN
    return (BOOT[0][2] if t < BOOT[0][0] else BOOT[-1][2]) / BOOT_V_SPAN


# ---------------------------------------------------------------------------
#  Цвета и утварь
# ---------------------------------------------------------------------------
def hex2rgb(h):
    h = h.lstrip('#')
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def mix(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def shade(c, k):
    """Затемнить (k<1) или высветлить (k>1) цвет, не уводя его в серость."""
    if k <= 1.0:
        return mix(c, (0, 0, 0), 1.0 - k)
    return mix(c, (255, 250, 240), min(1.0, k - 1.0))


class Kit:
    """Холст атласа. Рисование идёт в координатах СЕТКИ 64 с долями.

    Три слоя:
      im   — цвет: заливки, канты, швы, эмблемы (резкое);
      sh   — светотень: 128 нейтраль; РАЗМЫВАЕТСЯ перед наложением
             (складки, подмышки, тени под кантами);
      fine — фактура: 128 нейтраль; НЕ размывается (зерно трикотажа, рубчик
             гетры, строчка). Ложится умножением поверх.
    """

    def __init__(self, empty='#48494c'):
        self.im = Image.new('RGB', (W, W), hex2rgb(empty))
        self.d = ImageDraw.Draw(self.im)
        self.sh = Image.new('L', (W, W), 128)
        self.shd = ImageDraw.Draw(self.sh)
        self.fine = np.full((W, W), 1.0, dtype=np.float32)
        self.rng = np.random.default_rng(RNG_SEED)

    # --- перевод координат ------------------------------------------------
    def px(self, x, y):
        """Сетка 64 (y снизу) → пиксели холста (y сверху)."""
        return (x * S * SS, (GRID - y) * S * SS)

    def box(self, x0, y0, x1, y1):
        a = self.px(x0, y1)
        b = self.px(x1, y0)
        return [a[0], a[1], b[0] - 1, b[1] - 1]

    def slice(self, x0, y0, x1, y1):
        """Срез numpy-массива под прямоугольник сетки (строки, столбцы)."""
        a = self.px(x0, y1)
        b = self.px(x1, y0)
        return (slice(int(round(a[1])), int(round(b[1]))),
                slice(int(round(a[0])), int(round(b[0]))))

    # --- заливки ----------------------------------------------------------
    def rect(self, x0, y0, x1, y1, color):
        self.d.rectangle(self.box(x0, y0, x1, y1), fill=color)

    def poly(self, pts, color):
        self.d.polygon([self.px(*p) for p in pts], fill=color)

    def line(self, pts, color, width=0.5):
        self.d.line([self.px(*p) for p in pts], fill=color,
                    width=max(1, int(round(width * S * SS))), joint='curve')

    def disc(self, cx, cy, r, color):
        a = self.px(cx - r, cy + r)
        b = self.px(cx + r, cy - r)
        self.d.ellipse([a[0], a[1], b[0], b[1]], fill=color)

    def ring(self, cx, cy, r, color, width=0.5):
        a = self.px(cx - r, cy + r)
        b = self.px(cx + r, cy - r)
        self.d.ellipse([a[0], a[1], b[0], b[1]], outline=color,
                       width=max(1, int(round(width * S * SS))))

    def vgrad(self, z, stops):
        """Вертикальный градиент внутри зоны. stops: [(доля_высоты, цвет), …],
        доля 0 — низ зоны."""
        x0, y0, x1, y1 = z
        rows = int((y1 - y0) * S * SS)
        for i in range(rows):
            f = 1.0 - (i + 0.5) / rows
            c = grad_at(stops, f)
            yy = self.px(x0, y1)[1] + i
            self.d.rectangle([self.px(x0, y1)[0], yy, self.px(x1, y0)[0] - 1, yy],
                             fill=c)

    # --- светотень (размываемый слой) ------------------------------------
    def shadow(self, pts, k):
        """Мягкая тень многоугольником. k: 1.0 — без изменений, 0.7 — тень."""
        self.shd.polygon([self.px(*p) for p in pts], fill=int(round(128 * k)))

    def shadow_rect(self, x0, y0, x1, y1, k):
        self.shd.rectangle(self.box(x0, y0, x1, y1), fill=int(round(128 * k)))

    def shadow_line(self, pts, k, width=0.5):
        self.shd.line([self.px(*p) for p in pts], fill=int(round(128 * k)),
                      width=max(1, int(round(width * S * SS))), joint='curve')

    def shadow_disc(self, cx, cy, r, k):
        a = self.px(cx - r, cy + r)
        b = self.px(cx + r, cy - r)
        self.shd.ellipse([a[0], a[1], b[0], b[1]], fill=int(round(128 * k)))

    def fold(self, pts, depth=0.10, width=0.9, light_side=1):
        """СКЛАДКА: пара «свет + тень» рядом. Тёмная черта сама по себе
        читается грязью, а свет с одной стороны и тень с другой — рельефом.
        light_side: с какой стороны (по нормали к первому отрезку) свет."""
        (ax, ay), (bx, by) = pts[0], pts[1]
        nx, ny = -(by - ay), (bx - ax)
        n = math.hypot(nx, ny) or 1.0
        off = width * 0.55 * light_side
        nx, ny = nx / n * off, ny / n * off
        self.shadow_line([(x + nx, y + ny) for x, y in pts], 1.0 + depth * 0.7, width)
        self.shadow_line([(x - nx, y - ny) for x, y in pts], 1.0 - depth, width)

    # --- фактура (неразмываемый слой) ------------------------------------
    def noise(self, z, amp=0.035, cells=24, octaves=2, mask_fn=None):
        """Зерно ткани: значение-шум в 1…2 октавы, амплитуда в долях.
        cells — размер крупной ячейки в ТЕКСЕЛЯХ атласа."""
        rs, cs = self.slice(*z)
        h, w = rs.stop - rs.start, cs.stop - cs.start
        total = np.zeros((h, w), dtype=np.float32)
        a = amp
        c = cells * SS
        for _ in range(octaves):
            gh, gw = max(2, int(math.ceil(h / c)) + 1), max(2, int(math.ceil(w / c)) + 1)
            g = self.rng.standard_normal((gh, gw)).astype(np.float32)
            im = Image.fromarray(g).resize((gw * int(c), gh * int(c)), Image.BILINEAR)
            arr = np.asarray(im)[:h, :w]
            if arr.shape != (h, w):
                pad = np.zeros((h, w), dtype=np.float32)
                pad[:arr.shape[0], :arr.shape[1]] = arr
                arr = pad
            total += arr * a
            a *= 0.55
            c = max(2, c / 3)
        self.fine[rs, cs] *= np.clip(1.0 + total, 0.6, 1.4)

    def weave(self, z, period=3, amp=0.03):
        """Переплетение трикотажа: клетка с периодом в текселях. Ниже порога
        различимости на любом плане, кроме заставки; в мипах исчезает."""
        rs, cs = self.slice(*z)
        h, w = rs.stop - rs.start, cs.stop - cs.start
        yy = np.arange(h, dtype=np.float32)[:, None] / SS
        xx = np.arange(w, dtype=np.float32)[None, :] / SS
        pat = (np.sin(2 * np.pi * yy / period) * np.sin(2 * np.pi * xx / period))
        self.fine[rs, cs] *= (1.0 + amp * pat).astype(np.float32)

    def ribs(self, z, period=3.0, amp=0.07, along='x', fx_range=None, fy_range=None):
        """Рубчик: синусоида по одной оси. along='x' — рёбра стоят на постоянном
        fx (то есть идут ВДОЛЬ ноги у гетры, где fx — обход)."""
        x0, y0, x1, y1 = z
        if fx_range:
            x0, x1 = z[0] + (z[2] - z[0]) * fx_range[0], z[0] + (z[2] - z[0]) * fx_range[1]
        if fy_range:
            y0, y1 = z[1] + (z[3] - z[1]) * fy_range[0], z[1] + (z[3] - z[1]) * fy_range[1]
        rs, cs = self.slice(x0, y0, x1, y1)
        h, w = rs.stop - rs.start, cs.stop - cs.start
        if along == 'x':
            xx = np.arange(w, dtype=np.float32)[None, :] / SS
            pat = np.sin(2 * np.pi * xx / period)
            pat = np.repeat(pat, h, axis=0)
        else:
            yy = np.arange(h, dtype=np.float32)[:, None] / SS
            pat = np.sin(2 * np.pi * yy / period)
            pat = np.repeat(pat, w, axis=1)
        self.fine[rs, cs] *= (1.0 + amp * pat).astype(np.float32)

    def stitch(self, pts, width=0.16, gain=1.18, gap=0.55):
        """Строчка: пунктирная светлая нить в слое фактуры. gap — длина стежка
        в единицах сетки."""
        layer = Image.new('L', (W, W), 0)
        dr = ImageDraw.Draw(layer)
        # ломаная → стежки
        for i in range(len(pts) - 1):
            (ax, ay), (bx, by) = pts[i], pts[i + 1]
            L = math.hypot(bx - ax, by - ay)
            n = max(1, int(L / gap))
            for j in range(n):
                t0 = j / n
                t1 = (j + 0.62) / n
                p0 = (ax + (bx - ax) * t0, ay + (by - ay) * t0)
                p1 = (ax + (bx - ax) * t1, ay + (by - ay) * t1)
                dr.line([self.px(*p0), self.px(*p1)], fill=255,
                        width=max(1, int(round(width * S * SS))))
        m = np.asarray(layer).astype(np.float32) / 255.0
        self.fine *= (1.0 + (gain - 1.0) * m).astype(np.float32)

    # --- сборка -----------------------------------------------------------
    def finish(self, blur=1.1):
        """Размыть слой теней, наложить оба слоя умножением, уменьшить до атласа.

        Тень размывается ОТДЕЛЬНО от рисунка: мягкая тень под воротом должна
        быть мягкой, а сам кант ворота — резким. Фактура не размывается вовсе.
        """
        sh = self.sh.filter(ImageFilter.GaussianBlur(blur * S * SS))
        base = np.asarray(self.im).astype(np.float32)
        k = (np.asarray(sh).astype(np.float32) / 128.0)[:, :, None]
        out = base * k * self.fine[:, :, None]
        # У рукава крайние строки сходятся спереди. Убираем перепад
        # от размытой тени соседних деталей, в том числе на белом реглане.
        rs, cs = self.slice(*Z_SLEEVE)
        sleeve = out[rs, cs]
        n = int(S*SS*1.76)
        a, b = sleeve[:n], sleeve[-n:][::-1]
        w = np.clip((np.linspace(0, 1, n, dtype=np.float32)-.36)/.64, 0, 1)
        diff = (b-a)*(.5*(1.-w*w*(3.-2.*w)))[:, None, None]
        a += diff
        b -= diff
        out = np.clip(out, 0, 255).astype(np.uint8)
        return Image.fromarray(out).resize((ATLAS, ATLAS), Image.LANCZOS)


def grad_at(stops, f):
    if f <= stops[0][0]:
        return stops[0][1]
    for i in range(1, len(stops)):
        if f <= stops[i][0]:
            a, b = stops[i - 1], stops[i]
            t = (f - a[0]) / max(1e-6, b[0] - a[0])
            return mix(a[1], b[1], t)
    return stops[-1][1]


def zxy(z, fx, fy):
    """Точка зоны в долях → координаты сетки."""
    x0, y0, x1, y1 = z
    return (x0 + (x1 - x0) * fx, y0 + (y1 - y0) * fy)


# ===========================================================================
#  Общие детали формы — то, что есть у ЛЮБОГО комплекта
# ===========================================================================
def shirt_zone(k, z, main, seam_dark, hem_band=None, back=False):
    """Полотно футболки: заливка, швы, полоса подола, складки, фактура.

    Зона: fy 0 (низ) — подол, fy 1 (верх) — горловина; fx 0..1 — от бока до бока.
    Верхние ~8 % зоны (fy 0.92…1.0) — скат плеча к основанию шеи.
    """
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    P = lambda fx, fy: zxy(z, fx, fy)
    k.rect(x0, y0, x1, y1, main)

    # Полоса подола (у форм 90-х почти всегда есть) + строчка над ней.
    if hem_band:
        k.rect(x0, y0, x1, y0 + h * 0.045, hem_band)
        k.rect(x0, y0 + h * 0.045, x1, y0 + h * 0.058, shade(hem_band, 0.72))
    k.stitch([P(0.0, 0.07), P(1.0, 0.07)], width=0.13, gain=1.10, gap=0.6)

    # Боковые швы — тонкая тёмная нить у самых краёв зоны и светлая строчка.
    for fx in (0.012, 0.988):
        k.line([P(fx, 0.02), P(fx, 0.93)], seam_dark, 0.2)
    for fx in (0.035, 0.965):
        k.stitch([P(fx, 0.06), P(fx, 0.90)], width=0.12, gain=1.08, gap=0.6)

    # РЕГЛАН: шов идёт от подмышки к горловине по косой — ровно так вшит
    # рукав в сборщике (наклонённое кольцо проймы). Тёмная нить + строчка.
    for sgn in (0, 1):
        a = (0.02 if sgn == 0 else 0.98, 0.79)
        b = (0.31 if sgn == 0 else 0.69, 0.995)
        k.line([P(*a), P(*b)], seam_dark, 0.2)
        na = (a[0] + (0.035 if sgn == 0 else -0.035), a[1] - 0.012)
        nb = (b[0] + (0.02 if sgn == 0 else -0.02), b[1] - 0.02)
        k.stitch([P(*na), P(*nb)], width=0.12, gain=1.10, gap=0.6)

    # --- СВЕТОТЕНЬ ---------------------------------------------------------
    # Лёгкая выпуклость груди/лопаток: чуть светлее к середине.
    k.shadow_disc(x0 + w * 0.5, y0 + h * 0.62, w * 0.42, 1.05)
    if back:
        # Лопатки: свет на выпуклости, тень под ней, борозда позвоночника.
        for cx in (0.30, 0.70):
            k.shadow_disc(x0 + w * cx, y0 + h * 0.79, w * 0.11, 1.07)
            k.shadow_disc(x0 + w * cx, y0 + h * 0.70, w * 0.10, 0.93)
        k.shadow_line([P(0.5, 0.30), P(0.5, 0.86)], 0.93, 0.9)
    # Подмышки: верхние углы. Самая глубокая тень на футболке.
    for cx in (0.04, 0.96):
        k.shadow_disc(x0 + w * cx, y0 + h * 0.83, w * 0.11, 0.62)
        k.shadow_disc(x0 + w * cx, y0 + h * 0.78, w * 0.16, 0.82)
    # Под горловиной и вдоль регланового шва — ткань ложится складкой.
    k.shadow_rect(x0, y0 + h * 0.955, x1, y1, 0.86)
    k.shadow_disc(x0 + w * 0.5, y0 + h * 0.975, w * 0.22, 0.80)
    for sgn in (0, 1):
        a = (0.03 if sgn == 0 else 0.97, 0.77)
        b = (0.30 if sgn == 0 else 0.70, 0.975)
        k.shadow_line([P(*a), P(*b)], 0.88, 0.8)
    # Бока уходят от света — плавно темнее к самым краям.
    k.shadow_rect(x0, y0, x0 + w * 0.06, y1, 0.84)
    k.shadow_rect(x1 - w * 0.06, y0, x1, y1, 0.84)
    # Под подолом ткань отходит от тела.
    k.shadow_rect(x0, y0, x1, y0 + h * 0.05, 0.86)
    # СКЛАДКИ НАТЯЖЕНИЯ от подмышек к животу — две пары на сторону.
    depth = 0.09 if not back else 0.07
    for sgn in (1, -1):
        m = lambda fx: 0.5 + sgn * (fx - 0.5)
        k.fold([P(m(0.14), 0.80), P(m(0.30), 0.48), P(m(0.36), 0.22)],
               depth=depth, width=1.0, light_side=-sgn)
        k.fold([P(m(0.09), 0.70), P(m(0.22), 0.40), P(m(0.27), 0.16)],
               depth=depth * 0.7, width=0.8, light_side=-sgn)
    # ПОПЕРЕЧНЫЕ СКЛАДКИ у пояса — футболка ложится на шорты гармошкой.
    k.fold([P(0.10, 0.14), P(0.40, 0.17), P(0.62, 0.15), P(0.90, 0.18)],
           depth=0.08, width=1.1, light_side=1)
    k.fold([P(0.06, 0.26), P(0.30, 0.24), P(0.70, 0.27), P(0.94, 0.25)],
           depth=0.06, width=0.9, light_side=1)

    # --- ФАКТУРА -----------------------------------------------------------
    # Зерно ТИХОЕ и МЕЛКОЕ: крупные пятна (cells 22, amp 0.03) на жёлтом
    # читались грязью на плане бюста. Ткань делает переплетение, а не пятна.
    k.noise(z, amp=0.014, cells=12, octaves=2)
    k.weave(z, period=3, amp=0.030)


def neckline(k, z, trim, inner=None):
    """Окантовка горловины НА ПОЛОТНЕ: полоса по ВЕРХНЕЙ кромке зоны.

    Верхнее кольцо торса — основание шеи, то есть верх зоны и есть горловина
    по всей ширине. Прежний диск на полотне висел «ожерельем» в 5 см под шеей.
    Сам воротник живёт в своей зоне (collar_zone)."""
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0 + h * 0.972, x1, y1, trim)
    if inner:
        k.rect(x0, y0 + h * 0.981, x1, y0 + h * 0.990, inner)
    k.rect(x0, y0 + h * 0.966, x1, y0 + h * 0.972, shade(trim, 0.70))


def collar_zone(k, trim, inner=None):
    """Воротник: своя зона атласа. fx — по кругу шеи, fy — снизу вверх."""
    x0, y0, x1, y1 = Z_COLLAR
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0, x1, y1, trim)
    if inner:
        k.rect(x0, y0 + h * 0.60, x1, y0 + h * 0.76, inner)
    # Верхняя кромка светлее, основание в тени — воротник читается отворотом.
    k.shadow_rect(x0, y0, x1, y0 + h * 0.30, 0.80)
    k.shadow_rect(x0, y0 + h * 0.86, x1, y1, 1.10)
    # Резинка воротника — рубчик по кругу шеи.
    k.ribs(Z_COLLAR, period=2.5, amp=0.06, along='x')


def sleeve_zone(k, main, cuff=None, stripes=None, badge=None):
    """Рукав: fx 0 — пройма, 1 — манжета; fy 0 перёд, 0.25 ВЕРХ, 0.5 зад,
    0.75 ПОДМЫШКА."""
    z = Z_SLEEVE
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    P = lambda fx, fy: zxy(z, fx, fy)
    k.rect(x0, y0, x1, y1, main)
    if cuff:
        k.rect(x0 + w * 0.80, y0, x1, y1, cuff)
        k.rect(x0 + w * 0.78, y0, x0 + w * 0.80, y1, shade(cuff, 0.72))
        k.stitch([P(0.83, 0.0), P(0.83, 1.0)], width=0.12, gain=1.10, gap=0.5)
        # Резинка манжеты — рубчик поперёк рукава.
        k.ribs(z, period=2.5, amp=0.07, along='y', fx_range=(0.80, 1.0))
    if stripes:
        # Три полосы ВДОЛЬ рукава ПО ВЕРХУ (adidas): верх — fy 0.25.
        for i, fy in enumerate((0.19, 0.24, 0.29)):
            k.rect(x0 + w * 0.02, y0 + h * fy, x0 + w * 0.78, y0 + h * (fy + 0.028), stripes)
    if badge:
        # Нашивка на внешней стороне плеча: снаружи = зад-верх у левой руки;
        # обе руки делят развёртку, значит нашивка будет на обеих.
        k.rect(x0 + w * 0.36, y0 + h * 0.36, x0 + w * 0.50, y0 + h * 0.50, badge)
    # Шов проймы.
    k.line([P(0.012, 0.0), P(0.012, 1.0)], shade(main, 0.62), 0.2)
    k.stitch([P(0.04, 0.0), P(0.04, 1.0)], width=0.12, gain=1.08, gap=0.5)

    # --- СВЕТОТЕНЬ ---------------------------------------------------------
    # Свет на округлом плече вычисляет движок. На атласе оставляем
    # только мягкую окклюзию в подмышке, периодическую на шве fy=0/1.
    rs, cs = k.slice(*z)
    x = np.linspace(0, 1, cs.stop-cs.start, dtype=np.float32)[None, :]
    y = np.linspace(1, 0, rs.stop-rs.start, dtype=np.float32)[:, None]
    pit = (.5-.5*np.sin(2*np.pi*y))**2
    k.fine[rs, cs] *= 1.0 - (.043+.225*np.exp(-((x-.14)/.215)**2))*pit
    # Валик манжеты и сборка ткани перед ней — три короткие складки.
    k.shadow_rect(x0 + w * 0.78, y0, x0 + w * 0.82, y1, 0.84)
    for fx in (0.64, 0.70, 0.75):
        k.fold([P(fx, 0.05), P(fx + 0.01, 0.95)], depth=0.06, width=0.55, light_side=1)
    # Складка от локтя к подмышке (растяжение при махе).
    k.fold([P(0.30, 0.55), P(0.62, 0.62)], depth=0.05, width=0.8, light_side=1)

    # --- ФАКТУРА -----------------------------------------------------------
    k.noise(z, amp=0.014, cells=12, octaves=2)
    k.weave(z, period=3, amp=0.030)


def side_zone(k, main, seam_dark):
    """Бока торса. Однотонно, но с вертикальным швом, складками и тенью
    сверху (подмышка) и снизу (подол наезжает на шорты)."""
    z = Z_SIDE
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    P = lambda fx, fy: zxy(z, fx, fy)
    k.rect(x0, y0, x1, y1, main)
    k.line([P(0.5, 0.0), P(0.5, 1.0)], seam_dark, 0.2)
    k.stitch([P(0.44, 0.04), P(0.44, 0.92)], width=0.12, gain=1.08, gap=0.6)
    k.stitch([P(0.56, 0.04), P(0.56, 0.92)], width=0.12, gain=1.08, gap=0.6)
    k.shadow_rect(x0, y0, x1, y1, 0.90)
    k.shadow_rect(x0, y1 - h * 0.16, x1, y1, 0.70)
    k.shadow_rect(x0, y0, x1, y0 + h * 0.10, 0.84)
    k.fold([P(0.18, 0.80), P(0.30, 0.40), P(0.34, 0.12)], depth=0.07, width=0.9, light_side=1)
    k.fold([P(0.82, 0.80), P(0.70, 0.40), P(0.66, 0.12)], depth=0.07, width=0.9, light_side=-1)
    k.noise(z, amp=0.014, cells=12, octaves=2)
    k.weave(z, period=3, amp=0.030)


def shorts_zone(k, main, trim=None, waist=None, hem=None):
    """Шорты: fy 0 — подол, 1 — пояс; fx 0 и 1 — БОКА, 0.5 — центр (и перед,
    и спина сразу). Поэтому боковой кант рисуется у КРАЁВ зоны."""
    z = Z_SHORTS
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    P = lambda fx, fy: zxy(z, fx, fy)
    k.rect(x0, y0, x1, y1, main)
    if waist:
        k.rect(x0, y0 + h * 0.90, x1, y1, waist)
        k.rect(x0, y0 + h * 0.885, x1, y0 + h * 0.90, shade(waist, 0.72))
    # Пояс — резинка: рубчик поперёк (по fx, стоячие рёбра).
    k.ribs(z, period=2.2, amp=0.08, along='x', fy_range=(0.905, 1.0))
    if hem:
        k.rect(x0, y0, x1, y0 + h * 0.05, hem)
    k.stitch([P(0.0, 0.075), P(1.0, 0.075)], width=0.13, gain=1.10, gap=0.6)
    if trim:
        # Боковой кант: у краёв зоны, то есть ровно на внешних боках шорт.
        k.rect(x0, y0 + h * 0.06, x0 + w * 0.045, y0 + h * 0.88, trim)
        k.rect(x1 - w * 0.045, y0 + h * 0.06, x1, y0 + h * 0.88, trim)
        k.line([P(0.052, 0.06), P(0.052, 0.88)], shade(main, 0.70), 0.14)
        k.line([P(0.948, 0.06), P(0.948, 0.88)], shade(main, 0.70), 0.14)
    else:
        k.stitch([P(0.03, 0.06), P(0.03, 0.88)], width=0.12, gain=1.08, gap=0.6)
        k.stitch([P(0.97, 0.06), P(0.97, 0.88)], width=0.12, gain=1.08, gap=0.6)

    # --- СВЕТОТЕНЬ ---------------------------------------------------------
    # Шаг (центр зоны, низ), подол, пояс под футболкой.
    k.shadow_disc(x0 + w * 0.5, y0 + h * 0.08, w * 0.13, 0.72)
    k.shadow_rect(x0, y0, x1, y0 + h * 0.06, 0.86)
    k.shadow_rect(x0, y0 + h * 0.90, x1, y1, 0.86)
    # Округлость бедра: центр половинки светлее, к бокам темнее.
    for cx in (0.25, 0.75):
        k.shadow_disc(x0 + w * cx, y0 + h * 0.50, w * 0.17, 1.05)
    k.shadow_rect(x0, y0, x0 + w * 0.05, y1, 0.86)
    k.shadow_rect(x1 - w * 0.05, y0, x1, y1, 0.86)
    # Складки от пояса вниз — сборка ткани под резинкой.
    for fx in (0.20, 0.36, 0.64, 0.80):
        k.fold([P(fx, 0.86), P(fx + 0.02, 0.45)], depth=0.06, width=0.9, light_side=1)
    # ПОПЕРЕЧНЫЕ складки натяжения по бедру — их видно на референсе.
    for cx, sgn in ((0.25, 1), (0.75, -1)):
        k.fold([P(cx - 0.20 * sgn, 0.30), P(cx, 0.36), P(cx + 0.20 * sgn, 0.30)],
               depth=0.07, width=1.0, light_side=1)
        k.fold([P(cx - 0.18 * sgn, 0.18), P(cx, 0.22), P(cx + 0.16 * sgn, 0.17)],
               depth=0.05, width=0.8, light_side=1)

    # --- ФАКТУРА -----------------------------------------------------------
    k.noise(z, amp=0.014, cells=12, octaves=2)
    k.weave(z, period=3, amp=0.026)


def sock_zone(k, main, turn=None, turn2=None, band=None, ribs=True):
    """Гетра: fy 0 — щиколотка, 1 — верх отворота; fx 0 — ГОЛЕНЬ, 1 — ИКРА,
    0.5 — бока. band — (цвет, fy0, fy1): поперечная полоса по всей гетре."""
    z = Z_SOCK
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    P = lambda fx, fy: zxy(z, fx, fy)
    k.rect(x0, y0, x1, y1, main)
    if band:
        bc, f0, f1 = band
        k.rect(x0, y0 + h * f0, x1, y0 + h * f1, bc)
    if turn:
        k.rect(x0, y0 + h * 0.80, x1, y1, turn)
    if turn2:
        k.rect(x0, y0 + h * 0.755, x1, y0 + h * 0.80, turn2)
    if ribs:
        # Рубчик ВДОЛЬ ноги (рёбра на постоянном fx): тонкий по всей гетре,
        # крупнее на резинке отворота. На эфирном плане сливается в тон, на
        # заставке читается вязкой.
        k.ribs(z, period=2.6, amp=0.055, along='x', fy_range=(0.0, 0.80))
        k.ribs(z, period=4.2, amp=0.10, along='x', fy_range=(0.805, 1.0))
    # Валик отворота: светлая кромка сверху, тень под ним.
    k.shadow_rect(x0, y0 + h * 0.955, x1, y1, 1.10)
    k.shadow_rect(x0, y0 + h * 0.70, x1, y0 + h * 0.80, 0.78)
    # ЩИТОК на голени (fx 0 — перёд) — плоская площадка ловит свет.
    k.shadow_rect(x0, y0 + h * 0.30, x0 + w * 0.22, y0 + h * 0.66, 1.08)
    # Икра (fx 1) — выпуклость: свет на брюшке, тень под ним к ахиллу.
    k.shadow_disc(x1 - w * 0.02, y0 + h * 0.62, w * 0.16, 1.06)
    k.shadow_rect(x1 - w * 0.30, y0 + h * 0.10, x1, y0 + h * 0.40, 0.84)
    # Щиколотка в тени, уходит в бутсу.
    k.shadow_rect(x0, y0, x1, y0 + h * 0.12, 0.78)
    # Бока (середина зоны) чуть темнее — ткань обтягивает и уходит от света.
    k.shadow_rect(x0 + w * 0.40, y0, x0 + w * 0.60, y0 + h * 0.75, 0.92)
    # Сборка над щиколоткой — мелкие поперечные складки гетры.
    for fy in (0.16, 0.22):
        k.fold([P(0.0, fy), P(0.5, fy + 0.015), P(1.0, fy)], depth=0.05, width=0.6, light_side=1)
    k.noise(z, amp=0.025, cells=12, octaves=1)


def boot_zone(k, upper, sole, mark=None, laces=None):
    """Бутса: fx 0 — НОСОК, 1 — ПЯТКА; fy — АБСОЛЮТНАЯ высота над газоном,
    поделённая на верх колодки (BOOT_V_SPAN = 10.5 см в сборщике).

    Верх колодки в каждом столбце — boot_top(fx) из профиля сборщика: у
    щиколотки 10.5 см, на носке 3.4. Шнуровка, язык, задник и мягкий бортик
    рисуются ОТ ЭТОГО ВЕРХА, а не по фиксированным рядам — иначе на носке
    шнурки уходили бы выше колодки, а у пятки висели посреди борта.
    """
    z = Z_BOOT
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    P = lambda fx, fy: zxy(z, fx, fy)
    cm = lambda c: c / (BOOT_V_SPAN * 100.0)     # сантиметры → fy
    k.rect(x0, y0, x1, y1, upper)

    # ПОДОШВА: 0…0.8 см — тёмная резина; рант 0.8…1.3 см светлый; над ним
    # тёмная нить крепления. Примета бутсы 90-х — белый рант на любом плане.
    k.rect(x0, y0, x1, y0 + h * cm(0.8), shade(sole, 0.28))
    k.rect(x0, y0 + h * cm(0.8), x1, y0 + h * cm(1.35), sole)
    k.rect(x0, y0 + h * cm(1.35), x1, y0 + h * cm(1.55), shade(sole, 0.50))
    k.stitch([P(0.0, cm(1.65)), P(1.0, cm(1.65))], width=0.12, gain=1.16, gap=0.45)
    # Рифление подошвы — мелкий рубчик по низу (видно у самой кромки).
    k.ribs(z, period=2.0, amp=0.10, along='x', fy_range=(0.0, cm(0.8)))

    # НОСОК: шов мыска — дуга от ранта к верху в столбце fx ≈ 0.22.
    toe = [(0.20, cm(1.6)), (0.23, cm(2.6)), (0.245, cm(3.6)), (0.24, cm(4.4))]
    k.line([P(*p) for p in toe], shade(upper, 0.62), 0.16)
    k.stitch([P(p[0] + 0.02, p[1]) for p in toe], width=0.11, gain=1.14, gap=0.4)

    # ЯЗЫК И ШНУРОВКА: полоса по верху колодки от подушечки (fx≈0.24) до
    # щиколотки (fx≈0.62); ширина — верхние 26 % высоты столбца.
    top_pts, bot_pts = [], []
    for i in range(12):
        fx = 0.24 + (0.62 - 0.24) * i / 11
        t = boot_top(fx)
        top_pts.append((fx, t + 0.02))
        bot_pts.append((fx, t - 0.30 * (t - boot_bottom(fx))))
    tongue = top_pts + bot_pts[::-1]
    if laces:
        k.poly(tongue, shade(upper, 1.22))                     # язык светлее
        k.line([P(*p) for p in bot_pts], shade(upper, 0.55), 0.14)   # кромка
        # Люверсы и шнурки крест-накрест: семь перекрестий.
        for i in range(7):
            fx = 0.27 + i * 0.052
            t = boot_top(fx)
            lo = t - 0.26 * (t - boot_bottom(fx))
            hi = t - 0.02
            k.line([P(fx, lo), P(fx + 0.040, hi)], laces, 0.15)
            k.line([P(fx, hi), P(fx + 0.040, lo)], shade(laces, 0.80), 0.13)
            k.disc(*P(fx + 0.002, lo), 0.09, shade(upper, 0.45))
            k.disc(*P(fx + 0.002, hi), 0.09, shade(upper, 0.45))

    # ЗАДНИК: вертикальный шов у fx 0.80, жёсткая пятка чуть светлее,
    # петля-язычок сверху.
    k.rect(x0 + w * 0.80, y0 + h * cm(1.6), x1, y1, shade(upper, 1.14))
    k.line([P(0.80, cm(1.6)), P(0.80, boot_top(0.80) - 0.02)], shade(upper, 0.60), 0.15)
    k.stitch([P(0.83, cm(1.8)), P(0.83, boot_top(0.83) - 0.05)], width=0.11, gain=1.14, gap=0.45)
    k.stitch([P(0.98, cm(1.8)), P(0.98, boot_top(0.98) - 0.05)], width=0.11, gain=1.14, gap=0.45)
    ht = boot_top(0.90)
    k.rect(x0 + w * 0.87, y0 + h * (ht - 0.10), x0 + w * 0.94, y0 + h * (ht + 0.02), shade(upper, 1.45))

    # МЯГКИЙ БОРТИК у щиколотки — светлая кромка по верху задней половины.
    # Многоугольником по кривой верха: прямоугольники ступеньками читались
    # лесенкой на плане заставки.
    rim_top = [(0.50 + 0.50 * i / 20, boot_top(0.50 + 0.50 * i / 20) + 0.02) for i in range(21)]
    rim_bot = [(fx, t - 0.095) for fx, t in rim_top]
    k.poly(rim_top + rim_bot[::-1], shade(upper, 1.30))
    k.line([P(*p) for p in rim_bot], shade(upper, 0.62), 0.12)
    if mark:
        # Галочка на борту — длинная пологая дуга вдоль колодки.
        k.line([P(0.12, cm(2.2)), P(0.30, cm(2.5)), P(0.46, cm(3.4)), P(0.62, cm(4.9))],
               mark, 0.42)
        k.line([P(0.60, cm(4.6)), P(0.665, cm(5.5))], mark, 0.30)

    # --- СВЕТОТЕНЬ ---------------------------------------------------------
    # Кожа: подъём ловит свет по верху колодки, у ранта темнее.
    for i in range(24):
        fx = i / 24.0
        t = boot_top(fx)
        k.shadow_rect(x0 + w * fx, y0 + h * (t - 0.22), x0 + w * (fx + 1 / 24.0),
                      y0 + h * (t + 0.03), 1.12)
    k.shadow_rect(x0, y0, x1, y0 + h * cm(0.9), 0.62)          # контакт с газоном
    k.shadow_rect(x0, y0 + h * cm(0.9), x1, y0 + h * cm(2.2), 0.86)
    k.shadow_rect(x0, y0 + h * cm(1.6), x0 + w * 0.12, y1, 0.86)   # мысок скругляется
    k.shadow_rect(x0 + w * 0.80, y0 + h * cm(1.6), x1, y1, 0.92)
    # Складка кожи на сгибе стопы (перед шнуровкой).
    k.fold([P(0.19, cm(2.0)), P(0.21, cm(4.2))], depth=0.08, width=0.5, light_side=-1)
    # Зерно кожи: мельче и слабее трикотажа.
    k.noise(z, amp=0.030, cells=8, octaves=1)


def spare_zone(k, color):
    """Зона запаса: ровная заливка цветом формы — в неё уходят крышки труб."""
    x0, y0, x1, y1 = Z_SPARE
    k.rect(x0, y0, x1, y1, color)


# ===========================================================================
#  Эмблемы: рисуем ФОРМОЙ, а не пикселями
# ===========================================================================
def crest_shield(k, cx, cy, r, outer, inner, accent):
    """Щит-эмблема на груди. Узнаётся силуэтом, а не деталями: на повторе
    она 20 пикселей, и всё, что мельче, всё равно превратится в кашу.
    Вышивка: тёмная кромка вокруг щита и лёгкая тень под ним."""
    pts = [(cx - r, cy + r * 1.05), (cx + r, cy + r * 1.05),
           (cx + r, cy - r * 0.15), (cx + r * 0.55, cy - r * 0.85),
           (cx, cy - r * 1.15), (cx - r * 0.55, cy - r * 0.85),
           (cx - r, cy - r * 0.15)]
    edge = 0.10 * r
    k.poly([(x + (edge if x > cx else -edge), y + (edge if y > cy else -edge)) for x, y in pts],
           shade(outer, 0.55))
    k.poly(pts, outer)
    k.disc(cx, cy + r * 0.15, r * 0.52, inner)
    k.rect(cx - r * 0.62, cy + r * 0.02, cx + r * 0.62, cy + r * 0.24, accent)
    k.shadow_disc(cx + r * 0.25, cy - r * 0.9, r * 0.7, 0.90)
    k.shadow_disc(cx, cy, r * 1.35, 0.94)


def swoosh(k, x, y, w_, color):
    """Галочка производителя. Настоящая — длинный хвост и короткая пятка."""
    h_ = w_ * 0.36
    pts = [(x, y), (x + w_ * 0.22, y - h_ * 0.42), (x + w_, y + h_ * 0.72),
           (x + w_ * 0.94, y + h_ * 0.86), (x + w_ * 0.30, y + h_ * 0.16),
           (x + w_ * 0.16, y + h_ * 0.28)]
    k.poly(pts, color)


def shoulder_stripes(k, z, color):
    """Три полосы по СКАТУ плеча (adidas): в верхних 9 % зоны, от горловины
    (fx 0.32, fy 0.995) к краю плеча (fx 0.02, fy 0.905). Продолжаются на
    рукаве полосами по его верху (sleeve_zone, stripes)."""
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    for sgn in (0, 1):
        for i in range(3):
            d = i * 0.028
            a = (0.32 - d * 0.35, 0.995 - d)
            b = (0.02, 0.905 - d * 0.6)
            if sgn:
                a, b = (1.0 - a[0], a[1]), (1.0 - b[0], b[1])
            k.line([zxy(z, *a), zxy(z, *b)], color, 0.30)


def cockerel(k, cx, cy, r, color, accent):
    """Петух — силуэтом: тело, поднятая голова, гребень, хвост."""
    body = [(cx - r * 0.55, cy - r * 0.8), (cx + r * 0.5, cy - r * 0.75),
            (cx + r * 0.62, cy - r * 0.1), (cx + r * 0.2, cy + r * 0.35),
            (cx + r * 0.28, cy + r * 0.95), (cx - r * 0.05, cy + r * 0.9),
            (cx - r * 0.1, cy + r * 0.3), (cx - r * 0.75, cy + r * 0.15)]
    k.poly(body, color)
    k.poly([(cx - r * 0.75, cy + r * 0.15), (cx - r * 1.1, cy + r * 0.85),
            (cx - r * 0.45, cy + r * 0.5)], color)      # хвост
    k.poly([(cx + r * 0.05, cy + r * 0.9), (cx + r * 0.3, cy + r * 1.2),
            (cx + r * 0.05, cy + r * 1.15)], accent)    # гребень
    k.shadow_disc(cx, cy, r * 1.4, 0.94)


# ===========================================================================
#  Комплекты
# ===========================================================================
C = {
    'empty': '#3f4044',
    'white': '#efeade',
    'whiteDim': '#d6d1c4',
    'seam': '#00000f',
    'bootBlack': '#1b1c1f',
    'bootSole': '#e2ddd0',
    'lace': '#d8d3c6',
    'brYellow': '#f4cc1c',
    'brGreen': '#12703f',
    'brBlue': '#22459c',
    'frBlue': '#17398d',
    'frRed': '#d3283a',
    'gkGreen': '#166039',
    'gkBlack': '#1a1c20',
    'goldMain': '#eec522',
    'goldTrim': '#1d6a3d',
    'blueMain': '#1c3f8d',
    'blueTrim': '#cc2b39',
}
R = {name: hex2rgb(v) for name, v in C.items()}


def boots(k):
    boot_zone(k, R['bootBlack'], R['bootSole'], mark=R['white'], laces=R['lace'])


def brazil_home():
    k = Kit(C['empty'])
    main, trim, shorts, sock = R['brYellow'], R['brGreen'], R['brBlue'], R['white']
    seam = shade(main, 0.62)
    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, main, seam, hem_band=trim, back=back)
        neckline(k, z, trim)
    collar_zone(k, trim)
    # Перед: эмблема слева на груди (в кадре — справа), галочка справа.
    x0, y0, _, _ = Z_FRONT
    crest_shield(k, x0 + 9.0, y0 + 21.5, 2.6, trim, R['brBlue'], R['white'])
    swoosh(k, x0 + 20.0, y0 + 21.0, 5.4, trim)
    sleeve_zone(k, main, cuff=trim)
    side_zone(k, main, seam)
    shorts_zone(k, shorts, trim=R['white'], waist=shade(shorts, 0.88),
                hem=shade(shorts, 0.80))
    sock_zone(k, sock, turn=trim, turn2=R['brBlue'])
    boots(k)
    spare_zone(k, main)
    return k.finish()


def brazil_keeper():
    k = Kit(C['empty'])
    main, trim = R['gkGreen'], R['brYellow']
    seam = shade(main, 0.62)
    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, main, seam, back=back)
        neckline(k, z, trim)
    collar_zone(k, trim)
    x0, y0, _, _ = Z_FRONT
    crest_shield(k, x0 + 9.0, y0 + 21.5, 2.6, trim, R['gkGreen'], R['white'])
    sleeve_zone(k, main, cuff=trim)
    side_zone(k, main, seam)
    shorts_zone(k, shade(main, 0.86), trim=trim, waist=shade(main, 0.72))
    sock_zone(k, main, turn=trim)
    boots(k)
    spare_zone(k, main)
    return k.finish()


def france_home():
    k = Kit(C['empty'])
    main, white, red = R['frBlue'], R['white'], R['frRed']
    seam = shade(main, 0.66)
    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, main, seam, back=back)
        # Грудная полоса Vitesse: белая нить, красное поле, белая нить.
        x0, y0, x1, y1 = z
        h = y1 - y0
        k.rect(x0, y0 + h * 0.435, x1, y0 + h * 0.455, white)
        k.rect(x0, y0 + h * 0.455, x1, y0 + h * 0.575, red)
        k.rect(x0, y0 + h * 0.575, x1, y0 + h * 0.595, white)
        shoulder_stripes(k, z, white)
        neckline(k, z, white, inner=red)
    collar_zone(k, white, inner=red)
    x0, y0, _, _ = Z_FRONT
    cockerel(k, x0 + 8.6, y0 + 24.5, 2.1, white, red)
    k.rect(x0 + 19.6, y0 + 23.6, x0 + 24.0, y0 + 24.4, white)   # марка производителя
    sleeve_zone(k, main, cuff=white, stripes=white)
    side_zone(k, main, seam)
    shorts_zone(k, white, trim=main, waist=main, hem=shade(white, 0.80))
    sock_zone(k, red, turn=main, turn2=white, band=(white, 0.30, 0.345))
    boots(k)
    spare_zone(k, main)
    return k.finish()


def france_keeper():
    k = Kit(C['empty'])
    main, white = R['gkBlack'], R['white']
    seam = shade(main, 1.35)
    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, main, seam, back=back)
        # Тонкие вертикальные нити — фактура свитера Бартеза.
        x0, y0, x1, y1 = z
        w, h = x1 - x0, y1 - y0
        for i in range(14):
            fx = (i + 0.5) / 14
            k.line([(x0 + w * fx, y0 + h * 0.06), (x0 + w * fx, y0 + h * 0.92)],
                   shade(main, 1.45), 0.14)
        neckline(k, z, white)
    collar_zone(k, white)
    sleeve_zone(k, main, cuff=white)
    side_zone(k, main, seam)
    shorts_zone(k, main, trim=white, waist=shade(main, 1.30))
    sock_zone(k, main, turn=white)
    boots(k)
    spare_zone(k, main)
    return k.finish()


def legends(main, trim, shorts, sock, sock_turn, pattern=None, emblem=None):
    """Публичный пак: те же приёмы 90-х, но без охраняемой атрибутики.
    Узнаётся ЦВЕТ и крой, а не знак."""
    def build():
        k = Kit(C['empty'])
        seam = shade(main, 0.66)
        for z, back in ((Z_FRONT, False), (Z_BACK, True)):
            shirt_zone(k, z, main, seam, hem_band=trim, back=back)
            if pattern:
                cup_pattern(k, z[0], pattern, main, trim, back)
            neckline(k, z, trim)
        collar_zone(k, trim)
        # Вместо эмблемы — простой геометрический знак клуба.
        x0, y0, _, _ = Z_FRONT
        if emblem:
            for color, pts in emblem:
                k.poly([(x0+6.3+x*.054, y0+24.2-y*.054) for x,y in pts], color)
        else:
            crest_shield(k, x0 + 9.0, y0 + 21.5, 2.4, trim, shade(main, 0.80), trim)
        sleeve_zone(k, trim if pattern == 'sleeves' else main, cuff=main if pattern == 'sleeves' else trim)
        side_zone(k, main, seam)
        shorts_zone(k, shorts, trim=trim, waist=shade(shorts, 0.86),
                    hem=shade(shorts, 0.80))
        sock_zone(k, sock, turn=sock_turn)
        boots(k)
        spare_zone(k, main)
        return k.finish()
    return build


def cup_pattern(k, x, pattern, main, trim, back):
    """Геометрия эпохи. На спине оставляем однотонное поле для номера."""
    def box(a, b, w, h, ink):
        k.rect(x+a, b, x+a+w, b+h, ink)
    if pattern in ('pillar', 'halves', 'pinstripe', 'ribs'):
        if pattern == 'pillar':
            bars = [(9, 14)]
        elif pattern == 'halves':
            bars = [(16, 16)]
        elif pattern == 'pinstripe':
            bars = [(i + .2, 2.6) for i in range(2, 31, 5)]
        else:
            bars = [(i, .55) for i in range(2, 32, 4)]
        for start, width in bars:
            if back:
                box(start, 32, width, 4, trim)
                box(start, 59, width, 5, trim)
            else:
                box(start, 32, width, 32, trim)
    elif pattern in ('belt', 'sleeves'):
        if pattern == 'belt' and not back:
            box(0, 46, 32, 6, trim)
        for offset in (0, 30):
            box(offset, 32, 2, 32, trim)
    elif pattern == 'checks':
        for i in range(8):
            for j in range(8):
                if (i+j)%2 and (not back or i in (0, 7) or j in (0, 7)):
                    box(4*i, 32+4*j, 4, 4, '#db1b31')
    elif pattern == 'stripes':
        for i in range(0, 32, 8):
            if back and i in (8, 16):
                box(i+2, 32, 4, 4, '#77c3ed')
                box(i+2, 58, 4, 6, '#77c3ed')
            else:
                box(i+2, 32, 4, 32, '#77c3ed')
    elif pattern == 'band' and not back:
        for i, ink in enumerate(('#e5ac1f', '#cf2636', '#20212d')):
            box(0, 55+i*.85, 32, .85, ink)
    elif pattern in ('panels', 'piping'):
        for a in (0, 32):
            d = 1 if not a else -1
            k.poly([(x+a, 64), (x+a+10*d, 64), (x+a, 55)], trim)
            k.line([(x+a, 54), (x+a+10*d, 63)], trim, .35)
            if pattern == 'panels':
                k.poly([(x+a, 32), (x+a+3.7*d, 32), (x+a, 54)], trim)
    elif pattern == 'chevron':
        for j in range(3):
            y = 56+j*2
            k.line([(x, y+3), (x+8, y), (x+16, y+3), (x+24, y), (x+32, y+3)], trim, .9)

    elif pattern == 'bars':
        for i in (3, 11, 19, 27):
            if back and 4 < i < 26:
                box(i-2, 32, 4, 4, trim)
                box(i-2, 58, 4, 6, trim)
            else:
                box(i-2, 32, 4, 32, trim)
    elif pattern == 'tartan':
        for i in range(2, 32, 6):
            box(i, 32, 1.42, 32, shade(main, .71))
            box(.0, 32+i, 32, .9, shade(main, .76))
            box(i+1.4, 32, .16, 32, mix(main, trim, .16))
            box(.0, 33+i, 32, .14, mix(main, trim, .21))
    elif pattern in ('grecas', 'mosaic', 'diamonds', 'lozenge'):
        # Орнамент из отдельных ромбов уходит к боковому шву.
        step = 3.3 if pattern in ('grecas', 'mosaic') else 4.6
        for col in range(6):
            a = step/2 + col * step
            if a + step/2 >= 32 or back and 1 < col < 5:
                continue
            if pattern == 'diamonds' and col > 1:
                continue
            for row in range(5):
                b = 60 - row*step
                r = step * .47
                shade_k = (.23 if row % 2 else .12) if pattern != 'diamonds' else (.82 if row % 2 else .28)
                ink = mix(main, trim, shade_k)
                k.poly([(x+a-r,b), (x+a,b+r), (x+a+r,b), (x+a,b-r)], ink)
                if pattern in ('grecas', 'mosaic'):
                    k.line([(x+a-r,b), (x+a,b-r), (x+a+r*.55,b-r*.45),
                            (x+a,b+r*.1), (x+a-r*.4,b-r*.3)], main, .32)
        if pattern == 'lozenge':
            box(0, 59, 32, .65, '#efbc37')
    elif pattern == 'sash':
        for y in (56, 58):
            if not back:
                box(0, y, 32, 1, trim)
            else:
                for a in (0, 26):
                    box(a, y, 6, 1, trim)
    elif pattern in ('sun', 'rays', 'palms', 'wings'):
        # Тональный веер. Контрастную кромку оставляем в стороне от печати.
        for edge in (0, 32):
            d = 1 if not edge else -1
            for i in range(6):
                width = 1 + (5-i) * (1 if back else 2.65)
                top = 60 if pattern in ('rays', 'wings') else 35
                y = top+(-1 if top==60 else 1)*(3*i+1)
                c = mix(main, trim, .16 if i%2 else .35)
                k.poly([(x+edge,top), (x+edge+d*width,y), (x+edge+d*width,y+1)], c)
            box(edge if not edge else 31, 33, 1, 27, trim)
        if pattern == 'wings':
            box(0, 58, 32, .72, '#be2335')
    elif pattern in ('flames', 'claw', 'wave', 'arches'):
        for a in (0, 32):
            d = 1 if not a else -1
            for j in range(3):
                y = 35+j*6.4
                c = mix(main,trim,.47+j*.19)
                if pattern == 'flames':
                    k.poly([(x+a,y),(x+a+d*5,y+9),(x+a+d*2,y+7),(x+a+d*3,y+11),(x+a,y+8)],c)
                    k.line([(x+a,y),(x+a+d*5,y+9)], '#ffdb7c', .31)
                elif pattern == 'claw':
                    k.poly([(x+a,y),(x+a+d*(5 if back else 9),y+7),(x+a,y+3)],c)
                else:
                    k.line([(x+a+d*i/3,y+2*math.sin(i/5)+i*.22) for i in range(16 if back else 25)], c, .67)
    elif pattern in ('peaks', 'pulse', 'ridge', 'fjord'):
        for a in (0,32):
            d = 1 if not a else -1
            for i in range(2):
                y = 57+i*1.65
                end = 5 if back else 14
                k.line([(x+a,y), (x+a+d*4,y-3), (x+a+d*end,y+2.4)],trim, .81)
        if pattern == 'fjord':
            box(0, 60, 32, 1.1, '#203667')
    elif pattern == 'stars':
        box(0, 57.4, 32, 1.65, '#b6273a')
        for i in range(9):
            # Собственная полоса с маленькими звёздами над фамилией.
            k.poly([(x+2+i*3.5+math.sin(j*math.pi/5)*(.52 if j%2 else 1.31),
                     61+math.cos(j*math.pi/5)*(.52 if j%2 else 1.31)) for j in range(10)], trim)
    elif pattern not in ('band', None):
        raise ValueError('Неизвестный узор сборной: ' + pattern)


def cup_kits():
    with open(os.path.join(ROOT, 'data/cup98.json'), encoding='utf8') as source:
        catalog = json.load(source)
    jobs = {}
    def strip(key, colors, pattern=None):
        a, b, c, d = (hex2rgb(v) for v in colors.split())
        jobs['legends-'+key+'.png'] = legends(a, b, c, d, b, pattern)
    for team in catalog['teams']:
        if 'shirt' in team:
            strip(team['id'], team['shirt'], team['pattern'])
        strip(team['id']+'-away', team['change'], 'piping')
    for name, colors in catalog['keepers'].items():
        strip('gk-'+name, colors, 'chevron')
    return jobs


def club_kits():
    from club_crests import crest
    with open(os.path.join(ROOT, 'data/clubs98.json'), encoding='utf8') as source:
        teams = json.load(source)
    jobs = {}
    for club in teams:
        emblem = crest(club)
        for key, suffix, pattern in [('shirt', '', club['pattern']), ('change', '-away', 'piping')]:
            a, b, c, d = (hex2rgb(v) for v in club[key].split())
            jobs['legends-'+club['id']+suffix+'.png'] = legends(a,b,c,d,b,pattern,emblem)
    return jobs


def officials():
    """Форма арбитров. Графит, канты, два кармана и собственный знак."""
    k = Kit(C['empty'])
    main, seam = hex2rgb('292932'), hex2rgb('15171f')
    white, silver = hex2rgb('eeebe0'), hex2rgb('878998')
    for zone, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, zone, main, seam, back=back)
        neckline(k, zone, white, seam)
        for x in (zone[0]+1.3, zone[2]-1.3):
            k.line([(x,55),(x,63.8)], silver, .36)
    # Два кармана с клапанами. Под левым маленький знак с мячом.
    for x in (9,23):
        pocket=[(x-3,54),(x-3,48.6),(x,47.3),(x+3,48.6),(x+3,54)]
        k.poly(pocket, shade(main, .94))
        k.line(pocket, seam, .32)
        k.stitch(pocket, width=.13, gain=1.25, gap=.41)
        k.rect(x-3,52.83,x+3,54.1,shade(main,1.26))
        k.rect(x-3,53.85,x+3,54.10,white)
    k.rect(23.55,54,24.42,55.76,hex2rgb('b3b5b8'))
    k.rect(23.8,54,24.18,55.54,seam)
    crest_shield(k, 9, 50.57, 1.62, white, hex2rgb('29416b'), hex2rgb('d6b867'))
    k.rect(15.23,55.3,16.77,63,seam)
    for y in (56,57.54,59.1):
        k.rect(15.81,y,16.19,y+.29,silver)
    for d in (1,-1):
        k.poly([(16+d*.56,60.5),(16+d*4.8,63.9),(16+d*3.6,58.2)],white)
    collar_zone(k,white)
    sleeve_zone(k,main,cuff=white)
    side_zone(k,main,seam)
    shorts_zone(k,shade(main,.82),trim=seam,waist=seam,hem=main)
    sock_zone(k,main,turn=white,turn2=main,band=(white,.763,.787))
    boots(k)
    spare_zone(k,main)
    return k.finish()


def studio():
    """Тренировочный комплект стенда. В публичном паке нет спонсоров."""
    k = Kit(C['empty'])
    red, white = hex2rgb('ce142c'), hex2rgb('f5f6fb')
    dark, binding = hex2rgb('97152c'), hex2rgb('a51a2e')
    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, red, dark, back=back)
        neckline(k, z, white)
        # Короткий кант идёт от внешнего шва вперёд по косой.
        x = z[0]
        # Кокетка до горловины. Шов плавно сходит под мышку,
        # продолжение через границу развёртки лежит на боковой детали.
        for start, d in ((x,1),(x+32,-1)):
            seam=[(start,53.5),(start+d*.9,55.5),(start+d*1.6,58.2),
                  (start+d*3.3,60.8),(start+d*6.5,64)]
            k.poly([*seam,(start,64)],white)
            k.line(seam, shade(white,.84),.15)
            k.stitch([(u-.26*d,h) for u,h in seam], width=.15, gain=.85, gap=.47)
        for start, end in ((x,x+6.1), (x+32,x+25.9)):
            k.line([(start,35.5),(end,34.35)], white, .44)
    collar_zone(k, white)
    sleeve_zone(k, white, cuff=red)
    side_zone(k, red, dark)
    k.rect(16,26.75,32,32,white)
    crest_shield(k, 23, 54.2, 1.82, hex2rgb('f6d696'), dark, white)
    shorts_zone(k, white, waist=shade(white,.92), hem=shade(white,.975))
    sock_zone(k, white, band=(binding,.708,.741))
    k.rect(6.33,.13,7.6,11.48,binding)
    boots(k)
    spare_zone(k, white)
    return k.finish()


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = {
        'brazil-1998-home.png': brazil_home,
        'brazil-1998-gk.png': brazil_keeper,
        'france-1998-home.png': france_home,
        'france-1998-gk.png': france_keeper,
        'legends-studio.png': studio,
        'officials.png': officials,
        'legends-gold-home.png': legends(R['goldMain'], R['goldTrim'],
                                         R['blueMain'], R['white'], R['goldTrim']),
        'legends-gold-gk.png': legends(R['gkGreen'], R['goldMain'],
                                       shade(R['gkGreen'], 0.82), R['gkGreen'],
                                       R['goldMain']),
        'legends-blue-home.png': legends(R['blueMain'], R['white'],
                                         R['white'], R['blueTrim'], R['white']),
        'legends-blue-gk.png': legends(R['gkBlack'], R['white'],
                                       R['gkBlack'], R['gkBlack'], R['white']),
    }
    if '--clubs' in sys.argv:
        jobs = club_kits()
    elif '--cup' in sys.argv:
        jobs = cup_kits()
    elif '--referee' in sys.argv:
        jobs = {'officials.png': officials}
    elif '--studio' in sys.argv:
        jobs = {'legends-studio.png': studio}
    elif '--public' in sys.argv:
        jobs = {name: fn for name, fn in jobs.items() if name.startswith('legends-')}
    for name, fn in jobs.items():
        im = fn()
        im.save(os.path.join(OUT, name), optimize=True)
        print(f'  {name}: {ATLAS}×{ATLAS}')
    print(f'Готово: {len(jobs)} атласов формы записаны в textures/kits/')


if __name__ == '__main__':
    main()
