// Угол челюсти, ветвь под мочкой, шея и затылок.
//
// В GLB нижний ряд головы и верхний ряд шеи сходятся одной складкой от
// подбородка до затылка, в профиль голова читается маской на трубе. У живого
// человека край кости кончается под мочкой: дальше череп переходит в шею
// без складки, а сбоку от сосцевидного отростка к ярёмной ямке идёт мышца.
// Поэтому шея здесь — своя гладкая поверхность от ворота до черепа, челюсть
// лежит поверх неё, стык скруглён. Все опорные сечения измеряются по самой
// сетке до морфов, пересборка модели функции не мешает.

export const JAWLINE = {
  collar: 1.512,          // м, ниже этого сечения шея остаётся под воротником
  throat: 1.555,          // здесь меряется ось шеи
  waist: 1.566,           // самое узкое место шеи
  skull: [1.668, 1.648],  // где шея становится черепом: сбоку и на затылке
  neck: [.0055, .0062],   // м, прибавка к узкой шее сбоку и сзади
  angle: .0056,           // м, выступ угла челюсти
  ramus: .0026,           // м, задний край ветви под мочкой
  muscle: .0029,          // м, гребень косой мышцы шеи
  fillet: .0034,          // м, скругление стыка челюсти и шеи
  occiput: .010,          // м, полуширина сглаживания колец на затылке
};

const smooth = (lo, hi, x) => {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};
const bell = x => Math.exp(-x * x);
const mix = (a, b, t) => a + (b - a) * t;

// Развёртка радиуса кожи: строки по высоте, столбцы по углу от лица к
// затылку, среднее двух сторон.
const TURN = 120, STEP = .003, LOW = 1.494, ROWS = 98;

function unwrap(p, faces, axis) {
  const sum = new Float64Array(ROWS * (TURN + 1)), hits = new Uint16Array(sum.length), cut = [0, 0, 0, 0];
  for (let k = 0; k < faces.length; k += 3) {
    const a = faces[k] * 3, b = faces[k + 1] * 3, c = faces[k + 2] * 3;
    const top = Math.max(p[a + 1], p[b + 1], p[c + 1]), bottom = Math.min(p[a + 1], p[b + 1], p[c + 1]);
    const last = Math.min(ROWS - 1, Math.floor((top - LOW) / STEP));
    for (let row = Math.max(0, Math.ceil((bottom - LOW) / STEP)); row <= last; row++) {
      const y = LOW + row * STEP;
      let n = 0;
      for (let j = 0; j < 3; j++) {
        const s = faces[k + j] * 3, e = faces[k + (j + 1) % 3] * 3;
        const u = p[s + 1] - y, v = p[e + 1] - y;
        if ((u < 0) === (v < 0)) continue;
        const t = u / (u - v);
        const x = Math.abs(mix(p[s], p[e], t)), z = mix(p[s + 2], p[e + 2], t) - axis;
        cut[n++] = Math.atan2(x, z) * TURN / Math.PI;
        cut[n++] = Math.sqrt(x * x + z * z);
      }
      if (n < 4) continue;
      const back = cut[0] > cut[2] ? 2 : 0;
      const from = cut[back], to = cut[2 - back], r0 = cut[back + 1], r1 = cut[3 - back];
      for (let i = Math.ceil(from); i <= Math.min(TURN, to); i++) {
        sum[row * (TURN + 1) + i] += mix(r0, r1, to > from ? (i - from) / (to - from) : 0);
        hits[row * (TURN + 1) + i]++;
      }
    }
  }
  for (let i = 0; i < sum.length; i++) sum[i] = hits[i] ? sum[i] / hits[i] : NaN;
  // Пустая ячейка бывает на шве и за верхним рядом. Берём соседа в строке.
  for (let i = 0; i < sum.length; i++) if (Number.isNaN(sum[i])) {
    const start = i - i % (TURN + 1);
    for (let d = 1; d <= TURN && Number.isNaN(sum[i]); d++) {
      if (i - d >= start && !Number.isNaN(sum[i - d])) sum[i] = sum[i - d];
      else if (i + d <= start + TURN && !Number.isNaN(sum[i + d])) sum[i] = sum[i + d];
    }
  }
  return sum;
}

