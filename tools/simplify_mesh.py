# -*- coding: utf-8 -*-
"""Упрощение сетки для общего плана: стягиваем рёбра по квадратичной ошибке.

Новых точек не появляется, меняется только список треугольников, поэтому
веса, развёртка и маски ткани у оставшихся точек прежние. Копии одной точки
вдоль разреза атласа стягиваются вместе, и щель открыться не может: точка на
шве двигается только вдоль шва. Вместе с поверхностью следим за рисунком:
там, где развёртка сложена пополам, иначе пропадал лампас на шортах.
"""
import heapq

import numpy as np


def _components(tris, key):
    """Номер связной детали у каждого треугольника (по общим точкам)."""
    parent = {}
    def find(i):
        while parent.setdefault(i, i) != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for t in tris:
        a = find(key[t[0]])
        for v in t[1:]:
            parent[find(key[v])] = a
    return [find(key[t[0]]) for t in tris]


def simplify(points, weights, uv, key, tris, error, smallest=0., blend=.012, slide=3.5):
    """points — координаты в рабочей позе, weights — веса костей (N×K),
    uv — развёртка, key — общий номер у копий одной точки, tris — треугольники.
    error — допустимый отход поверхности в метрах, smallest — детали мельче
    этого размера убираем целиком, blend — во сколько метров оценивается
    полная смена кости, slide — во сколько раз дальше может съехать рисунок.
    Возвращает новый список треугольников."""
    points = np.asarray(points, float)
    uv = np.asarray(uv, float)
    tris = [tuple(int(i) for i in t) for t in tris]
    if smallest:
        group = _components(tris, key)
        box = {}
        for g, t in zip(group, tris):
            box.setdefault(g, []).extend(t)
        size = {g: np.linalg.norm(np.ptp(points[ids], axis=0)) for g, ids in box.items()}
        tris = [t for g, t in zip(group, tris) if size[g] >= smallest]

    place, bone = {}, {}
    for t in tris:
        for v in t:
            place.setdefault(key[v], points[v])
            bone.setdefault(key[v], weights[v])
    faces = dict(enumerate(tris))
    near = {}
    for f, t in faces.items():
        for v in t:
            near.setdefault(key[v], set()).add(f)

    quad = {k: np.zeros((4, 4)) for k in place}
    area = {k: 1e-12 for k in place}
    # Для рисунка то же самое в шести измерениях: точка, единица и её место
    # на атласе. Невязка — на сколько метров рисунок съезжает по поверхности.
    ink = {v: np.zeros((6, 6)) for t in tris for v in t}
    for t in tris:
        a, b, c = (place[key[v]] for v in t)
        n = np.cross(b-a, c-a)
        s = np.linalg.norm(n)
        if s < 1e-12:
            continue
        plane = np.append(n/s, -np.dot(n/s, a))
        q = np.outer(plane, plane)*s/6
        for v in t:
            quad[key[v]] += q
            area[key[v]] += s/6
        edges = np.array([b-a, c-a, n/s])
        for axis in (0, 1):
            fall = uv[list(t), axis]
            slope = np.linalg.solve(edges, [fall[1]-fall[0], fall[2]-fall[0], 0.])
            steep = np.linalg.norm(slope)
            if steep < 1e-3:
                continue        # одноцветная деталь, съезжать нечему
            row = np.zeros(6)
            row[:3], row[3], row[4+axis] = slope, fall[0]-slope @ a, -1.
            row /= steep*slide
            r = np.outer(row, row)*s/6
            for v in t:
                ink[v] += r

    def around(k):
        return {key[v] for f in near[k] for v in faces[f]} - {k}

    def cost(a, b):
        """Точка a переезжает в b."""
        p = np.append(place[b], 1.)
        q = quad[a]+quad[b]
        shift, slip = max(0., p @ q @ p), 0.
        for f in near[a] & near[b]:
            mine, to = (next(v for v in faces[f] if key[v] == k) for k in (a, b))
            r = np.append(p, uv[to])
            slip = max(slip, r @ (ink[mine]+ink[to]) @ r)
        return (shift+slip)/(area[a]+area[b])+(blend*np.abs(bone[a]-bone[b]).sum()/2)**2

    heap, stamp = [], {k: 0 for k in place}
    def offer(a, b):
        for u, v in ((a, b), (b, a)):
            c = cost(u, v)
            if c < error*error:
                heapq.heappush(heap, (c, u, v, stamp[u], stamp[v]))
    for k in place:
        for m in around(k):
            if k < m:
                offer(k, m)

    def allowed(a, b):
        gone = near[a] & near[b]
        swap, opposite = {}, set()
        for f in gone:
            mine = [v for v in faces[f] if key[v] == a]
            to = [v for v in faces[f] if key[v] == b]
            if swap.setdefault(mine[0], to[0]) != to[0]:
                return None
            opposite |= {key[v] for v in faces[f]} - {a, b}
        # Иначе поверхность сложится сама на себя.
        if around(a) & around(b) != opposite:
            return None
        for f in near[a]-gone:
            t = faces[f]
            i = next(i for i, v in enumerate(t) if key[v] == a)
            if t[i] not in swap:
                return None
            p, q = place[key[t[(i+1) % 3]]], place[key[t[(i+2) % 3]]]
            old, new = np.cross(p-place[a], q-place[a]), np.cross(p-place[b], q-place[b])
            size = np.linalg.norm(old)*np.linalg.norm(new)
            if size < 1e-16 or np.dot(old, new) < .35*size:
                return None
        return gone, swap

    while heap:
        c, a, b, sa, sb = heapq.heappop(heap)
        if stamp.get(a) != sa or stamp.get(b) != sb:
            continue
        plan = allowed(a, b)
        if plan is None:
            continue
        gone, swap = plan
        for f in gone:
            for v in faces.pop(f):
                near[key[v]].discard(f)
        for f in near.pop(a):
            faces[f] = tuple(swap.get(v, v) for v in faces[f])
            near[b].add(f)
        for v, w in swap.items():
            ink[w] += ink[v]
        quad[b] += quad.pop(a)
        area[b] += area.pop(a)
        del stamp[a]
        stamp[b] += 1
        for m in around(b):
            offer(b, m)
    return list(faces.values())
