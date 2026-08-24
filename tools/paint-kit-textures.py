# -*- coding: utf-8 -*-
"""Атласы форм 256×256 — с настоящими швами, кантами, эмблемами и ЗАПЕЧЁННЫМ AO.

    python3 tools/paint-kit-textures.py

Пишет восемь PNG в textures/kits/. Пересобирать после любой правки — файлы
считаются данными пака, но исходник разметки живёт здесь.

ЗАЧЕМ ЭТО ЗАМЕНИЛО tools/generate-kit-textures.mjs
--------------------------------------------------
Прежний генератор рисовал атлас 64×64 однопиксельными прямоугольниками, а
src/kitnum.js увеличивал его в четыре раза БЕЗ СГЛАЖИВАНИЯ. Задумка была
верной для 1998 года («плоская майка, резко отпечатанный номер»), но у неё
две беды, которые видно на любом плане крупнее эфирного.

1. ЭМБЛЕМА И ГАЛОЧКА ПРЕВРАЩАЛИСЬ В МУСОР. Значок CBF занимал 4×5 пикселей,
   swoosh рисовался двумя отрезками. После увеличения в четыре раза это уже не
   знак, а несколько зелёных прямоугольников, случайно разбросанных по груди, —
   на стенде читается как повреждение текстуры, а не как эмблема.
2. НЕ БЫЛО НИ ОДНОГО ШВА И НИ ГРАММА ЗАТЕНЕНИЯ. Форма — сплошная заливка, и
   на фигуре она читается наклейкой. У живой формы есть боковой шов, плечевой
   шов, кант ворота, манжета, полоса подола — и мягкая тень в подмышках, под
   воротом и в шаге. Именно эти тени дают ОБЪЁМ, а не число полигонов.

Разрешение поднято до 256 — ровно до того, во что src/kitnum.js и так
разворачивал атлас. То есть памяти в игре не прибавилось НИ БАЙТА: холст с
номером как был 256×256, так и остался, просто теперь в него кладут картинку
той же плотности, а не растянутые в 16 раз кубики. Ретро-характер даёт
ТВ-проход кинескопа, а не бедность исходника (правило проекта: стилизация
обязана маскировать несовершенство, а не добавлять его).

ЛИЦЕНЗИОННЫЙ СЛОЙ НЕ ТРОНУТ. На выходе те же восемь файлов по тем же путям:
реальная атрибутика — в brazil-*/france-*, публичная выдумка — в legends-*.
Пак подменяет их целиком, как и раньше.

СХЕМА АТЛАСА — та же, что в textures/kits/README.md, и координаты здесь
по-прежнему в СЕТКЕ 64 (умножаются на S = 4 при растеризации). Так разметку
можно сверять с README и с зонами в tools/build-player-mesh.py напрямую.

КАК ЛОЖИТСЯ РАЗВЁРТКА (замерено по build-player-mesh.py, важно для рисования):
  ПЕРЕД/СПИНА: fy 0 — подол, 1 — воротник; fx 0..1 — от бока до бока.
  РУКАВ:   fx 0 — пройма, 1 — манжета; fy — по кругу рукава.
  БОКА:    однотонная зона, туда уходят боковые грани торса.
  ШОРТЫ:   fy 0 — подол, 1 — пояс; fx 0 и 1 — БОКА, fx 0.5 — И перед, И спина.
           То есть нарисовать на шортах спереди одно, а сзади другое НЕЛЬЗЯ:
           развёртка складывает их пополам. Рисуем симметрично.
  ГЕТРА:   fy 0 — щиколотка, 1 — верх отворота; fx как у шорт (складывается).
  БУТСА:   fx 0 — носок, 1 — пятка; fy 0 — подошва, 1 — верх колодки.
"""
import math
import os
import sys

try:
    from PIL import Image, ImageDraw, ImageFilter
except ImportError:  # pragma: no cover
    sys.exit('Нужен Pillow: python3 -m pip install --user Pillow')

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'textures/kits')

GRID = 64          # историческая сетка разметки, в ней заданы все координаты
S = 4              # во сколько раз атлас плотнее сетки
ATLAS = GRID * S   # 256

# Растеризуем с запасом и уменьшаем в конце: у Pillow нет сглаживания линий,
# а нам нужны косые швы и галочки без лесенки.
SS = 3             # суперсэмплинг
W = ATLAS * SS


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
Z_COLLAR = (32, 8, 64, 16)   # воротник: fx — по кругу, fy — по высоте