// Размытие развёртки. За лицом и затылком строка продолжается зеркально.
function soften(map, across, along) {
  const pass = (src, radius, at) => {
    if (!radius) return src;
    const out = new Float64Array(src.length), reach = Math.ceil(2 * radius), k = [];
    for (let d = -reach; d <= reach; d++) k.push(bell(d / radius));
    for (let row = 0; row < ROWS; row++) for (let i = 0; i <= TURN; i++) {
      let sum = 0, all = 0;
      for (let d = -reach; d <= reach; d++) {
        const v = src[at(row, i, d)];
        if (Number.isNaN(v)) continue;
        sum += v * k[d + reach]; all += k[d + reach];
      }
      out[row * (TURN + 1) + i] = sum / all;
    }
    return out;
  };
  const flat = pass(map, across, (row, i, d) => {
    const j = Math.abs(i + d);
    return row * (TURN + 1) + (j > TURN ? 2 * TURN - j : j);
  });
  return pass(flat, along, (row, i, d) => Math.max(0, Math.min(ROWS - 1, row + d)) * (TURN + 1) + i);
}

function sample(map, a, y) {
  const u = Math.max(0, Math.min(TURN - 1e-6, a * TURN / Math.PI)), v = Math.max(0, Math.min(ROWS - 1.001, (y - LOW) / STEP));
  const i = Math.floor(u), row = Math.floor(v), k = row * (TURN + 1) + i;
  return mix(mix(map[k], map[k + 1], u - i), mix(map[k + TURN + 1], map[k + TURN + 2], u - i), v - row);
}

// Плавный максимум: там, где поверхности равны, угол скругляется на k/4.
function union(a, b, k) {
  const h = Math.max(0, k - Math.abs(a - b)) / k;
  return Math.max(a, b) + h * h * k * .25;
}

// Кубический участок между двумя высотами с заданными наклонами.
function arc(y0, r0, s0, y1, r1, s1, y) {
  const h = y1 - y0, t = Math.max(0, Math.min(1, (y - y0) / h)), q = t * t, c = q * t;
  return r0 * (2 * c - 3 * q + 1) + h * s0 * (c - 2 * q + t) + r1 * (3 * q - 2 * c) + h * s1 * (c - q);
}

// Нормали кожи, общие для вершин в одной точке. Шов развёртки и стык лица с
// шеей разделены в файле, без сшивки по ним осталась бы видимая линия.
function twins(p, faces, n) {
  const same = new Map(), to = new Int32Array(n).fill(-1);
  for (const i of faces) if (to[i] < 0) {
    // Три координаты с шагом 5 мкм помещаются в одно целое без потерь.
    const key = ((Math.round(p[i * 3] * 2e5) + 65536) * 524288 + Math.round(p[i * 3 + 1] * 2e5)) * 131072 + Math.round(p[i * 3 + 2] * 2e5) + 65536;
    const first = same.get(key);
    if (first === undefined) same.set(key, i);
    to[i] = first ?? i;
  }
  return to;
}

function facing(p, faces, to) {
  const sum = new Float64Array(to.length * 3), out = new Float32Array(sum.length);
  for (let k = 0; k < faces.length; k += 3) {
    const a = faces[k] * 3, b = faces[k + 1] * 3, c = faces[k + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let j = 0; j < 3; j++) {
      const t = to[faces[k + j]] * 3;
      sum[t] += nx; sum[t + 1] += ny; sum[t + 2] += nz;
    }
  }
  for (let i = 0; i < to.length; i++) if (to[i] >= 0) {
    const t = to[i] * 3, l = Math.hypot(sum[t], sum[t + 1], sum[t + 2]) || 1;
    for (let j = 0; j < 3; j++) out[i * 3 + j] = sum[t + j] / l;
  }
  return out;
}

