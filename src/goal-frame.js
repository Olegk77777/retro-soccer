// Каркас с крепежом рисуется одним вызовом, тонкие оттяжки — вторым.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { addRim } from './rimlight.js';
import { paintLight } from './stadium-light.js';

export function buildGoalFrame(scene, dir, back) {
  const G = CONFIG.goal, r = G.postRadius, depth = G.depth;
  const line = CONFIG.field.length / 2, half = G.width / 2 + r, h = G.height + r;
  const point = (x, y, z) => new THREE.Vector3(dir * (line + x), y, z);
  const positions = [], normals = [], colors = [], indices = [], shadows = [], cords = [];

  // Кольца перпендикулярны оси трубы. У стойки и перекладины на усовом
  // стыке кольцо срезано одной плоскостью. Оба среза имеют одинаковые
  // вершины, но сохраняют свои нормали, как на сварном углу под эмалью.
  function tube(a, b, radius, paint, segments = 8, shape = null) {
    const axis = b.clone().sub(a).normalize();
    const u = Math.abs(axis.x) < .9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const v = new THREE.Vector3().crossVectors(axis, u).normalize();
    u.crossVectors(v, axis);
    const first = positions.length / 3;
    const base = new THREE.Color(paint);
    for (let i = 0; i < segments; i++) {
      const angle = i * Math.PI * 2 / segments;
      const n = u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(v, Math.sin(angle));
      for (const end of [a, b]) {
        const p = end.clone().addScaledVector(n, radius), color = base.clone();
        if (shape) shape(p, n, color, end === b);
        positions.push(p.x, p.y, p.z);
        normals.push(n.x, n.y, n.z);
        colors.push(color.r, color.g, color.b);
      }
      const j = first + i * 2, k = first + ((i + 1) % segments) * 2;
      indices.push(j, k, j+1, k, k+1, j+1);
    }
    // Торец крепежа обращён вдоль оси. На самой раме нет торцов.
    if (!shape) {
      const cap = positions.length / 3;
      for (let i = 0; i < segments; i++) {
        const j = (first + 2*i + 1)*3;
        positions.push(positions[j], positions[j+1], positions[j+2]);
        normals.push(axis.x, axis.y, axis.z);
        colors.push(base.r, base.g, base.b);
        if (i >= 2) indices.push(cap, cap+i-1, cap+i);
      }
    }
  }

  // У эмали есть запас до чистого белого, иначе четыре лампы ночью
  // выбеливают штангу целиком и у неё перестаёт читаться круглый профиль.
  const white = 0xd8dadb, enamel = 0xc7ccc7, zinc = 0x8c9593, steel = 0x535e61;
  // Снизу на белой краске виден рефлекс газона. Блик мачт, набегающую
  // тень крыши и свет факелов добавит общий материал стадиона.
  tube(point(0,h,-half), point(0,h,half), r, white, G.frameSegments, (p, n, color, right) => {
    p.z += (right ? 1 : -1) * r * n.y;
    color.multiplyScalar(.95 + .05 * n.y);
    if (n.y < 0) color.lerp(new THREE.Color(0xb5c1ac), -.24 * n.y);
  });
  for (const side of [-1, 1]) {
    const z = half * side;
    const foot = .15;
    tube(point(0,foot,z), point(0,h,z), r, white, G.frameSegments, (p, n, color, top) => {
      if (top) p.y += side * r * n.z;
      else color.multiplyScalar(.92);
    });
    tube(point(0,0,z), point(0,foot,z), r, white, G.frameSegments, (p, n, color, top) => {
      color.multiplyScalar(top ? .92 : .48 + .075 * Math.cos(8*n.z + 3*n.x));
    });
    tube(point(0,0,z), point(0,.018,z), r+.013, steel, G.frameSegments);
    tube(point(0,.018,z), point(0,.034,z), r+.006, zinc, G.frameSegments);
    // Обвод лежит на газоне. Выше него оба задних шва свободны.
    tube(point(r,.019,z), point(depth,.019,z), .019, enamel);
    tube(point(depth,.001,z), point(depth,.049,z), .028, zinc);

    // Мачта стоит за пределами хода полотна. Натяжной шнур идёт к
    // верхнему углу сети, где начинается её подвижная окантовка.
    const mast = y => point(depth+1.32, y, side*(half+.84));
    const tip = h + .18;
    const a0 = mast(0), a1 = mast(tip), eye = mast(tip-.045), corner = point(depth,h,z);
    tube(a0, mast(tip-.005), .031, zinc, 10);
    tube(a0, mast(.12), .041, steel);
    tube(mast(tip-.066), mast(tip-.024), .037, steel);
    tube(mast(tip-.012), a1, .034, enamel);
    cords.push(corner, eye);
    shadows.push({a0, a1, radius:.031}, {a0:corner, a1:eye, radius:.006});
  }
  tube(point(depth,.019,-half), point(depth,.019,half), .019, enamel);

  // Невысокие фиксаторы на тыльной стороне штанг и перекладины.
  function clip(y, z) {
    tube(point(r-.002,y,z), point(r+.012,y,z), .013, zinc, 6);
    tube(point(r+.012,y,z), point(r+.018,y,z), .016, enamel, 6);
  }
  for (const s of [-1, 1]) {
    for (let i=0; i<11; i++) clip((i+.5)*h/11, s*half);
  }
  for (let i=-16; i<=16; i++) clip(h, i*half/16.5);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const material = addRim(new THREE.MeshLambertMaterial({
    vertexColors:true, emissive:0x181917,
  }), CONFIG.atmosphere.rim.gearScale);
  material.userData.enamel=true;
  const frame = new THREE.Mesh(geometry, material);
  frame.name = 'goal-frame';
  scene.add(frame);

  // С эфирной камеры шнур тоньше пикселя. Непрозрачный цилиндр
  // распадается на пунктир, полупрозрачная линия читается и издали.
  const twine = new THREE.LineBasicMaterial({
    color:0xe4e2d8, transparent:true, opacity:.68, depthWrite:false,
  });
  twine.onBeforeCompile = paintLight;
  const guys = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(cords), twine);
  guys.frustumCulled = false;
  scene.add(guys);
  // Камера повтора и промежуточные кадры двигают только видимые вершины.
  // Концы шнуров и их тени читают эти же точки при любой скорости показа.
  back.alignCords = () => {
    const attr = guys.geometry.attributes.position;
    cords[0].fromArray(back.positions,3*(back.count-back.cols));
    cords[2].fromArray(back.positions,3*(back.count-1));
    for (const i of [0,2]) attr.setXYZ(i,cords[i].x,cords[i].y,cords[i].z);
    attr.needsUpdate = true;
  };
  return shadows;
}