def hex2rgb(h):
    h = h.lstrip('#')
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def mix(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def shade(c, k):
    """Затемнить (k<1) или высветлить (k>1) цвет, не уводя его в серость."""
    if k <= 1.0:
        return mix(c, (0, 0, 0), 1.0 - k)
    return mix(c, (255, 250, 240), min(1.0, k - 1.0))


class Kit:
    """Холст атласа. Рисование идёт в координатах СЕТКИ 64 с долями."""

    def __init__(self, empty='#48494c'):
        self.im = Image.new('RGB', (W, W), hex2rgb(empty))
        self.d = ImageDraw.Draw(self.im)
        # Слой затенения: 128 — нейтраль, темнее — тень, светлее — блик.
        # Держим отдельно, потому что его надо РАЗМЫТЬ, а швы и эмблемы — нет.
        self.sh = Image.new('L', (W, W), 128)
        self.shd = ImageDraw.Draw(self.sh)

    # --- перевод координат ------------------------------------------------
    def px(self, x, y):
        """Сетка 64 (y снизу) → пиксели холста (y сверху)."""
        return (x * S * SS, (GRID - y) * S * SS)

    def box(self, x0, y0, x1, y1):
        a = self.px(x0, y1)
        b = self.px(x1, y0)
        return [a[0], a[1], b[0] - 1, b[1] - 1]

    def zone_box(self, z):
        return self.box(*z)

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

    # --- градиент по зоне -------------------------------------------------
    def vgrad(self, z, stops):
        """Вертикальный градиент внутри зоны. stops: [(доля_высоты, цвет), …],
        доля 0 — низ зоны."""
        x0, y0, x1, y1 = z
        rows = int((y1 - y0) * S * SS)
        for i in range(rows):
            f = 1.0 - (i + 0.5) / rows          # сверху вниз → доля высоты
            c = grad_at(stops, f)
            yy = self.px(x0, y1)[1] + i
            self.d.rectangle([self.px(x0, y1)[0], yy, self.px(x1, y0)[0] - 1, yy],
                             fill=c)

    # --- затенение --------------------------------------------------------
    def shadow(self, pts, k):
        """Мягкая тень многоугольником. k: 1.0 — без изменений, 0.7 — тень."""
        v = int(round(128 * k))
        self.shd.polygon([self.px(*p) for p in pts], fill=v)

    def shadow_rect(self, x0, y0, x1, y1, k):
        self.shd.rectangle(self.box(x0, y0, x1, y1), fill=int(round(128 * k)))

    def shadow_line(self, pts, k, width=0.5):
        self.shd.line([self.px(*p) for p in pts], fill=int(round(128 * k)),
                      width=max(1, int(round(width * S * SS))), joint='curve')

    def shadow_disc(self, cx, cy, r, k):
        a = self.px(cx - r, cy + r)
        b = self.px(cx + r, cy - r)
        self.shd.ellipse([a[0], a[1], b[0], b[1]], fill=int(round(128 * k)))

    # --- сборка -----------------------------------------------------------
    def finish(self, blur=1.1):
        """Размыть слой теней, наложить умножением и уменьшить до атласа.

        Тень размывается ОТДЕЛЬНО от рисунка: мягкая тень под воротом должна
        быть мягкой, а сам кант ворота — резким. Один блюр на всё превратил бы
        форму в кисель.
        """
        sh = self.sh.filter(ImageFilter.GaussianBlur(blur * S * SS))
        base = self.im.load()
        m = sh.load()
        out = Image.new('RGB', (W, W))
        o = out.load()
        for y in range(W):
            for x in range(W):
                k = m[x, y] / 128.0
                r, g, b = base[x, y]
                o[x, y] = (min(255, int(r * k)), min(255, int(g * k)),
                           min(255, int(b * k)))
        return out.resize((ATLAS, ATLAS), Image.LANCZOS)


def grad_at(stops, f):
    if f <= stops[0][0]:
        return stops[0][1]
    for i in range(1, len(stops)):
        if f <= stops[i][0]:
            a, b = stops[i - 1], stops[i]
            t = (f - a[0]) / max(1e-6, b[0] - a[0])
            return mix(a[1], b[1], t)
    return stops[-1][1]


# ===========================================================================
#  Общие детали формы — то, что есть у ЛЮБОГО комплекта
# ===========================================================================
def shirt_zone(k, z, main, seam_dark, hem_band=None, back=False):
    """Полотно футболки: заливка, боковые швы, плечевые швы, полоса подола.

    Зона: fy 0 (низ) — подол, fy 1 (верх) — воротник; fx 0..1 — от бока до бока.
    """
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0, x1, y1, main)

    # Лёгкая неровность трикотажа: чуть светлее к середине груди/спины.
    # НЕ форма (её считает Lambert по нормали), а именно ткань.
    k.shadow_disc(x0 + w * 0.5, y0 + h * 0.62, w * 0.42, 1.045)

    # Боковые швы — тонкая тёмная нить у самых краёв зоны.
    for fx in (0.012, 0.988):
        k.line([(x0 + w * fx, y0 + h * 0.02), (x0 + w * fx, y0 + h * 0.93)],
               seam_dark, 0.22)

    # Плечевой шов: косая от края к вороту. Именно он читается «одеждой»,
    # а не «покрашенным телом», когда рукав отдельного цвета ещё не введён.
    k.line([(x0 + w * 0.06, y0 + h * 0.84), (x0 + w * 0.30, y0 + h * 0.985)],
           seam_dark, 0.22)
    k.line([(x0 + w * 0.94, y0 + h * 0.84), (x0 + w * 0.70, y0 + h * 0.985)],
           seam_dark, 0.22)

    # Полоса подола (у форм 90-х почти всегда есть).
    if hem_band:
        k.rect(x0, y0, x1, y0 + h * 0.045, hem_band)
        k.rect(x0, y0 + h * 0.045, x1, y0 + h * 0.062, shade(hem_band, 0.72))

    # --- ЗАТЕНЕНИЕ -------------------------------------------------------
    # Подмышки: верхние углы зоны. Это самая заметная тень на футболке и
    # единственное место, где ткань реально лежит в глубокой складке.
    for cx in (x0 + w * 0.055, x1 - w * 0.055):
        k.shadow_disc(cx, y0 + h * 0.845, w * 0.115, 0.70)
        k.shadow_disc(cx, y0 + h * 0.80, w * 0.16, 0.86)
    # Под воротом.
    k.shadow_disc(x0 + w * 0.5, y0 + h * 0.965, w * 0.20, 0.80)
    # Бока уходят от света — плавно темнее к самым краям.
    k.shadow_rect(x0, y0, x0 + w * 0.055, y1, 0.86)
    k.shadow_rect(x1 - w * 0.055, y0, x1, y1, 0.86)
    # Под подолом ткань отходит от тела.
    k.shadow_rect(x0, y0, x1, y0 + h * 0.05, 0.88)
    # Пара мягких складок от подмышки к животу — их видно только на повторе,
    # но именно они убирают ощущение наклейки.
    fold = 0.93 if not back else 0.95
    k.shadow_line([(x0 + w * 0.16, y0 + h * 0.80), (x0 + w * 0.30, y0 + h * 0.40),
                   (x0 + w * 0.34, y0 + h * 0.10)], fold, 0.9)
    k.shadow_line([(x0 + w * 0.84, y0 + h * 0.80), (x0 + w * 0.70, y0 + h * 0.40),
                   (x0 + w * 0.66, y0 + h * 0.10)], fold, 0.9)