// Клетки сетки поделены по одной диагонали на обеих сторонах шеи. Там, где
// она идёт поперёк изгиба, силуэт рвётся пилой. Берём ту, что лежит дальше
// от оси: на выпуклой поверхности это и есть её настоящий контур.
function turnDiagonals(p, index, skin, axis, low, high) {
  const near = new Map(), done = new Uint8Array(index.length / 3), n = skin.length;
  const reach = (a, b) => Math.hypot(p[a * 3] + p[b * 3], p[a * 3 + 2] + p[b * 3 + 2] - 2 * axis);
  const len = (a, b) => Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]);
  const inside = i => skin[i] < 0 && p[i * 3 + 1] > low && p[i * 3 + 1] < high;
  for (let k = 0; k < index.length; k += 3) {
    if (!inside(index[k]) || !inside(index[k + 1]) || !inside(index[k + 2])) continue;
    const tri = [index[k], index[k + 1], index[k + 2]];
    for (let j = 0; j < 3; j++) {
      const a = tri[j], b = tri[(j + 1) % 3], c = tri[(j + 2) % 3], key = Math.min(a, b) * n + Math.max(a, b);
      const pair = near.get(key);
      if (!pair) { near.set(key, [k, c]); continue; }
      const [other, d] = pair;
      if (done[k / 3] || done[other / 3] || c === d) continue;
      // Общая сторона — диагональ клетки, если она длиннее всех соседних.
      if (len(a, b) < Math.max(len(a, c), len(b, c), len(a, d), len(b, d)) || reach(c, d) < reach(a, b) + 1e-6) continue;
      index[k] = a; index[k + 1] = d; index[k + 2] = c;
      index[other] = d; index[other + 1] = b; index[other + 2] = c;
      done[k / 3] = done[other / 3] = 1;
    }
  }
}

// Кожа лица и шеи без ушей, ресниц и полости рта. Ось — посередине между
// горлом и затылком.
function hide(geo) {
  const {position, uv1} = geo.attributes, index = geo.index.array, p = position.array, n = position.count;
  const skin = new Int8Array(n), faces = [];
  for (let i = 0; i < n; i++) {
    const tag = uv1.getX(i);
    skin[i] = tag < 0 ? -1 : tag > 8 && tag < 12 ? 1 : 0;
  }
  for (let k = 0; k < index.length; k += 3)
    if (skin[index[k]] && skin[index[k + 1]] && skin[index[k + 2]]) faces.push(index[k], index[k + 1], index[k + 2]);
  let front = -1, back = 1;
  for (let i = 0; i < n; i++) if (skin[i] && Math.abs(p[i * 3 + 1] - JAWLINE.throat) < .003) {
    front = Math.max(front, p[i * 3 + 2]); back = Math.min(back, p[i * 3 + 2]);
  }
  return {skin, faces, axis: (front + back) / 2};
}

/** Развёртка радиуса готовой головы. По ней skin-light.js считает тени носа и подбородка. */
export function skinMap(geo) {
  const {faces, axis} = hide(geo);
  return {map: unwrap(geo.attributes.position.array, faces, axis), axis, cols: TURN, rows: ROWS, low: LOW, step: STEP};
}

/**
 * Меняет position, normal, color и index головы на месте, возвращает прежние
 * координаты: по ним стенд GNM узнаёт сетку. Вызывать до морфов.
 */
export function carveJaw(geo) {
  const {position, normal, color} = geo.attributes, index = geo.index.array;
  const p = position.array, n = position.count, J = JAWLINE, [side, rear] = J.skull;
  const {skin, faces, axis} = hide(geo);
  const map = unwrap(p, faces, axis), calm = soften(map, 5, 1.5), round = soften(map, 0, J.occiput / STEP);
  const slope = (a, y) => (sample(calm, a, y + .006) - sample(calm, a, y - .006)) / .012;

  // Нижний край челюсти на каждом направлении.
  const edge = new Float64Array(TURN + 1).fill(9);
  for (let i = 0; i < n; i++) if (skin[i] > 0) {
    const k = Math.round(Math.atan2(Math.abs(p[i * 3]), p[i * 3 + 2] - axis) * TURN / Math.PI);
    edge[k] = Math.min(edge[k], p[i * 3 + 1]);
  }
  for (let k = 1; k <= TURN; k++) if (edge[k] > 8) edge[k] = edge[k - 1];
  const rim = a => {
    const u = Math.min(TURN - 1e-6, a * TURN / Math.PI), i = Math.floor(u);
    return mix(edge[i], edge[i + 1], u - i);
  };

  // Поверхность шеи без челюсти.
  function neck(a, y) {
    const far = smooth(1.95, 2.75, a), top = mix(side, rear, far);
    const wide = sample(calm, a, J.waist) + mix(J.neck[0], J.neck[1], smooth(1.7, 2.7, a)) * smooth(.62, 1.35, a);
    // Под челюстью шея уходит вверх внутрь головы, за ветвью выходит к черепу.
    const open = smooth(1.36, 1.86, a);
    let r = y < J.waist
      ? arc(J.collar, sample(calm, a, J.collar), slope(a, J.collar), J.waist, wide, 0, y)
      : arc(J.waist, wide, 0, top, mix(wide - .0045, sample(calm, a, top), open), open * slope(a, top), y);
    // Книзу шея расходится к трапеции, а не сужается перед воротником.
    r += .0021 * bell((y - 1.548) / .016) * smooth(.95, 1.45, a);
    // Косая мышца от сосцевидного отростка к ярёмной ямке, перед ней ложбина.
    const line = .28 + 1.50 * smooth(1.478, 1.632, y);
    const run = smooth(1.524, 1.550, y) * (1 - smooth(1.612, 1.652, y));
    r += run * (J.muscle * bell((a - line) / .19) - .0012 * bell((a - line + .36) / .17) - .0010 * bell((a - line - .37) / .2));
    // Трапеция держит затылок двумя столбами с неглубокой бороздой между ними.
    const nape = smooth(1.522, 1.556, y) * (1 - smooth(1.606, 1.648, y));
    r += nape * (.0019 * bell((a - 2.5) / .34) - .0010 * bell((a - Math.PI) / .2));
    // За ветвью у мочки остаётся ямка.
    return r - .0026 * bell((a - 1.66 - (y - 1.62) * 2.4) / .15) * smooth(1.594, 1.614, y) * (1 - smooth(1.636, 1.656, y));
  }

  const before = p.slice(), to = twins(p, faces, n), old = facing(p, faces, to);
  for (let i = 0; i < n; i++) if (skin[i]) {
    const j = i * 3, x = before[j], sign = Math.sign(x);
    let y = before[j + 1];
    if (y < J.collar || y > 1.772) continue;
    const z = before[j + 2] - axis, a = Math.atan2(Math.abs(x), z), far = smooth(1.95, 2.75, a);
    let r = Math.hypot(x, z);
    // Опорные кольца черепа видны на бритом затылке поперечной гранью.
    r += (sample(round, a, y) - sample(map, a, y)) * smooth(1.75, 2.3, a) * smooth(1.650, 1.664, y) * (1 - smooth(1.750, 1.772, y));
    if (y < side + .004) {
      // Край от подбородка до угла идёт почти прямой наклонной линией.
      const below = y - rim(a);
      const near = below > 0 ? 1 - smooth(0, .032, below) : 1 - smooth(0, .030, -below);
      y += near * (-.0052 * bell((a - .60) / .27) - .0016 * bell((a - .95) / .22) + .0032 * bell((a - 1.44) / .22));
      // Угол челюсти и задний край ветви.
      r += J.angle * bell((a - 1.40) / .23) * bell((y - 1.609) / .0175);
      r += J.ramus * bell((a - 1.47) / .16) * bell((y - 1.634) / .019);
      const tube = neck(a, y), top = mix(side, rear, far);
      const fill = mix(union(r, tube, J.fillet), tube, smooth(1.64, 1.98, a));
      // Горло и кадык оставляем. Воротник спереди прилегает к шее, там
      // прибавка начинается выше и дальше от середины.
      const lap = .34 * (1 - smooth(1.534, 1.562, y));
      const zone = smooth(.62 + lap, 1.02 + lap, a) * smooth(J.collar, J.collar + .012, y) * (1 - smooth(top - .006, top + .003, y));
      r = mix(r, fill, zone);
      // Запечённая в вершинах тень складки уходит вместе с ней.
      const clear = zone * smooth(1.40, 1.76, a);
      if (color && clear) for (let k = 0; k < 3; k++) {
        const v = color.getComponent(i, k);
        color.setComponent(i, k, mix(v, Math.max(.95, v), clear));
      }
    }
    p[j] = sign * r * Math.sin(a); p[j + 1] = y; p[j + 2] = axis + r * Math.cos(a);
  }
  // Поправку добавляем к нормалям модели, а не считаем их заново. Там, где
  // сетка стоит на месте, остаётся прежнее сглаживание.
  const fresh = facing(p, faces, to), v = normal.array;
  for (let j = 0; j < n * 3; j += 3) {
    const x = fresh[j] - old[j], y = fresh[j + 1] - old[j + 1], z = fresh[j + 2] - old[j + 2];
    if (!x && !y && !z) continue;
    const a = v[j] + x, b = v[j + 1] + y, c = v[j + 2] + z, l = Math.hypot(a, b, c) || 1;
    v[j] = a / l; v[j + 1] = b / l; v[j + 2] = c / l;
  }
  turnDiagonals(p, index, skin, axis, J.collar - .01, side);
  geo.boundingBox = geo.boundingSphere = null;
  return before;
}