def collar_band(k, z, trim, inner=None):
    """Окантовка горловины НА ПОЛОТНЕ футболки. Сам воротник живёт в своей зоне
    (см. collar_zone): у него отдельная развёртка, потому что верхние кольца
    торса тоже широкие и полоса цвета ворота ложилась поперёк всех плеч."""
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    cx, cy = x0 + w * 0.5, y0 + h * 1.0
    k.disc(cx, cy, w * 0.150, trim)
    if inner:
        k.disc(cx, cy, w * 0.138, inner)
    k.disc(cx, cy, w * 0.132, MAIN_HOLE[0])
    # Тень под воротом: ткань там лежит складкой.
    k.shadow_disc(cx, cy - h * 0.02, w * 0.20, 0.84)


def collar_zone(k, trim, inner=None):
    """Воротник: своя зона атласа. fx — по кругу шеи, fy — снизу вверх."""
    x0, y0, x1, y1 = Z_COLLAR
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0, x1, y1, trim)
    if inner:
        k.rect(x0, y0 + h * 0.62, x1, y0 + h * 0.78, inner)
    # Верхняя кромка светлее, основание в тени — воротник читается отворотом,
    # а не полосой краски.
    k.shadow_rect(x0, y0, x1, y0 + h * 0.30, 0.80)
    k.shadow_rect(x0, y0 + h * 0.86, x1, y1, 1.10)


MAIN_HOLE = [(0, 0, 0)]   # заполняется перед вызовом collar_band


def sleeve_zone(k, main, cuff=None, stripes=None, badge=None):
    """Рукав: fx 0 — пройма, 1 — манжета; fy — по кругу."""
    x0, y0, x1, y1 = Z_SLEEVE
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0, x1, y1, main)
    if cuff:
        k.rect(x0 + w * 0.80, y0, x1, y1, cuff)
        k.rect(x0 + w * 0.78, y0, x0 + w * 0.80, y1, shade(cuff, 0.75))
    if stripes:
        # Три полосы вдоль рукава (adidas): идут ПО ДЛИНЕ, то есть поперёк
        # зоны они стоят на постоянных fy — по кругу рукава сверху.
        for i, fy in enumerate((0.60, 0.68, 0.76)):
            k.rect(x0 + w * 0.05, y0 + h * fy, x0 + w * 0.78,
                   y0 + h * (fy + 0.05), stripes)
    if badge:
        k.rect(x0 + w * 0.34, y0 + h * 0.62, x0 + w * 0.50, y0 + h * 0.80, badge)
    # Тень в пройме и валик манжеты.
    k.shadow_rect(x0, y0, x0 + w * 0.10, y1, 0.74)
    k.shadow_rect(x0 + w * 0.10, y0, x0 + w * 0.20, y1, 0.88)
    k.shadow_rect(x0 + w * 0.78, y0, x0 + w * 0.82, y1, 0.86)
    # Низ рукава (fy около 0 и 1 — это шов под мышкой) темнее.
    k.shadow_rect(x0, y0, x1, y0 + h * 0.08, 0.82)
    k.shadow_rect(x0, y1 - h * 0.08, x1, y1, 0.82)


def side_zone(k, main, seam_dark):
    """Бока торса. Однотонно, но с вертикальным швом и тенью сверху
    (там подмышка) и снизу (там подол наезжает на шорты)."""
    x0, y0, x1, y1 = Z_SIDE
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0, x1, y1, main)
    k.line([(x0 + w * 0.5, y0), (x0 + w * 0.5, y1)], seam_dark, 0.22)
    k.shadow_rect(x0, y0, x1, y1, 0.90)
    k.shadow_rect(x0, y1 - h * 0.16, x1, y1, 0.74)
    k.shadow_rect(x0, y0, x1, y0 + h * 0.10, 0.84)


def shorts_zone(k, main, trim=None, waist=None, hem=None):
    """Шорты: fy 0 — подол, 1 — пояс; fx 0 и 1 — БОКА, 0.5 — центр (и перед,
    и спина сразу). Поэтому боковой кант рисуется у КРАЁВ зоны."""
    x0, y0, x1, y1 = Z_SHORTS
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0, x1, y1, main)
    if waist:
        k.rect(x0, y0 + h * 0.90, x1, y1, waist)
        k.rect(x0, y0 + h * 0.875, x1, y0 + h * 0.90, shade(waist, 0.72))
    if hem:
        k.rect(x0, y0, x1, y0 + h * 0.05, hem)
    if trim:
        # Боковой кант: у краёв зоны, то есть ровно на внешних боках шорт.
        k.rect(x0, y0 + h * 0.06, x0 + w * 0.045, y0 + h * 0.88, trim)
        k.rect(x1 - w * 0.045, y0 + h * 0.06, x1, y0 + h * 0.88, trim)
    # Затенение: шаг (центр зоны, низ) и подол.
    k.shadow_disc(x0 + w * 0.5, y0 + h * 0.10, w * 0.13, 0.76)
    k.shadow_rect(x0, y0, x1, y0 + h * 0.06, 0.86)
    k.shadow_rect(x0, y0 + h * 0.90, x1, y1, 0.90)
    # Складки от пояса вниз — короткие, широкие, мягкие.
    for fx in (0.24, 0.40, 0.60, 0.76):
        k.shadow_line([(x0 + w * fx, y0 + h * 0.86), (x0 + w * (fx + 0.02), y0 + h * 0.30)],
                      0.94, 1.1)


def sock_zone(k, main, turn=None, turn2=None, ribs=True):
    """Гетра: fy 0 — щиколотка, 1 — верх отворота."""
    x0, y0, x1, y1 = Z_SOCK
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0, x1, y1, main)
    if turn:
        k.rect(x0, y0 + h * 0.80, x1, y1, turn)
    if turn2:
        k.rect(x0, y0 + h * 0.755, x1, y0 + h * 0.80, turn2)
    if ribs and turn:
        # Рубчик отворота: вертикальные нити. На эфирном плане они сливаются в
        # ровный тон, на повторе читаются вязкой.
        rib = shade(turn, 0.86)
        n = 22
        for i in range(n):
            fx = (i + 0.5) / n
            k.line([(x0 + w * fx, y0 + h * 0.805), (x0 + w * fx, y0 + h * 0.995)],
                   rib, 0.13)
    # Валик отворота: светлая кромка сверху, тень под ним.
    k.shadow_rect(x0, y0 + h * 0.955, x1, y1, 1.08)
    k.shadow_rect(x0, y0 + h * 0.72, x1, y0 + h * 0.80, 0.80)
    # Щиток на голени — светлое пятно в середине зоны (перед голени = fx 0.5
    # НЕ подходит: там центр складывания. Щиток даёт ровный блик по всей
    # ширине чуть выше середины высоты).
    k.shadow_rect(x0, y0 + h * 0.30, x1, y0 + h * 0.66, 1.05)
    # Ахилл и щиколотка в тени.
    k.shadow_rect(x0, y0, x1, y0 + h * 0.14, 0.82)
    # Бока гетры (края зоны) уходят от света.
    k.shadow_rect(x0, y0, x0 + w * 0.07, y1, 0.88)
    k.shadow_rect(x1 - w * 0.07, y0, x1, y1, 0.88)


def boot_zone(k, upper, sole, mark=None, laces=None):
    """Бутса: fx 0 — НОСОК, 1 — ПЯТКА; fy — АБСОЛЮТНАЯ высота над газоном,
    поделённая на верх колодки (BOOT_V_SPAN = 10.5 см в сборщике).

    Развёртка переведена в абсолютную высоту нарочно: при доле высоты сечения
    светлый кант подошвы давал 1.27 см у щиколотки, 0.64 у подушечки и 0.17 см
    на кончике — то есть таял ровно там, куда и смотрят. Теперь ряд атласа
    означает одну и ту же высоту по всей длине колодки, и кант идёт сплошной
    линией.
    """
    x0, y0, x1, y1 = Z_BOOT
    w, h = x1 - x0, y1 - y0
    k.rect(x0, y0, x1, y1, upper)
    # Подошва: 0…1.0 см от газона. Тёмная резина, а не белая пена.
    k.rect(x0, y0, x1, y0 + h * 0.095, shade(sole, 0.30))
    # Светлый рант — тонкая линия на 1.0…1.4 см. Это и есть примета бутсы 90-х:
    # она отделяет чёрный верх от газона на любом плане.
    k.rect(x0, y0 + h * 0.095, x1, y0 + h * 0.135, sole)
    k.rect(x0, y0 + h * 0.135, x1, y0 + h * 0.155, shade(sole, 0.55))
    # Задник: у пятки борт выше и жёстче.
    k.rect(x1 - w * 0.14, y0 + h * 0.18, x1, y0 + h * 0.95, shade(upper, 1.16))
    # Зона шнуровки — по верху середины колодки.
    if laces:
        k.rect(x0 + w * 0.28, y0 + h * 0.55, x0 + w * 0.68, y0 + h * 0.98,
               shade(laces, 0.42))
        for i in range(6):
            fx = 0.32 + i * 0.062
            k.line([(x0 + w * fx, y0 + h * 0.60), (x0 + w * (fx + 0.028), y0 + h * 0.94)],
                   laces, 0.16)
    if mark:
        # Галочка на борту — длинная пологая дуга вдоль колодки.
        k.line([(x0 + w * 0.14, y0 + h * 0.30), (x0 + w * 0.40, y0 + h * 0.33),
                (x0 + w * 0.62, y0 + h * 0.48)], mark, 0.42)
    # Затенение: подошва в контакте с газоном, верх колодки ловит свет.
    k.shadow_rect(x0, y0, x1, y0 + h * 0.09, 0.66)
    k.shadow_rect(x0, y0 + h * 0.78, x1, y1, 1.08)
    k.shadow_rect(x0, y0 + h * 0.16, x0 + w * 0.10, y1, 0.86)


# ===========================================================================
#  Эмблемы: рисуем ФОРМОЙ, а не пикселями
# ===========================================================================
def crest_shield(k, cx, cy, r, outer, inner, accent):
    """Щит-эмблема на груди. Узнаётся силуэтом, а не деталями: на повторе
    она 20 пикселей, и всё, что мельче, всё равно превратится в кашу."""
    pts = [(cx - r, cy + r * 1.05), (cx + r, cy + r * 1.05),
           (cx + r, cy - r * 0.15), (cx + r * 0.55, cy - r * 0.85),
           (cx, cy - r * 1.15), (cx - r * 0.55, cy - r * 0.85),
           (cx - r, cy - r * 0.15)]
    k.poly(pts, outer)
    k.disc(cx, cy + r * 0.15, r * 0.52, inner)
    k.rect(cx - r * 0.62, cy + r * 0.02, cx + r * 0.62, cy + r * 0.24, accent)
    k.shadow_disc(cx + r * 0.25, cy - r * 0.9, r * 0.7, 0.90)


def swoosh(k, x, y, w_, color):
    """Галочка производителя. Настоящая — длинный хвост и короткая пятка."""
    h_ = w_ * 0.36
    pts = [(x, y), (x + w_ * 0.22, y - h_ * 0.42), (x + w_, y + h_ * 0.72),
           (x + w_ * 0.94, y + h_ * 0.86), (x + w_ * 0.30, y + h_ * 0.16),
           (x + w_ * 0.16, y + h_ * 0.28)]
    k.poly(pts, color)


def stripes3(k, z, color, fy0=0.845, back=False):
    """Три полосы по плечам (adidas). Идут ОТ ВОРОТА К ПЛЕЧУ по косой."""
    x0, y0, x1, y1 = z
    w, h = x1 - x0, y1 - y0
    for i in range(3):
        d = i * 0.052
        k.line([(x0 + w * (0.10 + d * 0.9), y0 + h * (fy0 - 0.02)),
                (x0 + w * (0.33 + d * 0.7), y0 + h * 0.995)], color, 0.30)
        k.line([(x0 + w * (0.90 - d * 0.9), y0 + h * (fy0 - 0.02)),
                (x0 + w * (0.67 - d * 0.7), y0 + h * 0.995)], color, 0.30)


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


# ===========================================================================
#  Комплекты
# ===========================================================================
C = {
    'empty': '#3f4044',
    'white': '#efeade',
    'whiteDim': '#d6d1c4',
    'seam': '#00000f',
    'bootBlack': '#191a1d',
    'bootSole': '#ddd8ca',
    'lace': '#c9c3b4',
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


def brazil_home():
    k = Kit(C['empty'])
    main, trim, shorts, sock = R['brYellow'], R['brGreen'], R['brBlue'], R['white']
    seam = shade(main, 0.62)
    MAIN_HOLE[0] = main

    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, main, seam, hem_band=trim, back=back)
        collar_band(k, z, trim)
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
    boot_zone(k, R['bootBlack'], R['bootSole'], mark=R['white'], laces=R['lace'])
    return k.finish()


def brazil_keeper():
    k = Kit(C['empty'])
    main, trim = R['gkGreen'], R['brYellow']
    seam = shade(main, 0.62)
    MAIN_HOLE[0] = main
    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, main, seam, back=back)
        collar_band(k, z, trim)
    collar_zone(k, trim)
    x0, y0, _, _ = Z_FRONT
    crest_shield(k, x0 + 9.0, y0 + 21.5, 2.6, trim, R['gkGreen'], R['white'])
    # Вратарский свитер эпохи: длинный рукав в цвет, накладки на локтях.
    sleeve_zone(k, main, cuff=trim)
    side_zone(k, main, seam)
    shorts_zone(k, shade(main, 0.86), trim=trim, waist=shade(main, 0.72))
    sock_zone(k, main, turn=trim)
    boot_zone(k, R['bootBlack'], R['bootSole'], mark=R['white'], laces=R['lace'])
    return k.finish()


def france_home():
    k = Kit(C['empty'])
    main, white, red = R['frBlue'], R['white'], R['frRed']
    seam = shade(main, 0.66)
    MAIN_HOLE[0] = main
    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, main, seam, back=back)
        # Грудная полоса Vitesse: белая нить, красное поле, белая нить.
        x0, y0, x1, y1 = z
        h = y1 - y0
        k.rect(x0, y0 + h * 0.435, x1, y0 + h * 0.455, white)
        k.rect(x0, y0 + h * 0.455, x1, y0 + h * 0.575, red)
        k.rect(x0, y0 + h * 0.575, x1, y0 + h * 0.595, white)
        stripes3(k, z, white, back=back)
        collar_band(k, z, white, inner=red)
    collar_zone(k, white, inner=red)
    x0, y0, _, _ = Z_FRONT
    cockerel(k, x0 + 8.6, y0 + 24.5, 2.1, white, red)
    k.rect(x0 + 19.6, y0 + 23.6, x0 + 24.0, y0 + 24.4, white)   # марка производителя
    sleeve_zone(k, main, cuff=white, stripes=white)
    side_zone(k, main, seam)
    shorts_zone(k, white, trim=main, waist=main, hem=shade(white, 0.80))
    sock_zone(k, red, turn=main, turn2=white)
    boot_zone(k, R['bootBlack'], R['bootSole'], mark=R['white'], laces=R['lace'])
    return k.finish()


def france_keeper():
    k = Kit(C['empty'])
    main, white = R['gkBlack'], R['white']
    seam = shade(main, 1.35)
    MAIN_HOLE[0] = main
    for z, back in ((Z_FRONT, False), (Z_BACK, True)):
        shirt_zone(k, z, main, seam, back=back)
        # Тонкие вертикальные нити — фактура свитера Бартеза.
        x0, y0, x1, y1 = z
        w, h = x1 - x0, y1 - y0
        for i in range(14):
            fx = (i + 0.5) / 14
            k.line([(x0 + w * fx, y0 + h * 0.06), (x0 + w * fx, y0 + h * 0.92)],
                   shade(main, 1.45), 0.14)
        collar_band(k, z, white)
    collar_zone(k, white)
    sleeve_zone(k, main, cuff=white)
    side_zone(k, main, seam)
    shorts_zone(k, main, trim=white, waist=shade(main, 1.30))
    sock_zone(k, main, turn=white)
    boot_zone(k, R['bootBlack'], R['bootSole'], mark=R['white'], laces=R['lace'])
    return k.finish()


def legends(main, trim, shorts, sock, sock_turn):
    """Публичный пак: те же приёмы 90-х, но без охраняемой атрибутики.
    Узнаётся ЦВЕТ и крой, а не знак."""
    def build():
        k = Kit(C['empty'])
        seam = shade(main, 0.66)
        MAIN_HOLE[0] = main
        for z, back in ((Z_FRONT, False), (Z_BACK, True)):
            shirt_zone(k, z, main, seam, hem_band=trim, back=back)
            collar_band(k, z, trim)
        collar_zone(k, trim)
        # Вместо эмблемы — простой геометрический знак клуба.
        x0, y0, _, _ = Z_FRONT
        crest_shield(k, x0 + 9.0, y0 + 21.5, 2.4, trim, shade(main, 0.80), trim)
        sleeve_zone(k, main, cuff=trim)
        side_zone(k, main, seam)
        shorts_zone(k, shorts, trim=trim, waist=shade(shorts, 0.86),
                    hem=shade(shorts, 0.80))
        sock_zone(k, sock, turn=sock_turn)
        boot_zone(k, R['bootBlack'], R['bootSole'], mark=R['white'], laces=R['lace'])
        return k.finish()
    return build


def main():
    os.makedirs(OUT, exist_ok=True)
    jobs = {
        'brazil-1998-home.png': brazil_home,
        'brazil-1998-gk.png': brazil_keeper,
        'france-1998-home.png': france_home,
        'france-1998-gk.png': france_keeper,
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
    for name, fn in jobs.items():
        im = fn()
        im.save(os.path.join(OUT, name), optimize=True)
        print(f'  {name}: {ATLAS}×{ATLAS}')
    print(f'Готово: {len(jobs)} атласов формы записаны в textures/kits/')


if __name__ == '__main__':
    main()
