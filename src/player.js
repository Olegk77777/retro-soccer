import { prepare } from './warmup.js';
// Игрок: модель из Blender (models/player.glb, риг Mixamo, 34 клипа и процедурная работа суставов).
// Пока glb грузится (или если не загрузился) — капсула-заглушка, геймплей тот же.

import { matchRandom, sequence } from './match-random.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';
import { drive, closePace, cutAround, atBoot, playTouch, pressMove, reachFor, rollPush, room, setForTurn, sprintCut, sprintTouchIn, turnShare, turnStep, wideOf } from './ground.js';
import { CONFIG } from './config.js';
import { buildDerivedClips } from './anim.js';
import { buildHeadMorphs, chooseHead } from './headshape.js';
import { NEUTRAL, shotError, shotPrice, passSkill, execution } from './skills.js';
import { Fitness } from './fitness.js';
import { shotFlight } from './fixture.js';
import { slipPass } from './ai/tactics.js';
import { airPoint, airRead, firstTimePoint, approaching, cushion, shapeReceive, advanceReceive } from './air-receive.js';
import { gatherBall, guideMove } from './moves.js';
import { chipArc } from './chip.js';
import { shotLaunch } from './free-kick.js';
import { airStep, dipTo } from './ball-air.js';
import { Footwork } from './footwork.js';
import { impact,fallTimes,slideContact } from './fall.js';
import { canSlip } from './player-grip.js';
import { fallPose,fallSupport } from './fall-motion.js';
import { raiseArms } from './celebration.js';
import { playerGesture, spotReady, shoulderPose, centreReady, appeal } from './gestures.js';
import { askChallenge, challengeStep } from './challenge.js';
import { applyHeadShape } from './headshape.js';
import { PoseBlend, blendTime } from './pose.js';
import { faceTexture } from './face.js';
import { HairRig } from './hair.js';
import { attachGloves } from './gloves.js';
import { kitTextureWithNumber, copyShortsPanel, paintBoot } from './kitnum.js';
import { bakeClothMask, makeClothMaterial, updateCloth } from './cloth.js';
import { kitGeometry, skinGeometry, prepareBody, chooseBody } from './sleeves.js';
import { leanClips,setShoulders } from './physique.js';
import { addRim } from './rimlight.js';
import { bodyLight } from './body-light.js';
import { highPass,boxCross,swipeCone,runOnPass } from './ai/high-pass.js';
import { predictLanding, pursuitBall, passPower, meetGround } from './ai/steering.js';
import { crowdJeer, ballKick, ballTouch, shoulderSound, turfBrush } from './sfx.js';

// Один .glb на всех: грузится единожды, каждый игрок получает клон со скелетом.
// Исходные материалы НЕ трогаем — каждый клон собирает свои (цвет команды).
// Сразу после загрузки достраиваем производные шаговые клипы (ходьба, спринт)
// и меряем длину шага каждого — см. src/anim.js. Делается один раз на общий
// gltf, до первого клона, поэтому все игроки получают готовый набор.
let modelPromise = null;
function loadPlayerModel() {
  if (!modelPromise) {
    modelPromise = new GLTFLoader().loadAsync('./models/player.glb?v=arena164')
      .then(prepareBody)
      .then(leanClips)
      // Морфы формы черепа строятся ОДИН раз на общий gltf и ДО клонов:
      // атрибуты живут в геометрии (одни на всех), а веса — в меше, и
      // Mesh.copy копирует их только если они уже есть у источника.
      .then((gltf) => prepare(()=>buildDerivedClips(gltf)))
      .then((gltf) => prepare(()=>buildHeadMorphs(gltf)));
  }
  return modelPromise;
}

// Конкретная форма команды приходит путём к PNG из team.json.
// Старые JSON без kits продолжают работать: встроенный красный атлас
// перекрашивается в kitColor, как раньше.
const kitTexCache = new Map();
function setupKitTexture(tex) {
  tex.flipY = false; // glTF-развёртка хранится без переворота
  // Те же правила фильтрации, что у атласа с номером (src/kitnum.js): сюда
  // попадают только арбитры и команды без состава, и без мипов их форма
  // мерцала на каждом шаге ровно так же, как раньше мерцал номер.
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getKitTexture(gltf, texturePath, colorHex, look) {
  // На передней части левой штанины отдельная панель, она нужна и
  // арбитрам без номера. Холст с одинаковыми данными берётся из кэша.
  if (texturePath) return kitTextureWithNumber(texturePath, look);
  if (!colorHex) return null;
  const key = `color:${colorHex}`;
  if (kitTexCache.has(key)) return kitTexCache.get(key);
  let srcMap = null;
  gltf.scene.traverse((o) => {
    if (o.isMesh && o.material && o.material.name === 'kit' && o.material.map) {
      srcMap = o.material.map;
    }
  });
  if (!srcMap || !srcMap.image) return null;
  const img = srcMap.image;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  const id = ctx.getImageData(0, 0, c.width, c.height);
  // Цвет берём напрямую из hex в sRGB-байты (THREE.Color здесь нельзя:
  // он конвертирует в linear, и на canvas цвет вышел бы темнее задуманного)
  const n = parseInt(colorHex.replace('#', ''), 16);
  const cr = (n >> 16) & 255;
  const cg = (n >> 8) & 255;
  const cb = n & 255;
  const d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    if (mx - mn > 30) { // насыщенный пиксель = «цвет команды»
      const v = mx / 255; // яркость исходника сохраняет светотень атласа
      d[i] = cr * v;
      d[i + 1] = cg * v;
      d[i + 2] = cb * v;
    }
  }
  ctx.putImageData(id, 0, 0);
  paintBoot(ctx, look?.number);
  copyShortsPanel(ctx);
  const tex = setupKitTexture(new THREE.CanvasTexture(c));
  kitTexCache.set(key, tex);
  return tex;
}

// Геометрия и движение волос подключаются через src/hair.js.
// У команды общая модель, стрижку, укладку и цвет задаёт состав.

// Временные вектора для handsWorldPoint — без аллокаций в кадре
const _handA = new THREE.Vector3();
const _handB = new THREE.Vector3();
// …и для замера высоты таза в стойке (пивот ласточки) и точек удара соперников
const _tmpHip = new THREE.Vector3();
const _rivalPt = new THREE.Vector3();
// Остаток ручного силуэта падения — общий объект, чтобы не сорить в кадре
const _fallSil = { tilt: 0, lift: 0 };

// Временные для слоя «живой корпус» (updatePose) — тоже без аллокаций
const _poseEuler = new THREE.Euler();
const _poseQuat = new THREE.Quaternion();

// Временные для слоя «корпус в ударе» (setStrikeLean / _updateStrikeLean)
const _leanEuler = new THREE.Euler();
const _leanQuat = new THREE.Quaternion();
const _leanAxis = new THREE.Vector3();
const _leanParent = new THREE.Quaternion();

// Какой ногой бьёт КЛИП. Имя клипа про ногу говорит честно, имя стиля
// («volley») не говорит ничего — на этом уже один раз погорела точка удара
// (см. `_pointBone`). Нужна там, где клип выбирается не по ноге, а по высоте
// мяча: в замыкании.
const CLIP_FOOT = {
  kick: 'L', knee_l: 'L',
  kick_run_l: 'L', penalty_l: 'L', volley_drive_l: 'L',
  kick_r: 'R', kick_run: 'R', penalty: 'R', volley_drive: 'R',
  knee_r: 'R', bicycle: 'R',
};

// Стрелка, которой целились в момент удара. С нетронутым стиком держать нечего:
// первое же движение после удара уже докручивает мяч.
function heldAim({ move }) {
  return Math.hypot(move.x, move.z) > CONFIG.player.approach.intentDeadZone ? { x: move.x, z: move.z } : null;
}

// Плавная ступенька 0→1 с НУЛЕВОЙ производной на обоих концах. Огибающая позы
// обязана быть именно такой: линейный подъём даёт излом скорости на старте и в
// вершине, а стенд рывка (tools/anim-rig.js → runJerk) ловит ровно изломы.
function _smooth01(x) {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
}


// Куда игроки смотрят головой. Мяч — один на всех, и его вектор позиции живой
// (мутируется на месте), поэтому достаточно отдать его СЮДА один раз при сборке
// матча — дальше слой взгляда читает его сам, без прокидывания через сигнатуры.
let _lookTarget = null;
export function setLookTarget(pos) { _lookTarget = pos; }

// Какие клипы играются один раз (удары, падения), остальные — циклы.
// `fallen` тут не было — и это был не стилевой недосмотр, а баг: клип падения
// оставался зациклённым, событие finished не приходило НИКОГДА, поэтому
// this.oneShot у сбитого игрока не сбрасывался до следующего удара. Всё это
// время выбор шагового клипа был заблокирован, и человек бегал по полю в позе
// падения — ровно то самое «полупарализованные».
//
// `kick_r` наступил на те же грабли: клип добавили в модель и в таблицы ударов
// 26.07, а СЮДА вписать забыли — и правоногий пас (то есть большинство пасов)
// уходил в вечный цикл. Подробности и замер — в комментарии к playOneShot.
const ONE_SHOT = new Set([
  'fallen', 'trip_other', 'fallen_other', 'getup_other',
  'kick', 'kick_r', 'kick_run', 'penalty', 'header', 'tackle', 'trip', 'getup',
  'throwin', 'receive', 'gk_catch', 'gk_dive', 'gk_dive_r', 'gk_block',
  'gk_miss', 'gk_dropkick', 'gk_throw', 'gk_scoop', 'gk_pass',
  // Добавлены 28.07.2026 вместе с пересборкой модели
  'bicycle', 'knee_l', 'knee_r', 'header2', 'tackle2', 'gk_catch_hi',
  // Зеркальные силовые удары левой (src/mirror.js)
  'kick_run_l', 'penalty_l', 'volley_drive_l',
]);

// Клипы, у которых СВОЙ ход таза по горизонтали спорит с движением игры.
// Все вратарские падения: Mixamo рисует их с настоящим полётом тела на
// 1.7–1.9 м (после детренда), а перемещение у нас считает физика. См. lockRootXZ.
// Сюда же 28.07.2026 добавлены ПОЛЕВЫЕ клипы: замер остаточного хода таза внутри
// самих клипов дал `trip` 0.98 м, `penalty` 0.50, `getup` 0.32, `tackle` 0.26 —
// а перемещение считает физика. Фигура уезжала от собственной тени и капсулы.
// Удар через себя `bicycle` тоже: он несёт настоящий полёт тела.
const ROOT_LOCKED = new Set([
  'gk_dive', 'gk_dive_r', 'gk_block', 'gk_catch', 'gk_miss', 'gk_catch_hi',
  'trip_other', 'fallen_other', 'getup_other',
  'trip', 'fallen', 'getup', 'tackle', 'tackle2', 'penalty', 'bicycle',
  'gk_dropkick', 'volley_drive',
  // Зеркала наследуют ход таза оригинала — значит и запрет на него
  'penalty_l', 'volley_drive_l',
]);

export class Player {
  // У стартового состава и скамейки один источник формы, номера и внешности.
  static inKit(scene,data,look,keeper) {
    const p=new Player(scene,{
      kitColor:keeper ? data.colors.gk : data.colors.primary,
      kitTexture:keeper ? data.kits?.goalkeeper : data.kits?.home,
      look,
    });
    p.isKeeper=keeper;
    if(look) {
      p.name=look.name;
      p.number=look.number;
    }
    return p;
  }

  // opts.kitTexture — путь к PNG-атласу; kitColor — цвет старого фолбэка/капсулы.
  // Команду, роль и isKeeper проставляет Team (src/ai/team.js).
  constructor(scene, opts = {}) {
    const P = CONFIG.player;
    this.kitColor = opts.kitColor || null;
    this.sleeve = { value: 0 };
    this.kitTexture = opts.kitTexture || null;
    // Внешность из JSON состава: рост, телосложение, тон кожи, причёска.
    // Так Роберто Карлос ниже и коренастее Блана без единой новой модели.
    this.look = opts.look || null;
    this.group = new THREE.Group();

    // Emissive-подсветка, чтобы фигура читалась на тёмном вечернем поле
    const capCol = new THREE.Color(this.kitColor || '#d84a3c');
    this.body = new THREE.Mesh(
      new THREE.CapsuleGeometry(P.radius, P.height - P.radius * 2, 4, 8),
      new THREE.MeshLambertMaterial({
        color: capCol,
        emissive: capCol.clone().multiplyScalar(0.4),
      }),
    );
    this.body.position.y = P.height / 2;
    this.group.add(this.body);

    // «Носок бутсы» — тёмная метка, чтобы читалось, куда игрок смотрит
    this.nose = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.12, 0.34),
      new THREE.MeshLambertMaterial({ color: 0x6e1c15 }),
    );
    this.nose.position.set(0, 0.1, P.radius + 0.12);
    this.group.add(this.nose);

    // Тень не одна: на ночном стадионе четыре мачты дают веер теней.
    // Рисует их общий менеджер (src/atmosphere.js) одним draw call, а нам
    // достаётся «якорь» — пустышка, у которой мы двигаем только позицию.
    // Если сцена без менеджера (отладочный стенд) — падаем на старый кружок.
    const shadows = scene.userData && scene.userData.shadows;
    this.shadow = shadows
      ? shadows.create(P.height * P.modelScale)
      : new THREE.Mesh(
        new THREE.CircleGeometry(P.radius * 1.25, 12),
        new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }),
      );
    this.shadow.rotation.x = shadows ? 0 : -Math.PI / 2;
    this.shadow.position.y = 0.02;

    this.vel = new THREE.Vector3();
    this.wish = { x: 0, z: 0 };  // м/с, скорость, к которой игрок сейчас стремится
    this.fitness = new Fitness();
    this.ability = NEUTRAL;
    this.rot = 0;            // угол поворота (0 = смотрит в +Z)
    this.hasBall = false;
    this.controlling = false; // гистерезис дриблинга: подобрал вплотную — ведёт до keepRadius
    this.pendingStrike = null; // буфер «удара с хода»: событие ждёт входа мяча в зону ноги
    this.strikeContactLock = false; // замах на спринте: ноги держат контакт, стрелки целятся
    this.chargeRun = false;  // замах начат на бегу — бег продолжается (удар подъёмом)
    this.lastStrikeStyle = null; // для отладки/баланса: каким ударом бил последний раз
    this.lastKick = null;    // { foot: 'L'|'R', contact: 'inside'|'outside' } — нога и часть стопы
    this.dribbleTouchCd = 0; // пауза между толчками мяча на спринте
    this.dribbleDir = null;  // курс ведения (обновляется в момент касания)
    this.ballApproach = null; // обязательство добежать до следующего касания
    this.cutT = 0;           // с резкого ухода после подрезки на рывке
    this.stickIdle = 0;      // с стика в центре
    this.sprintBoost = 0;    // инерция спринта: 1 = полный темп, спадает плавно
    this.jumpT = 0;          // остаток прыжка под удар головой (визуальная дуга)
    this.jumpHeight = null;  // высота текущего прыжка (от силы нажатия); null = дефолт
    this.diveT = 0;          // бросок корпусом (ласточка): время полёта
    this.diveDir = null;     // направление броска
    this.downT = 0;          // лежим после броска + подъём (getup)
    this._gotUp = false;     // клип подъёма уже запущен
    this.challengeCd = 0;    // откат между навалами корпусом
    this.feint = null;       // идущий финт (см. tryFeint/updateFeint)
    this.feintCd = 0;        // откат между финтами
    this.kickCooldown = 0;
    this.ownEpisodeT = 0;    // сек «эпизода владения»: недавно касался мяча (см. update)
    this.bobT = 0;
    // Порядок эйлера YXZ: сначала разворот (Y), потом наклон ласточки (X)
    // — наклон идёт вперёд по взгляду, а не вокруг мировой оси
    this.group.rotation.order = 'YXZ';

    // --- Анимации (заполнится после загрузки glb) ---
    this.model = null;
    this.mixer = null;
    this.actions = {};
    this.currentAction = null;
    this.currentName = null;
    this.oneShot = null;     // играющий сейчас одноразовый клип
    this.aerialStrike = null; // замыкание в одно касание: замах играет, мяч
                              // подлетает, перенаправляется в момент контакта
    // Проглотить событие ОТПУСКАНИЯ кнопки после того, как замах уже начался
    // по её УДЕРЖАНИЮ: иначе за замыканием вылетал бы второй удар/пас.
    // Набор по видам: заявку на замыкание подаёт любая боевая кнопка.
    this._eatEdge = { shot: false, pass: false, through: false };
    this.shotSpent = false; // это удержание УДАРА уже отправило мяч с лёта

    this.modelReady = loadPlayerModel()
      .then(async gltf=>{
        const face=await prepare(()=>faceTexture(this.look || {}));
        return prepare(()=>this.attachModel(gltf,face));
      })
      .catch((e) => console.error('Модель игрока не загрузилась, остаёмся на капсуле:', e));

    scene.add(this.group);
    this.shadow.player = this;
    scene.add(this.shadow);
    this.reset();
  }

  attachModel(gltf,faceTex=faceTexture(this.look || {})) {
    const P = CONFIG.player;
    this.model = cloneSkeleton(gltf.scene);
    // Рост и телосложение — из JSON состава. Модель одна на всех, разными
    // фигуры делают пропорции: вертикаль = рост, горизонталь = сложение.
    const L = this.look;
    const tall = L && L.height ? L.height / P.baseHeightCm : 1;
    const wide = L && L.build ? L.build : 1;
    // Рост нужен ещё и приёму: по нему масштабируются пороги «стопа / бедро /
    // грудь / голова», иначе у высокого игрока грудь оказывалась бы там, где
    // у низкого голова (см. bodyContactPoint)
    this.tall = tall;
    // Габариты скелета определяют дальность удара коленом и точку
    // выпуска мяча при ауте. Подгоняем только объём тела на костях.
    const fit=this.isKeeper ? 1 : (.952 + .53*(wide-1))/wide;
    this.model.scale.set(
      P.modelScale * tall * wide,
      P.modelScale * tall,      // ноги в origin — растём вверх, не в землю
      P.modelScale * tall * wide,
    );
    setShoulders(this.model,tall,wide);

    // Материалы — свои у каждого клона: форма перекрашена в цвет команды.
    // На планшете оставляем быстрый Lambert. Микрорельеф кожи и ткани
    // подключается вблизи поверх общего мягкого освещения.
    // Самосвечение — «пол яркости» на вечернем поле, но он же и потолок
    // светотени: разница между освещённой и теневой стороной не может его
    // превысить. Оба числа теперь в ЛИНЕЙНОЙ шкале и в CONFIG.player.emissive
    // (раньше форма стояла на 0x737373 ≈ 0.17 после перевода из sRGB, а кожа
    // на явном 0.45 — две разные шкалы в соседних ветках).
    const EM = CONFIG.player.emissive;
    const R = CONFIG.atmosphere.rim;
    const kitTex = getKitTexture(gltf, this.kitTexture, this.kitColor, L);
    const contact = bodyLight();
    this.model.traverse((o) => {
      if (!o.isMesh) return;
      // Скелет двигает вершины мимо исходной рамки объекта — отсечение по ней врёт
      o.frustumCulled = false;
      // Для порядка рисования three.js всё равно хочет знать границы тела и
      // на первом кадре прогнал бы все вершины через кости. Даём готовые.
      if(o.isSkinnedMesh) o.boundingSphere=new THREE.Sphere(new THREE.Vector3(0,.95,0),1.4);
      // Форма, кожа и голова висят на одних костях. Одного скелета хватает
      // на троих, иначе одна и та же поза уходила на видеокарту трижды.
      if(o.isSkinnedMesh) {
        const s=this._skeleton??=o.skeleton;
        if(s!==o.skeleton && s.bones.every((b,i)=>b===o.skeleton.bones[i] && s.boneInverses[i].equals(o.skeleton.boneInverses[i])))
          o.skeleton=s;
      }
      const src = o.material;
      let mat;
      if (src.name === 'head') {
        this.faceMesh = o;
        this.restFace = faceTex;
        // Общая основа кожи и личная карта лица подключаются в face.js.
        // Шея и челюсть — единая поверхность. У лица и рук общий
        // базовый тон и нижний предел яркости при переходе в тень.
        mat = new THREE.MeshLambertMaterial({ map: faceTex, emissiveMap: faceTex });
        mat.userData.gaze=new THREE.Vector3();
        mat.userData.expression=new THREE.Vector3();
        mat.userData.action=new THREE.Vector4(0,0,0,0);
        mat.userData.muscles=new THREE.Vector4(0,0,0,0);
        mat.userData.shapes={value:99};
        mat.emissive.setScalar(EM.skin);
      } else if (src.name === 'kit' && kitTex) {
        mat = new THREE.MeshLambertMaterial({ map: kitTex, emissiveMap: kitTex });
        mat.emissive.setScalar(EM.kit);
      } else if (src.map) {
        mat = new THREE.MeshLambertMaterial({ map: src.map, emissiveMap: src.map });
        mat.emissive.setScalar(EM.kit);
      } else {
        mat = new THREE.MeshLambertMaterial({
          color: src.color.clone(),
          emissive: src.color.clone().multiplyScalar(EM.skin),
        });
        // Тон кожи из состава: смуглые бразильцы и бледные европейцы в одном
        // кадре — это половина узнаваемости фигурок на PS1. Текстура лица
        // рисуется от этого же числа, поэтому лицо и руки совпадают по тону.
        if (L && L.skin && src.name === 'skin') {
          mat.color.copy(faceTex.userData.complexion);
          mat.emissive.copy(mat.color).multiplyScalar(EM.skin);
        }
      }
      // В GLB записаны только локальные тени в складках и на стыках.
      mat.vertexColors = o.geometry.hasAttribute('color');
      mat.userData.fit=fit;
      mat.name = src.name; // имена kit/skin/head нужны для перекраски из JSON
      if(src.name==='skin') {
        mat.userData.contact=contact;
        mat.userData.sleeve=this.sleeve;
        mat.userData.grip=new THREE.Vector2();
        this.skinMesh=o;
        o.geometry=skinGeometry(o.geometry,this.sleeve.value);
      }
      if (src.name === 'kit') {
        // Футболка и шорты. Маска свободной ткани лежит во ВТОРОМ слое UV,
        // запечённом в Blender (tools/build-player-mesh.py). Геометрия у всех
        // 22 клонов ОДНА — SkeletonUtils.clone делит её по ссылке, — поэтому
        // маску достаточно прочитать один раз, а не на каждого игрока.
        bakeClothMask(o.geometry);
        // Контровик форме достаётся ВНУТРИ патча ткани: onBeforeCompile у
        // материала ровно один, и второе присваивание молча выключило бы ветер.
        mat.userData.contact=contact;
        mat.userData.sleeve=this.sleeve;
        this.cloth = makeClothMaterial(mat);
        // Запасной выходит к бровке до назначения игрового места.
        // Рисунок принадлежит его футболке и не зависит от смены ворот.
        const club=this.team && this.team.match?.teams?.[1]===this.team ? 29 : 0;
        mat.userData.mud.z+=(club+(Number(L?.number)||0))*.17319;
        this.kitMesh = o;
        o.geometry=kitGeometry(o.geometry,this.sleeve.value);
      } else {
        // Кожа, голова, бутсы, гетры — свободный слот, вешаем ссылкой.
        addRim(mat, src.name === 'skin' || src.name === 'head' ? R.skinScale : 1);
      }
      o.material = mat;
    });

    // Личная форма черепа. Возвращает множители, во столько раз череп
    // раздался по осям кости головы, — их ОБЯЗАНА взять шапка волос, иначе
    // расширенный череп проткнёт её насквозь (зазор у линии роста волос у
    // стрижки `thin` всего 1.2 мм).
    const headScale = applyHeadShape(this.model, L, fit);

    this.group.add(this.model);
    // Причёску и перчатки сажаем ПОСЛЕ подключения модели: если тут что-то
    // сломается, игрок останется с моделью и анимациями, а не свалится на капсулу
    this.attachHair(headScale);
    this.portraitReady=Promise.all([faceTex.userData.surface.ready,this.hair?.textureReady])
      .then(([ok])=>ok);
    this.attachGloves();
    // Судьи и запасные тоже носят форму. Подробную сетку включит
    // камера матча, повтора или портрета, когда покажет игрока вблизи.
    chooseBody(this.kitMesh,Infinity);
    chooseBody(this.skinMesh,Infinity);
    chooseHead(this.faceMesh,Infinity);
    this.hair?.render(Infinity);
    this.body.visible = false;   // капсула была фолбэком — прячем
    this.nose.visible = false;

    // Поза покоя рук: снимаем ДО создания микшера, пока кости стоят в bind pose.
    // Из неё слой «корпус в ударе» считает размах маха (см. _ampArms).
    this._armRest = {};
    for (const n of ['mixamorigLeftArm', 'mixamorigRightArm',
      'mixamorigLeftForeArm', 'mixamorigRightForeArm']) {
      const b = this.model.getObjectByName(n);
      if (b) this._armRest[n] = b.quaternion.clone();
    }

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const clip of gltf.animations) {
      const action = this.mixer.clipAction(clip);
      if (ONE_SHOT.has(clip.name)) {
        action.setLoop(THREE.LoopOnce);
        action.clampWhenFinished = true;
      }
      this.actions[clip.name] = action;
    }
    // СИЛОВОЙ ВОЛЕЙ — ЭТО ОКНО УЖЕ ЗАГРУЖЕННОГО КЛИПА, а не новый ассет.
    // Настоящего удара с лёта в паке Mixamo нет (knee_* — чеканка коленом:
    // нога проходит 35 см со скоростью 4.5 м/с против 230 см и 18 м/с у
    // kick_run). Единственный настоящий кандидат из 56 файлов нашёлся внутри
    // ВРАТАРСКОГО `gk_dropkick`: с 1.88 по 2.45 с там полноценный удар с лёта
    // — замах на 0.912 м за таз, пик носка 17.89 м/с. Пересобирать модель ради
    // этого не нужно: играем то же действие под своим именем, а окно задают
    // anim.contact.volley_drive и anim.clipEnd.volley_drive.
    if (this.actions.gk_dropkick) {
      this.actions.volley_drive = this.actions.gk_dropkick;
    }

    this.mixer.addEventListener('finished', (e) => {
      if (e.action === this.oneShot) {
        this.endOneShot();
      }
    });
    // Слой инерциализации: смена клипа больше не смешивает два движения,
    // а включает новое целиком и гасит разрыв поз затухающей поправкой
    this.poseBlend = new PoseBlend(this.model);
    this.setupLoco(gltf);
    this.steps = new Footwork(this);
    // Обе постановки берут одну исходную позу. Скелет и материалы общие.
    if(this.isKeeper) {
      this.gloveSteps=this.steps;
      this.fieldSteps=new Footwork(this,false);
      if(this.atFeet)this.steps=this.fieldSteps;
    }
    // Заставка ждёт жеста при нулевом игровом времени. Выбираем первый
    // кадр сразу, иначе до свистка весь состав стоит в позе привязки.
    this.poseBlend.mix(this.mixer,0);
    this.hair?.update(0);
  }

  // Шаговые клипы живут иначе, чем всё остальное: они НЕ переключаются, а
  // постоянно играют с весами. Соседние ступени лестницы (стойка → ходьба →
  // бег → спринт) смешиваются по скорости, поэтому перехода «дёрнулся и сменил
  // клип» не существует в принципе. Веса ведём руками — crossFade три.js тут
  // мешал бы (он ставит свой интерполятор поверх наших весов).
  setupLoco(gltf) {
    const A = CONFIG.player.anim;
    const nat = (gltf.userData && gltf.userData.locoSpeed) || {};
    // Масштаб модели входит в длину шага честно: высокий шагает шире
    const s = this.model.scale.z || 1;
    this.loco = {};
    const names = A.derive.map((d) => d.name).concat(['idle', 'gk_idle']);
    for (const name of names) {
      const a = this.actions[name];
      if (!a) continue;
      a.enabled = true;
      a.setLoop(THREE.LoopRepeat, Infinity);
      a.setEffectiveWeight(0);
      a.play();
      this.loco[name] = { a, w: 0, nat: (nat[name] || 0) * s, dur: a.getClip().duration };
    }
    // Фаза шага участвует в контакте с мячом, например через перчатки.
    // Делаем её индивидуальной и повторяемой при любой очереди загрузки GLB.
    const slot = this.team ? this.homeIdx + (this.team.side > 0 ? 1 : 12) : 0;
    const gait = slot ? sequence(Math.imul(slot * slot + 31 * slot, 0x9e3779b1)) : Math.random;
    this.animPhase = gait();
    this.animRate = 1 + (gait() * 2 - 1) * A.rateJitter;
    this.locoName = 'idle';   // ведущая ступень (её пишет повтор)
    this.locoMode = 'fwd';    // направление лестницы (с гистерезисом)
    this.oneShotW = 0;        // текущий вес одноразового клипа
    this.fadingOneShot = null; // доигравший клип, который надо погасить
    this.lookYaw = 0;
    this.lookPitch = 0;
    this.leanZ = 0;
    this.leanX = 0;
    this.locoPhase = this.animPhase;
    this._prevRot = this.rot;
    this._prevFwd = 0;
    // Кости слоя «живой корпус» ищем один раз (getObjectByName обходит дерево)
    this._headBoneLook = this.model.getObjectByName('mixamorigHead') || null;
    // Поза покоя таза: к ней возвращаем горизонталь во время падений (lockRootXZ).
    // Вертикальную ось берём ЗАМЕРОМ — у неё смещение на порядок больше (рост
    // таза около метра против сантиметров у горизонтальных).
    this._hips = this.model.getObjectByName('mixamorigHips') || null;
    if (this._hips) {
      this._hipsRest = this._hips.position.clone();
      const r = this._hipsRest;
      const m = Math.max(Math.abs(r.x), Math.abs(r.y), Math.abs(r.z));
      this._upAxis = m === Math.abs(r.x) ? 'x' : (m === Math.abs(r.y) ? 'y' : 'z');
      // ВЫСОТА ТАЗА В СТОЙКЕ — пивот ласточки, и она у каждого своя: в масштаб
      // модели уже вложены личные рост и сложение (modelScale · tall · wide).
      // Считать её числом нельзя ровно по той же причине, по какой причёска
      // обязана гасить масштаб арматуры ПОКОЛОННО: у крупного игрока таз выше
      // на сантиметры, и общая константа посадила бы его в газон.
      this.model.updateMatrixWorld(true);
      this._hips.getWorldPosition(_tmpHip);
      this._standHipY = Math.max(0.5, _tmpHip.y - this.group.position.y);
    }
    this._chestBone = this.model.getObjectByName('mixamorigSpine2')
      || this.model.getObjectByName('mixamorigSpine1') || null;
    this._spineBone = this.model.getObjectByName('mixamorigSpine') || null;
    // Стартовая раскладка: стойка со своей фазы
    const idle = this.loco.idle;
    if (idle) {
      idle.w = 1;
      idle.a.setEffectiveWeight(1);
      idle.a.time = this.animPhase * idle.dur;
    }
    this.currentAction = idle ? idle.a : null;
    this.currentName = 'idle';
  }

  // Дополнительная карта рта нужна только автору гола на крупном плане.
  // Подключаем при первом праздновании и используем в повторе ту же карту.
  setCheer(value) {
    this.cheer = value;
    const head = this.faceMesh;
    const index = head?.morphTargetDictionary?.shout;
    if (index == null) return;
    head.morphTargetInfluences[index] = value;
    if (value > 0.2) this.goalFace ??= faceTexture(this.look || {}, true);
    const tex = value > 0.2 ? this.goalFace : this.restFace;
    head.material.map = head.material.emissiveMap = tex;
  }

  // Причёска — отдельный модуль (src/hair.js). Сажаем ПОСЛЕ подключения
  // модели: если стрижка сломается, игрок останется с моделью и анимациями,
  // а не свалится на капсулу.
  attachHair(headScale) {
    try {
      this.hair = new HairRig(this.model, this.look, headScale);
    } catch (e) {
      console.error('Причёска не собралась:', e);
      this.hair = null;
    }
  }

  // Перчатки — только вратарю (src/gloves.js). Роль к этому моменту уже
  // проставлена: Team назначает isKeeper синхронно в конструкторе Match, а
  // модель приезжает промисом, то есть заведомо позже. На всякий случай метод
  // публичный — если когда-нибудь роль начнут менять на ходу, хватит вызова.
  attachGloves() {
    if (!this.isKeeper || !this.model || this.gloves) return;
    try {
      this.gloves = attachGloves(this.model, this.look);
      if(this.skinMesh && this.gloves.length===2)
        this.skinMesh.geometry=skinGeometry(this.skinMesh.geometry,this.sleeve.value,true);
    } catch (e) {
      console.error('Перчатки не собрались:', e);
      this.gloves = null;
    }
  }

  // Одноразовый клип поверх движения (удар, подкат…).
  // startAt (сек клипа) стартует не с нуля, а ближе к контакту с мячом:
  // удар мгновенный, а полный замах отставал бы от уже улетевшего мяча.
  // endAt (сек клипа) обрезает хвост: доиграли проводку — и сразу обратно в
  // бег. Без обрезки длинный клип (`header` — 1.2 с) морозил ноги на пол-
  // секунды после удара и ломал темп эпизода (фидбек Олега 24.07).
  playOneShot(name, timeScale = 1, startAt = 0, endAt = null, blend = null) {
    const a = this.actions[name];
    if (!a) return;
    // ПЕРЕХОД ЗАРЯЖАЕМ ДО СМЕНЫ КЛИПА. В этот миг кости ещё держат позу прошлого
    // кадра — ту самую, от которой глаз ждёт продолжения. Дальше клип пойдёт на
    // ПОЛНЫЙ вес (см. updateLoco), а память о прошлой позе доживёт отдельным
    // затухающим слагаемым в src/pose.js. Раньше вместо этого вес клипа рос
    // 8 кадров, а весь клип паса длится 6 — удар рисовался половиной амплитуды.
    if (this.steps) this.steps.kick = null;
    if (this.poseBlend) this.poseBlend.begin(blend ?? blendTime('strike'));
    // СТРАХОВКА ОТ «ГОПАКА». Одноразовый клип обязан быть LoopOnce с фиксацией
    // последнего кадра, иначе выхода из него нет ВООБЩЕ: событие finished у
    // зациклённого клипа не приходит никогда, а обрезка хвоста ждёт условия
    // `time >= endAt` — и промахивается мимо него, потому что LoopRepeat
    // заворачивает время через ноль. Замер по kick_r (длина 0.533, конец 0.53,
    // темп 2.1): время идёт 0.41 → 0.445 → 0.48 → 0.515 → 0.017 — окно шириной
    // 0.003 с перепрыгнуто, клип крутится 172 кадра (2.9 с). На экране это
    // правая нога, бьющая по мячу снова и снова, при неподвижной левой.
    // Список ONE_SHOT остаётся документацией намерения, но забыть в нём имя
    // больше не смертельно: право быть циклом есть только у шаговых ступеней,
    // а они через playOneShot не проходят никогда.
    if (a.loop !== THREE.LoopOnce) {
      a.setLoop(THREE.LoopOnce, 1);
      a.clampWhenFinished = true;
    }
    // ПРЕДЫДУЩИЙ ОДНОРАЗОВЫЙ ГАСИМ ЗДЕСЬ ЖЕ, А НЕ ОТКЛАДЫВАЕМ (правка 28.07.2026).
    //
    // Раньше он просто перекладывался в `fadingOneShot`, а гасил его менеджер
    // весов — но ТОЛЬКО в ветке «одноразового клипа больше нет». Пока новый
    // клип играет, ветка не выполняется, и старый остаётся в микшере с ВЕСОМ 1.
    // Дальше он доигрывает до конца, three.js по `clampWhenFinished` ставит ему
    // `paused = true` (вес при этом сохраняется!), а следующий `playOneShot`
    // перезаписывает `fadingOneShot` — и ссылка на висящий клип теряется
    // НАВСЕГДА. Остановить его после этого некому.
    //
    // Ловится это только там, где одноразовые клипы идут подряд, — то есть на
    // цепочке падения trip → fallen → getup. Замер: после подъёма в костях
    // висели `trip` и `fallen`, оба с весом 1 и на паузе, и таз бегущей фигуры
    // стоял на 0.51 м вместо 1.12 — игрок бежал полулёжа. Это и есть «до конца
    // матча карабкается» (фидбек Олега 28.07.2026).
    //
    // Гасить сразу — не потеря плавности: одноразовый клип и так входит на
    // ПОЛНЫЙ вес (жёсткое переключение, см. шапку updateLoco), а стык поз сшивает
    // затухающая поправка `poseBlend`, заряженная строкой выше.
    if (this.oneShot && this.oneShot !== a) {
      this.oneShot.setEffectiveWeight(0);
      this.oneShot.stop();
    }
    if (this.fadingOneShot && this.fadingOneShot !== a) {
      this.fadingOneShot.setEffectiveWeight(0);
      this.fadingOneShot.stop();
    }
    this.fadingOneShot = null;
    a.reset();
    a.time = startAt;
    a.timeScale = timeScale;
    a.enabled = true;
    // Вес поднимет менеджер: удар вытесняет шаговые клипы, а не складывается
    // с ними (два клипа по весу 1 давали половину удара и половину бега)
    a.setEffectiveWeight(1);
    a.play();
    this.currentAction = a;
    this.currentName = name;
    this.oneShot = a;
    this.oneShotUntil = endAt;
    this.oneShotW = 1;
  }

  // Одноразовый клип закончился (доиграл, обрезан хвост, отменён снаружи).
  // ОДНА точка выхода на все случаи: раньше выход был расписан в четырёх местах
  // (событие finished, обрезка oneShotUntil, cancelOneShot, повтор), и добавить
  // туда переход, ничего не забыв, было нельзя.
  endOneShot(blend = null) {
    if (!this.oneShot) return;
    if (this.poseBlend) this.poseBlend.begin(blend ?? (this.steps?.kick ? 0 : blendTime('exit')));
    const volley=this.steps?.volley;
    const late=volley?.age<0 && volley.strike===this.aerialStrike &&
      this.currentName===volley.strike.clipName;
    this.fadingOneShot = this.oneShot;   // менеджер весов погасит его в этом же кадре
    this.oneShot = null;
    this.oneShotUntil = null;
    this.currentName = null;             // следующий кадр сам выберет бег/стойку
    // Если запоздавший мяч ещё в пути, окончание клипа уже означает
    // промах. В том числе при событии finished внутри шага микшера,
    // между advance и постановкой ноги. Переходим к приземлению сейчас.
    if(late) {
      this.aerialStrike=null;
      this.kickCooldown=Math.max(this.kickCooldown,CONFIG.player.kickCooldown*.5);
      if(!volley.advance(this,0)) this.steps.volley=null;
    }
  }

  // Смеситель шаговых клипов. Вызывать раз в кадр ДО mixer.update.
  //
  // Принцип. Ступени лестницы (стойка → ходьба → бег → спринт) не
  // переключаются, а смешиваются по весам: берём пару соседних и выдаём их
  // долями. Темп считается от ДЛИНЫ ШАГА смеси, поэтому опорная стопа едет
  // ровно со скоростью газона под ней — скольжения нет ни на одной скорости.
  // Фаза у ступеней ОБЩАЯ (одна нормированная 0..1 на игрока): без неё две
  // смешанные походки идут не в ногу и дают кашу вместо ног.
  updateLoco(dt, speed) {
    const A = CONFIG.player.anim;
    const L = this.loco;
    if (!L) return;

    // --- 1. Одноразовый клип (удар, подкат, сейв) вытесняет шаговые ЦЕЛИКОМ ---
    //
    // Переключение ЖЁСТКОЕ, и это главная правка сессии. Раньше вес одноразового
    // клипа рос от нуля со скоростью oneShotRate = 16 1/с: до 0.9 — восемь кадров,
    // до 0.99 — пятнадцать. А клип паса `kick_r` длится ШЕСТЬ кадров, тычок
    // `toe` — три с половиной. Удар успевал прорисоваться в лучшем случае
    // наполовину: нога проходила половину дуги, и это и есть «игрок как робот
    // пихает мяч» (фидбек Олега 28.07.2026). Плавность теперь даёт не
    // недовешенный клип, а затухающая поправка позы (src/pose.js).
    //
    // Суммарный вес всё так же держим ровно 1: при меньшем three.js подмешивает
    // позу покоя, и фигура «уползает» в T-позу.
    const kOne = A.oneShotRate > 0 ? Math.min(1, A.oneShotRate * dt) : 1;
    if (this.oneShot) {
      this.oneShotW += (1 - this.oneShotW) * kOne;
      this.oneShot.setEffectiveWeight(this.oneShotW);
    } else {
      this.oneShotW = Math.max(0, this.oneShotW - kOne);
      if (this.fadingOneShot) this.fadingOneShot.setEffectiveWeight(this.oneShotW);
    }
    if (this.fadingOneShot && (this.fadingOneShot === this.oneShot || this.oneShotW <= 0.002)) {
      if (this.fadingOneShot !== this.oneShot) {
        this.fadingOneShot.setEffectiveWeight(0);
        this.fadingOneShot.stop();
      }
      this.fadingOneShot = null;
    }
    const room = 1 - this.oneShotW;

    // --- 2. Какая лестница: вперёд, спиной или боком ---
    // Взгляд считаем напрямую: геттер facing аллоцирует Vector3 на каждый вызов
    const fx = Math.sin(this.rot);
    const fz = Math.cos(this.rot);
    const fwd = this.vel.x * fx + this.vel.z * fz;
    const side = fx * this.vel.z - fz * this.vel.x; // >0 — движение вправо от взгляда
    const bottom = (this.isKeeper && !this.atFeet && L.gk_idle) ? 'gk_idle' : 'idle';
    // Направление с гистерезисом: порог входа в режим строже порога выхода,
    // иначе на грани (движение под ~60° к взгляду) режим дребезжит и в позе
    // одновременно висят шаг влево и шаг вправо — ноги превращаются в кашу
    const mode = this.locoMode || 'fwd';
    const sideK = speed > 0.01 ? Math.abs(side) / speed : 0;
    const fwdK = speed > 0.01 ? fwd / speed : 1;
    const sideways = mode === 'sideL' || mode === 'sideR';
    let next = mode;
    if (speed < A.dirMinSpeed) {
      next = 'fwd';
    } else if (sideways) {
      // Держим боковой режим, пока движение вбок ощутимо И по доле, и в м/с.
      // Сторону меняем только по УВЕРЕННОМУ боковому ходу: около нуля знак
      // `side` дребезжит, и раньше в позе висели оба приставных шага сразу
      const keep = sideK > A.sideExit && Math.abs(side) > A.sideMin * A.sideKeep;
      if (!keep) next = fwdK < A.backEnter ? 'back' : 'fwd';
      else if (Math.abs(side) > A.sideMin) next = side > 0 ? 'sideR' : 'sideL';
    } else if (mode === 'back') {
      if (fwdK > A.backExit) next = 'fwd';
    } else if (sideK > A.sideEnter && Math.abs(side) > A.sideMin) {
      next = side > 0 ? 'sideR' : 'sideL';
    } else if (fwdK < A.backEnter) {
      next = 'back';
    }
    // СМЕНА НАПРАВЛЕНИЯ — ТОЖЕ ПЕРЕХОД, а не смешивание. Бег вперёд, бег спиной
    // и два приставных шага — РАЗНЫЕ хореографии, и их среднее не значит ничего:
    // на стенде рывка боковые ступени давали 14–18 % пиковых кадров против 6 % у
    // бега, и вся разница приходилась ровно на кадры смены режима. Внутри одной
    // лестницы (ходьба → бег → спринт) веса по-прежнему правят: там хореография
    // одна, и промежуточная походка честная.
    //
    // ВЫДЕРЖКА ОБЯЗАТЕЛЬНА. Гистерезис по порогам не спасает: игрок в толкучке
    // меняет курс каждые несколько кадров, режим честно скачет вслед, и на
    // стенде это дало у медленных приставных шагов 57–63 % дёрганых кадров при
    // 6 % у бега — то есть в этих ступенях фигура почти всё время находилась
    // ВНУТРИ очередного перехода. Кандидат обязан продержаться modeHold секунд,
    // и только потом становится режимом.
    if (next !== mode) {
      if (next !== this._modeCand) {
        this._modeCand = next;
        this._modeCandT = 0;
      }
      this._modeCandT = (this._modeCandT || 0) + dt;
      if (this._modeCandT < A.modeHold) {
        next = mode;                     // кандидат ещё не доказал серьёзность
      } else {
        this._modeCand = null;
        this._modeCandT = 0;
        // Шаги полевого и вратаря уже непрерывны при смене направления.
        // Повторная сшивка перед ловлей разгоняла стопы в стороны.
        if (this.poseBlend && !this.steps?.balance && !this.steps?.keeper)
          this.poseBlend.begin(blendTime('turn'));
        this._locoJump = true;           // веса встают на место в этом же кадре
      }
    } else {
      this._modeCand = null;
      this._modeCandT = 0;
    }
    this.locoMode = next;
    // Вратарь вдоль линии ходит своим приставным шагом в низкой стойке
    const gk = this.isKeeper && !this.atFeet && L.gk_side_l;
    const LADDER = {
      fwd: A.ladder,
      back: A.ladderBack,
      sideL: gk ? A.ladderSideLKeeper : A.ladderSideL,
      sideR: gk ? A.ladderSideRKeeper : A.ladderSideR,
    };
    const rungs = (LADDER[next] || A.ladder).map((n) => (n === 'idle' ? bottom : n));
    const avail = rungs.filter((n) => L[n]);
    if (!avail.length) return;

    // --- 3. Пара соседних ступеней и доли между ними ---
    // Якорь ступени = её вымеренная скорость (у стойки — ноль). Смесь двух
    // ступеней даёт скорость ног, равную взвешенному среднему якорей, —
    // поэтому темп ниже считается именно от него.
    const anchor = avail.map((n) => (n === bottom ? 0 : L[n].nat || 0));
    let i = 0;
    while (i < avail.length - 2 && speed >= anchor[i + 1]) i++;
    const j = Math.min(i + 1, avail.length - 1);
    let t = anchor[j] > anchor[i] ? (speed - anchor[i]) / (anchor[j] - anchor[i]) : 1;
    t = Math.max(0, Math.min(1, t));
    // «Полка»: нижняя ступень держится чисто в начале промежутка — в переходе
    // сэмплятся два клипа, и лишнюю их долю мы не оплачиваем на планшете
    if (A.blendBand < 1) t = Math.max(0, Math.min(1, (t - (1 - A.blendBand)) / A.blendBand));
    t = t * t * (3 - 2 * t);       // smoothstep: вход и выход без рывка

    const want = this._locoWant || (this._locoWant = {});
    for (const n in L) want[n] = 0;
    want[avail[i]] += 1 - t;
    want[avail[j]] += t;

    // --- 4. Веса догоняют цель плавно (смена режима вперёд/боком дискретна) ---
    // В кадре смены режима веса встают на место СРАЗУ: плавность этого стыка
    // теперь обеспечивает поправка позы, а догоняющие веса дали бы поверх неё
    // вторую, паразитную смесь — те самые «ноги превращаются в кашу».
    const kW = this._locoJump ? 1 : Math.min(1, A.weightRate * dt);
    this._locoJump = false;
    let sum = 0;
    for (const n in L) {
      const e = L[n];
      e.w += ((want[n] || 0) - e.w) * kW;
      if (e.w < A.weightFloor && !want[n]) e.w = 0;
      sum += e.w;
    }
    const norm = sum > 0.001 ? room / sum : 0;

    // --- 5. Общая фаза: ступени идут ШАГ В ШАГ ---
    // Длину шага смеси считаем по ФАКТИЧЕСКИМ весам, а не по целевым. Разница
    // не косметическая: при торможении с бега в позе ещё «висят» спринт и бег
    // (веса догоняют цель ~0.07 с), и если считать темп по цели, ноги едут
    // быстрее, чем рисует смесь. Замер: в полосе 1–2 м/с у ступеней-догонялок
    // оставалось 15% веса — ровно на них и приходилось лишнее скольжение.
    // Стойка входит в среднее с нулём законно: подмешанная неподвижная поза
    // укорачивает видимый шаг, и клип обязан крутиться быстрее.
    let nat = 0;
    if (sum > 0.001) {
      for (let k = 0; k < avail.length; k++) nat += L[avail[k]].w * anchor[k];
      for (const n in L) {
        if (avail.indexOf(n) < 0) nat += L[n].w * (L[n].nat || 0);
      }
      nat /= sum;
    }
    const rate = nat > 0.05
      ? Math.max(A.rateMin, Math.min(A.rateMax, speed / nat)) * this.animRate
      : this.animRate;
    // Опорная длительность — у ведущей шаговой ступени (у стойки цикла нет)
    const leadGait = avail[j] !== bottom ? avail[j] : avail[i];
    const ref = (L[leadGait] && leadGait !== bottom && L[leadGait].dur) || 0.7;
    this.locoPhase = this.steps
      ? this.steps.advance(this, dt, speed)
      : (this.locoPhase + (rate * dt) / ref) % 1;

    // --- 6. Раздача весов и кадров ---
    let lead = null;
    let leadW = -1;
    for (const n in L) {
      const e = L[n];
      const w = e.w * norm;
      e.a.setEffectiveWeight(w);
      if (n === bottom) {
        e.a.timeScale = this.animRate;      // стойка живёт своим ходом
      } else {
        e.a.timeScale = 0;                  // время шаговых ведём фазой сами
        e.a.time = this.locoPhase * e.dur;
      }
      if (e.w > leadW) { leadW = e.w; lead = n; }
    }
    // Повтор (src/replay.js) пишет ОДИН клип и его время — отдаём ведущую
    // ступень; при весе ≥ 0.5 картинка от смеси почти не отличается
    if (!this.oneShot && lead) {
      this.currentAction = L[lead].a;
      this.currentName = lead;
    }
    this.locoName = lead;
  }

  // ГАШЕНИЕ СОБСТВЕННОГО ХОДА КЛИПА (правило с 28.07.2026).
  //
  // Вратарские броски Mixamo несут огромный root motion: сырой клип уводит таз
  // на 2.9–3.5 м вбок. Скрипт пересборки снимает у него ЛИНЕЙНЫЙ тренд (снос от
  // начала к концу), но у броска этот снос почти нулевой — тело уезжает и
  // возвращается, — поэтому после детренда в клипе остаётся горб в 1.7–1.9 м.
  // А игра в это же время двигает `group.position` своей физикой (diveSpeed ×
  // diveTime). Два хода складываются, и КАРТИНКА РАСХОДИТСЯ С ФИЗИКОЙ: замер
  // 28.07.2026 на броске вправо дал группу на z = +2.34 при тазе модели на
  // z = −1.98, то есть 4.2 м расхождения. Мяч играл невидимый вратарь, а тело
  // летело куда-то в сторону — ровно «анимация сейвов нереалистичная».
  //
  // Гасим ровно ГОРИЗОНТАЛЬ таза, оставляя высоту: падение, кувырок и вся
  // работа рук — это повороты костей, они не трогаются. Единственным
  // источником перемещения остаётся физика игры.
  //
  // КАКАЯ ОСЬ ВЕРТИКАЛЬНАЯ — ЗАМЕРЯЕМ, А НЕ УГАДЫВАЕМ. У кости таза Mixamo
  // оси повёрнуты: мировое «вверх» — это локальная −Z (то же самое написано
  // про скиннинг в src/cloth.js). Первый заход заморозил x и z, то есть одну
  // горизонталь и ВЕРТИКАЛЬ: вратарь перестал падать вовсе (таз опускался на
  // 16 см вместо метра), а вторая горизонталь осталась свободной и дала
  // остаточное расхождение в метр. Ось находим по позе покоя: вертикальная —
  // та, у которой смещение самое большое по модулю (рост таза ≈ 1 м против
  // сантиметров у остальных).
  lockRootXZ() {
    if (!this._hips || this.steps?.kick || !ROOT_LOCKED.has(this.currentName)) return;
    const p = this._hips.position;
    const r = this._hipsRest;
    if (this._upAxis !== 'x') p.x = r.x;
    if (this._upAxis !== 'y') p.y = r.y;
    if (this._upAxis !== 'z') p.z = r.z;
    // Задета нога в середине шага. Даём тазу вернуться с последней
    // опоры, без дополнительного перемещения из исходного клипа.
    if(this.fall?.stance && this._fallPhase==='drop') {
      const hold=1-THREE.MathUtils.smoothstep(this.fall.age,0,CONFIG.player.fall.entry*.62);
      const from=this.fall.stance;
      if(this._upAxis!=='x')p.x+=(from.x-r.x)*hold;
      if(this._upAxis!=='y')p.y+=(from.y-r.y)*hold;
      if(this._upAxis!=='z')p.z+=(from.z-r.z)*hold;
    }
    // В высокой ловле полёт уже даёт startJump. Сохраняем подсед
    // и подъём колена из клипа, убираем повторный подъём таза.
    if (this.currentName==='gk_catch_hi') {
      const axis=this._upAxis;
      p[axis]=Math.sign(r[axis])*Math.min(Math.abs(p[axis]),Math.abs(r[axis])*.94);
    }
    this._hips.updateMatrix();
  }

  // Живой корпус поверх клипа: доворот на мяч и завал в поворот.
  // Вызывать ПОСЛЕ mixer.update — микшер уже поставил позу кадра, а мы
  // доворачиваем шею и грудь сверху. Это самый дешёвый способ убрать
  // «деревянность»: пара кватернионов на игрока, зато фигура смотрит туда,
  // куда должна, и заваливается в дугу, как живой бегущий.
  //
  // ВАЖНО: во время одноразовых клипов (удар, сейв, подкат) слой молчит.
  // Кадры контакта вымерены по риггу (CONFIG.player.aerial.sync), а точки
  // удара считаются от костей головы и стопы — доворот сдвинул бы их.
  updatePose(dt, speed) {
    const A = CONFIG.player.anim;
    if (!this.model) return;
    const active = !this.oneShot && this.oneShotW < 0.2 &&
      this.diveT <= 0 && this.downT <= 0 && this.tackleT <= 0;

    // --- Доворот головы и груди на мяч ---
    const LK = A.look;
    if (LK.enabled) {
      let yaw = 0;
      let pitch = 0;
      const ball = active ? (this.scanTarget || _lookTarget) : null;
      if (ball) {
        const dx = ball.x - this.group.position.x;
        const dz = ball.z - this.group.position.z;
        const flat = Math.hypot(dx, dz);
        if (flat < LK.maxDist) {
          let d = (this.turnLook ?? Math.atan2(dx, dz)) - this.rot;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          yaw = Math.max(-LK.maxYaw, Math.min(LK.maxYaw, d));
          const dy = ball.y - CONFIG.player.height * 0.9;
          pitch = Math.max(-LK.maxPitch, Math.min(LK.maxPitch, -Math.atan2(dy, Math.max(1, flat))));
        }
      }
      // Во время празднования взгляд уходит от мяча в сетке к трибуне.
      if (this.cheer) {
        yaw *= 1 - this.cheer;
        pitch += (-CONFIG.celebration.lookUp - pitch) * this.cheer;
      }
      const kL = Math.min(1, (this.turnLook == null ? LK.rate : LK.turnRate) * dt);
      this.lookYaw += (yaw - this.lookYaw) * kL;
      this.lookPitch += (pitch - this.lookPitch) * kL;
      this._applyBone(this._headBoneLook, LK.headShare * this.lookYaw, LK.headShare * this.lookPitch);
      this._applyBone(this._chestBone, LK.chestShare * this.lookYaw, 0);
    }

    // --- Завал в поворот и на разгоне ---
    const LN = A.lean;
    if (LN.enabled) {
      let dRot = this.rot - this._prevRot;
      while (dRot > Math.PI) dRot -= Math.PI * 2;
      while (dRot < -Math.PI) dRot += Math.PI * 2;
      this._prevRot = this.rot;
      const fwdSp = this.vel.x * this.facing.x + this.vel.z * this.facing.z;
      const accel = dt > 0 ? (fwdSp - this._prevFwd) / dt : 0;
      this._prevFwd = fwdSp;
      const k01 = Math.min(1, speed / LN.speedRef);
      let bank = 0;
      let pitch = 0;
      // У полевого наклон идёт от опоры через таз (Footwork). Если крутить
      // одну кость спины, фигура складывается в поясе.
      if (active && !this.steps?.balance) {
        const w = dt > 0 ? dRot / dt : 0;
        bank = Math.max(-LN.turnMax, Math.min(LN.turnMax, -w * LN.turn * 0.1)) * k01;
        pitch = Math.max(-LN.accelMax, Math.min(LN.accelMax, accel * LN.accel)) * k01;
      }
      const kN = Math.min(1, LN.rate * dt);
      this.leanZ += (bank - this.leanZ) * kN;
      this.leanX += (pitch - this.leanX) * kN;
      this._applyBone(this._spineBone, 0, this.leanX, this.leanZ);
    }
  }

  // ДОВОРОТ КОРПУСА В УДАР — ЦЕЛЬ, А НЕ ПРИСВОЕНИЕ (правка с 28.07.2026).
  //
  // Раньше пас, удар, навес, подкат и бросок ставили угол корпуса ОДНИМ КАДРОМ:
  // восемь мест с голым `this.rot = Math.atan2(...)`. Замер по матчам: до 180°
  // за кадр, то есть 10 800 °/с, при собственном потолке игры около 21°/кадр, и
  // 1908 таких кадров за пять матчей. На экране фигура мгновенно «щёлкает»
  // лицом в новую сторону, а ноги догоняют её ещё 3–8 кадров — это и есть
  // «повороты дёрганные» из фидбека.
  //
  // Теперь удар задаёт ЦЕЛЬ, а корпус доезжает к ней с потолком угловой
  // скорости. Мяч при этом летит точно по прицелу: направление удара считается
  // отдельно и от угла корпуса не зависит — как в жизни, где мяч уходит раньше,
  // чем корпус закончил доворот.
  faceStrike(angle) {
    const P = CONFIG.player;
    this._faceLock = angle;
    this._faceLockT = P.strikeFaceTime;
    // Небольшой рывок сразу — иначе на быстром пасе доворот вообще не читается
    let d = angle - this.rot;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const step = P.turnMax * (1 / 60);
    this.rot += Math.max(-step, Math.min(step, d));
  }

  // Довести корпус к цели удара. Возвращает true, если цель ещё жива и обычный
  // разворот по ходу движения в этом кадре применять не надо.
  _driveFaceLock(dt) {
    if (this._faceLockT == null || this._faceLockT <= 0) return false;
    this._faceLockT -= dt;
    let d = this._faceLock - this.rot;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const step = CONFIG.player.turnMax * dt;
    if (Math.abs(d) <= step) {
      this.rot = this._faceLock;
      this._faceLockT = 0;
      return true;
    }
    this.rot += Math.sign(d) * step;
    return true;
  }

  // Доворот одной кости поверх позы клипа (порядок YXZ: сначала в сторону,
  // потом вверх-вниз, потом завал). Кость ищем лениво и кэшируем.
  // ====== КОРПУС В УДАРЕ ======
  //
  // Фидбек Олега 28.07.2026: «хотелось бы больше красоты, чтобы корпус футболист
  // ложил в зависимости от положения и ситуации, рукой замах делал».
  //
  // ПОЧЕМУ ЭТО ВООБЩЕ МОЖНО ДЕЛАТЬ. Кадры контакта у нас вымерены по риггу, и
  // трогать позу в ударе казалось запретом — сдвинешь фигуру, и бутса уедет с
  // мяча. Замер снял вопрос: доворот Spine, Spine1 и Spine2 на 20° двигает
  // носок бьющей ноги РОВНО НА НОЛЬ (0.0000 м), а голову — на 0.08…0.20 м.
  // Причина простая: нога висит на цепочке Hips → UpLeg → Leg → Foot, и
  // позвоночник в неё не входит. А вот ТАЗ трогать нельзя — он двигает носок на
  // 0.17…0.34 м, то есть сбивает весь синхрон замыкания.
  //
  // ОСИ ЗАМЕРЕНЫ, А НЕ УГАДАНЫ (у костей Mixamo они повёрнуты): локальная X
  // кладёт корпус ВПЕРЁД (голова уходит на +0.167 м у Spine, +0.127 у Spine1,
  // +0.080 у Spine2 на 0.3 рад), локальная Z — ВБОК. Отношения смещений и
  // задают, как угол делится по цепочке.
  setStrikeLean(opts) {
    const L = CONFIG.player.anim.strikeLean;
    if (!L || !L.enabled || !this.model) return;
    // УДАР ГОЛОВОЙ НАКЛОНА НЕ ПОЛУЧАЕТ, и это не стилевое решение, а
    // ОБЯЗАТЕЛЬНОЕ. Точка удара кивком — сам ЛОБ, а он висит на цепочке
    // Spine → Neck → Head: доворот позвоночника уводит его на 0.08…0.20 м.
    // Для ноги это безвредно (носок висит на тазе, замер дал ровно 0.0000),
    // а для головы это сдвиг ТОЧКИ КОНТАКТА, то есть уже не косметика,
    // а вмешательство в игру: автосимуляция поймала скачок с 3.5 до 5.8 гола
    // за матч ровно на этом.
    const clip = opts.clip || this.currentName;
    if (clip === 'header' || clip === 'header2' || opts.header) {
      this._leanWant = null;
      this._leanT = 0;
      return;
    }
    const power = Math.max(0, Math.min(1.3, opts.power != null ? opts.power : 0.6));
    // Подъём мяча кладёт корпус НАЗАД, настильный удар — ВПЕРЁД. Это не вкус:
    // чтобы поднять мяч, бьющий откидывает плечи за опорную ногу, а чтобы
    // прошить низом — наваливается над мячом.
    //
    // И считаем мы ПОПРАВКУ ДО ЦЕЛИ, а не добавку. Клипы уже несут свой наклон
    // (замер: penalty −23.0°, kick_r +17.7°, kick_run −6.9°), и прежняя редакция
    // складывалась с ним — на подъёме выходило 41° назад при человеческих
    // 13–17°. Теперь слой доводит корпус до цели по литературе и молчит там,
    // где клип уже стоит правильно.
    const lift = opts.lift != null ? opts.lift : 0;
    const k = Math.min(1, Math.max(0, lift - L.liftFrom) / Math.max(0.01, L.backMaxLift - L.liftFrom));
    const targetDeg = L.targetLow + (L.targetHigh - L.targetLow) * k;
    const baseDeg = (L.clipBase && L.clipBase[clip] != null) ? L.clipBase[clip] : 0;
    let adjDeg = Math.max(-L.maxAdjust, Math.min(L.maxAdjust, targetDeg - baseDeg));
    // Пересчёт «градус корпуса → градус кости»: поворот цепочки позвоночника
    // даёт корпусу лишь 0.59 от заданного угла (замер: 18° по кости = 10.6…11.5°
    // по корпусу). Без деления слой недодавал 41 % от написанного в конфиге.
    let pitch = (adjDeg / (L.boneK || 1) * Math.PI) / 180;
    pitch *= 0.6 + 0.4 * power;
    // Боковой завал — В СТОРОНУ ОПОРНОЙ ноги (бьёт правая — валимся влево).
    // «Вправо при взгляде в +Z» у нас −X, и положительный поворот по локальной
    // Z кладёт корпус именно туда, поэтому знак берётся от бьющей ноги.
    const foot = opts.foot || this.dominantFoot;
    const side = (foot === 'R' ? 1 : -1) * (L.sideMax / (L.boneK || 1)) *
      (0.5 + 0.5 * power);
    // СКРУТКА ПЛЕЧ. Считается тем же способом, что наклон: цель минус то, что
    // уже нарисовано в клипе. Знак — от бьющей ноги: бьёт правая, вперёд идёт
    // ЛЕВОЕ плечо (тот же расклад, что у маха рукой ниже).
    const tSign = foot === 'R' ? -1 : 1;
    const twBase = (L.twistBase && L.twistBase[clip] != null) ? L.twistBase[clip] : 0;
    const twAdj = Math.max(-L.twistAdjust, Math.min(L.twistAdjust,
      tSign * L.twistMax * Math.min(1, power) - twBase));
    const twist = (twAdj / (L.twistK || 1) * Math.PI) / 180;

    // ОГИБАЮЩАЯ ПРИВЯЗЫВАЕТСЯ К КЛИПУ, А НЕ К ТАЙМЕРУ. Поза удара живёт ровно
    // один кадр — тот, в котором нога проходит сквозь мяч, — и вести к нему
    // корпус обязана фаза клипа. Если клип уже играет и его кадр контакта
    // известен, запоминаем, откуда и докуда ехать.
    const act = (this.oneShot && this.currentName === clip) ? this.oneShot : null;
    const hit = act ? CONFIG.player.anim.contact[clip] : null;
    // Повторный вызов по тому же клипу (замыкание уточняет силу в момент
    // удара) НЕ перезапускает огибающую: иначе корпус поехал бы с нуля второй
    // раз, уже после контакта.
    const same = this._leanWant && this._leanWant.clip === clip && this._leanPost <= 0;
    const from = same ? this._leanWant.from : (act ? act.time : null);
    this._leanWant = {
      pitch, roll: side, arm: L.armSwing * power, twist, foot,
      clip, from, hit: (hit != null && from != null && hit > from) ? hit : null,
    };
    if (!same) this._leanPost = 0;
    this._leanT = L.hold;
  }

  // Наложить наклон корпуса. Вызывать ПОСЛЕ mixer.update и поправки позы.
  //
  // ОГИБАЮЩАЯ ИДЁТ ПО ФАЗЕ КЛИПА, А НЕ ПО ТАЙМЕРУ (правило с 28.07.2026).
  // Прежняя редакция поднимала наклон экспонентой rate = 11 1/с от момента
  // вызова, а клип удара стартует за 5–6 кадров до контакта: замер по живому
  // матчу (tools/anim-rig.js → leanTiming, 150 с) показал в кадре удара
  // 0.70 от заказанного у `kick`, 0.64 у `kick_run` и `kick_r` — то есть слой
  // честно доводил корпус до литературных 13–17°, но уже ПОСЛЕ того, как мяч
  // улетел. У замыкания было и вовсе 0.00: там цель ставилась в finishAerial,
  // то есть в кадре ВЫЛЕТА МЯЧА.
  //
  // Теперь максимум приходится РОВНО на кадр контакта, а дальше поза
  // отпускается за `release` секунд. Обе половины огибающей — smoothstep, у
  // которого производная на концах нулевая: слой не имеет права добавлять
  // рывка ни на старте, ни в самой ценной точке движения.
  _updateStrikeLean(dt) {
    // У наземного удара и паса разворот уже следует за постановкой стопы.
    // Второй наклон по времени клипа дал бы рывок после контакта.
    if (this.steps?.kick?.shot || this.steps?.kick?.pass || this.steps?.volley) {
      this._leanT = this._leanP = this._leanR = this._leanW = this._leanA = 0;
      this._leanWant = null;
      return;
    }
    const L = CONFIG.player.anim.strikeLean;
    if (!L || !L.enabled) return;
    let want = (this._leanT > 0 && this._leanWant) ? this._leanWant : null;
    if (want) this._leanT -= dt;
    // Огибающая по клипу: до контакта — подъём по фазе, после — спад по времени
    let env = null;
    if (want && want.hit != null) {
      const act = (this.oneShot && this.currentName === want.clip) ? this.oneShot : null;
      // Клип оборвали (перебит другим ударом, обрезан хвост) — фазы больше нет,
      // и дальше поза отпускается по времени от того места, где её застали
      const t = act ? act.time : null;
      if (t != null && t < want.hit) {
        const ph = (t - want.from) / Math.max(1e-4, want.hit - want.from);
        env = _smooth01(ph);
        this._leanPost = 0;
      } else {
        this._leanPost = (this._leanPost || 0) + dt;
        env = 1 - _smooth01(this._leanPost / Math.max(0.01, L.release));
        if (env <= 0) { want = null; this._leanWant = null; this._leanT = 0; }
      }
    }
    if (env != null) {
      // Огибающая гладкая по построению — экспонента поверх неё только
      // размазала бы её обратно и вернула отставание, ради которого всё
      this._leanP = want ? want.pitch * env : 0;
      this._leanR = want ? want.roll * env : 0;
      this._leanA = want ? want.arm * env : 0;
      this._leanW = want ? (want.twist || 0) * env : 0;
    } else {
      // Фолбэк: клипа с известным кадром контакта нет (наклон заказан вне
      // одноразового клипа). Цель гаснет плавно, как раньше.
      const k = Math.min(1, L.rate * dt);
      this._leanP = (this._leanP || 0) + ((want ? want.pitch : 0) - (this._leanP || 0)) * k;
      this._leanR = (this._leanR || 0) + ((want ? want.roll : 0) - (this._leanR || 0)) * k;
      this._leanA = (this._leanA || 0) + ((want ? want.arm : 0) - (this._leanA || 0)) * k;
      this._leanW = (this._leanW || 0) + ((want ? (want.twist || 0) : 0) - (this._leanW || 0)) * k;
    }
    if (Math.abs(this._leanP) < 1e-3 && Math.abs(this._leanR) < 1e-3 &&
        Math.abs(this._leanA) < 1e-3 && Math.abs(this._leanW || 0) < 1e-3) return;

    if (!this._spineChain) {
      this._spineChain = ['mixamorigSpine', 'mixamorigSpine1', 'mixamorigSpine2']
        .map((n) => this.model.getObjectByName(n));
      this._headBoneLean = this.model.getObjectByName('mixamorigHead') || null;
    }
    for (let i = 0; i < 3; i++) {
      const b = this._spineChain[i];
      if (!b) continue;
      const s = L.share[i];
      // Порядок XYZ: наклон вперёд (X), скрутка вокруг вертикали (Y), завал (Z)
      _leanEuler.set(this._leanP * s, (this._leanW || 0) * s, this._leanR * s, 'XYZ');
      _leanQuat.setFromEuler(_leanEuler);
      b.quaternion.multiply(_leanQuat);
    }
    // ГОЛОВА ОТЫГРЫВАЕТ СКРУТКУ НАЗАД. Плечи разворачиваются, а глаза остаются
    // на мяче — иначе бьющий уводит лицо вслед за плечевым поясом и в кадре
    // читается, будто он отвернулся от удара. Ось у кости головы своя
    // (замерена: +Y вверх вдоль кости), поэтому компенсация идёт по ней, а не
    // копируется из цепочки позвоночника.
    if (this._headBoneLean && Math.abs(this._leanW || 0) > 1e-3 && L.headKeep) {
      _leanEuler.set(0, -this._leanW * L.headKeep, 0, 'XYZ');
      _leanQuat.setFromEuler(_leanEuler);
      this._headBoneLean.quaternion.multiply(_leanQuat);
    }
    // МАХ РУКАМИ — ВПЕРЁД И НАЗАД, А НЕ ВВЕРХ.
    //
    // Первая редакция поднимала кисть ВВЕРХ тем же приёмом, что празднование
    // гола (`raiseArms` ищет ось, которая поднимает кисть). Для радости это
    // верно, для удара — нет: в ударе рука выносится ВПЕРЁД как противовес.
    // Ось замерена дважды, в Blender на кадрах бега и на живом риге:
    // premultiply по ЛОКАЛЬНОЙ Y кости Arm, знак −1 у левой и +1 у правой —
    // на 31.5° кисть уходит на +0.193 м вперёд при отдаче вбок 0.005 м.
    //
    // И рук ДВЕ. Одна работающая рука при прямом локте — это ровно тот силуэт
    // «культи», который в правилах проекта уже описан для бега. Противоположная
    // бьющей ноге идёт вперёд, одноимённая — назад, как при ходьбе.
    if (Math.abs(this._leanA) > 1e-3) {
      const foot = (this._leanWant && this._leanWant.foot) || 'R';
      const lead = foot === 'R' ? 'Left' : 'Right';   // противоположная бьющей
      const trail = foot === 'R' ? 'Right' : 'Left';
      const A = CONFIG.player.anim.strikeLean;
      // _leanA гуляет 0…armSwing; переводим в множитель размаха 1…armAmp
      this._ampArms(1 + (this._leanA / Math.max(1e-3, A.armSwing)) * (A.armAmp - 1));
    }
  }

  // УСИЛЕНИЕ МАХА РУК, а не поворот их «куда надо».
  //
  // Два захода в лоб провалились, и оба замером. (1) Подъём кисти вверх — это
  // поза радости, а не удара. (2) Поворот вокруг боковой оси игрока: ось
  // вычислена честно, но рука в разных клипах стоит по-разному, и один и тот же
  // поворот уводил кисть то вперёд на 0.47 м, то ВБОК на 0.61 м, то назад.
  // Общей «оси маха вперёд» у плеча просто нет — есть поза, из которой считать.
  //
  // Поэтому усиливаем то, что В КЛИПЕ УЖЕ ЕСТЬ: берём отклонение кости от позы
  // покоя и множим его. Направление маха при этом остаётся авторским, меняется
  // только размах — ровно тот приём, которым собрана лестница бега (см. `amp` в
  // src/anim.js). И он бьёт точно в цель: замер размаха плеча по клипам дал
  // kick 10.7°, kick_r 16.6° против kick_run 115.1° и penalty 80.0° — то есть
  // слабы ровно те клипы, которыми играются пас и удар с места.
  _ampArms(k) {
    if (!this._armRest) return;
    for (const name in this._armRest) {
      const bone = this.model.getObjectByName(name);
      if (!bone) continue;
      _leanQuat.copy(this._armRest[name]).invert().multiply(bone.quaternion);
      // Угол отклонения от покоя; за потолок не выходим — вывернутая рука
      // читается поломкой, а не силой
      const ang = 2 * Math.acos(Math.min(1, Math.abs(_leanQuat.w)));
      const A = CONFIG.player.anim.strikeLean;
      const lim = ang > 1e-4 ? Math.min(k, 1 + (A.armMaxAdd / ang)) : 1;
      _leanParent.set(0, 0, 0, 1).slerp(_leanQuat, lim);
      bone.quaternion.copy(this._armRest[name]).multiply(_leanParent);
    }
  }


  _applyBone(bone, yaw, pitch, roll = 0) {
    if (!bone) return;
    if (Math.abs(yaw) < 1e-4 && Math.abs(pitch) < 1e-4 && Math.abs(roll) < 1e-4) return;
    _poseEuler.set(pitch, yaw, roll, 'YXZ');
    _poseQuat.setFromEuler(_poseEuler);
    bone.quaternion.multiply(_poseQuat);
  }

  // Досрочно погасить одноразовый клип (вбрасывание доиграло, вратарь выпустил
  // мяч). Гасим ЧЕРЕЗ менеджер весов: если обнулить `oneShot` снаружи, его вес
  // останется висеть, а шаговые ступени начнут подниматься независимо —
  // суммарный вес просядет ниже единицы, и three.js подмешает позу покоя.
  cancelOneShot() {
    this.endOneShot();
  }

  // Клип касания по ВИДУ действия и по бьющей ноге.
  //
  // Ногу игра уже выбирает физически (kickFoot: мяч слева от корпуса — бьёт
  // левая), но анимация об этом раньше не знала и всегда играла `kick` —
  // клип, который машет ЛЕВОЙ. Теперь под правую ногу идут `kick_run` или
  // `penalty`, и удар наконец совпадает с тем, что решила игра.
  // Внутри подходящей группы вариант выбирается случайно — два одинаковых
  // паса подряд выглядят как повтор кадра.
  playStrike(kind) {
    const table = CONFIG.player.anim.strike[kind==='chip' ? 'pass' : kind];
    if (!table) { this.playOneShot('kick', 1.2, 0.16); return; }
    const foot = (this.lastKick && this.lastKick.foot) || this.dominantFoot;
    let list = table.filter((v) => this.actions[v.clip] && (!v.foot || v.foot === foot));
    if (!list.length) list = table.filter((v) => this.actions[v.clip]);
    if (!list.length) { this.playOneShot('kick', 1.2, 0.16); return; }
    const v = list[Math.floor(matchRandom.next() * list.length)];
    const mark = CONFIG.player.anim.contact[v.clip];
    const grounded = this.steps && (!this.isKeeper || this.atFeet) && !this.feint && !this.aerialStrike &&
      kind !== 'heel' && kind !== 'volley' && mark != null;
    this.playOneShot(v.clip, v.rate, grounded ? mark : v.at, v.end ?? null, grounded ? 0 : null);
    if (grounded) {
      this.steps.strike(this, kind, v.foot || foot);
      // На высокой или уже ушедшей передаче контакт не строится. В этом
      // случае оставшемуся клипу нужен обычный вход из бега.
      if (!this.steps.kick) this.poseBlend.begin(blendTime('strike'));
    }
  }

  // --- Поза для повтора (src/replay.js) ---
  // Повтор не пересчитывает игру: он расставляет тела и вручную ставит кадр
  // анимации. Клип не «играет», а замирает на записанном времени — поэтому
  // замедление остаётся замедлением, а не ускоренной перемоткой ног.
  setReplayPose(clipName, clipTime) {
    if (!this.mixer) return;
    const a = this.actions[clipName];
    if (!a) return;
    // Шаговые ступени постоянно играют с весами — на повторе их надо погасить,
    // иначе записанная поза смешалась бы с живым бегом
    if (this.loco) {
      for (const n in this.loco) {
        const e = this.loco[n];
        e.w = 0;
        if (e.a !== a) e.a.setEffectiveWeight(0);
      }
      this.oneShotW = 0;
    }
    if (this.currentAction && this.currentAction !== a) {
      this.currentAction.setEffectiveWeight(0);
    }
    if (this.fadingOneShot && this.fadingOneShot !== a) {
      this.fadingOneShot.setEffectiveWeight(0);
    }
    a.enabled = true;
    a.setEffectiveWeight(1);
    a.paused = true;
    a.timeScale = 1;
    a.play();
    a.time = clipTime;
    this.currentAction = a;
    this.currentName = clipName;
    // Повтор расставляет позы напрямую, и «предыдущая поза» на монтажном стыке
    // ракурсов — чужая: без сброса поправка тянула бы её через новый план
    if (this.poseBlend) this.poseBlend.reset();
    this.poseBlend.mix(this.mixer, 0); // применить позу без продвижения времени
  }

  // Выход из повтора: клипы снова играют сами
  endReplayPose() {
    this.setCheer(0);
    if (!this.mixer) return;
    // Сброс кольца возможен прямо на ударе, ещё до показа повтора.
    // Если забыть активный клип с весом 1, его последний кадр будет
    // подмешиваться и к следующему замыканию, меняя высоту встречи.
    for (const name in this.actions) {
      const action = this.actions[name];
      action.paused = false;
      if (action.loop===THREE.LoopOnce && action.isScheduled()) {
        action.setEffectiveWeight(0);
        action.stop();
      }
    }
    if (this.steps) this.steps.volley=this.steps.header=null;
    this.oneShot = null;
    this.oneShotUntil = null;
    this.oneShotW = 0;
    this.fadingOneShot = null;
    // Ступени лестницы снова в игре: без play() они остались бы «мёртвыми»
    // после setReplayPose, и живой игрок замер бы в позе последнего повтора
    if (this.loco) {
      for (const n in this.loco) {
        const e = this.loco[n];
        e.w = 0;
        e.a.paused = false;
        e.a.enabled = true;
        e.a.setEffectiveWeight(0);
        e.a.play();
      }
    }
    this.currentName = null; // следующий кадр сам выберет бег/idle
  }

  keeperFeet(active) {
    if(!this.isKeeper || !!this.atFeet===active)return;
    this.atFeet=active;
    this.feint=null;
    this.poseBlend?.begin(.13);
    this.steps=active ? this.fieldSteps : this.gloveSteps;
    this.steps?.reset();
  }

  reset(x = -3, z = 0, rot = Math.PI / 2) {
    this.slip=null;
    this.testedTurn=false;
    this.gripUntil=0;
    if(this.atFeet)this.keeperFeet(false);
    this.scanTarget=null;
    this.goalReaction=0;
    this.gesture=null;
    this.duel=null;
    this.brace=this.challenge=null;
    this.callAfter=0;
    this.setCheer(0);
    this.group.position.set(x, 0, z);
    // Очищаем скорость узлов. Переход на новую точку поля за один кадр
    // дал бы волосам такой же импульс, как резкий рывок головой.
    if (this.hair) this.hair.reset();
    this.steps?.reset();
    this.cloth?.reset();
    this._faceLockT = 0;
    this.gkOrder = false;
    this.gk = null;
    this.guarding = false;
    // И память о прошлой позе: после розыгрыша с центра она уже ложь
    if (this.poseBlend) this.poseBlend.reset();
    this.vel.set(0, 0, 0);
    this.rot = rot;
    this.kickCooldown = 0;
    this.hasBall = false;
    this.controlling = false;
    this.pendingStrike = null;
    this.strikeContactLock = false;
    this.chargeRun = false;
    this.dribbleTouchCd = 0;
    this.touchFoot = 0;
    this.touchCd = this.touchPeriod = this.touchSpeed = 0;
    this.keptTouch = false;
    this.dribbleDir = null;
    this.ballApproach = null;
    this.ownEpisodeT = 0;
    this.aerialStrike = null;
    this._eatEdge = { shot: false, pass: false, through: false };
    this.shotSpent = false; // это удержание УДАРА уже отправило мяч с лёта
    this.sprintBoost = 0;
    this.jumpT = 0;
    this.jumpAge = 0;
    this.jumpDelay = 0;
    this.jumpRise = CONFIG.player.aerial.jumpRise;
    this.jumpFall = CONFIG.player.aerial.jumpFall;
    this.jumpHeight = null;
    this.oneShotUntil = null;
    this.trapCushion = 0;
    this.lastTrapPart = this.airPose = null;
    this.diveT = 0;
    this.diveDir = null;
    this.diveFace = null;
    this.diveTilt = null;    // амплитуда РУЧНОГО наклона корпуса в броске
    this.downT = 0;
    this.downDur = 0;
    this.downTiltAmp = null;
    this._gotUp = false;
    // ФАЗУ ПАДЕНИЯ ОБЯЗАТЕЛЬНО ГАСИТЬ ВМЕСТЕ С downT, И ВМЕСТЕ С НЕЙ — КЛИП.
    // Цепочку trip → fallen → getup ведёт `_updateFall`, а он вызывается
    // только пока downT > 0. Обнулить таймер, оставив фазу и лежачий клип на
    // костях, значит выпустить игрока на розыгрыш ползущим по газону: ноги
    // бегут, поза лежачая, и сама она уже никогда не сменится (фидбек Олега
    // 28.07.2026 — «до конца матча карабкается»). Расстановка после гола,
    // аута и любого свистка идёт именно через reset.
    this._fallPhase = this.fall = null;
    this._landT = 0;
    this._diveLiftEnd = 0;
    this.cancelOneShot();
    this.challengeCd = 0;
    // ФИНТ ГАСИМ ВМЕСТЕ С ФАЗОЙ ПАДЕНИЯ И ПО ТОЙ ЖЕ ПРИЧИНЕ: он держит руль
    // и потолок скорости, а после свистка мяч уже в другом месте — игрок
    // уехал бы с розыгрыша по курсу прошлого разворота. Обыгранность
    // защитника (ai.feint) тоже: расстановка стирает эпизод целиком
    this.feint = null;
    this.feintCd = 0;
    if (this.ai) this.ai.feint = null;
    this.tackleT = 0;
    this.tackleDir = null;
    this.tackleHit = false;
    this.tacklePlay = null;
    this.tackleFoul = false;
    this.tackleCd = 0;
    this.tackleSpeed = 0;
    this.runCd = 0;          // кулдаун рывка без мяча (ресёрч 15: 5–6 с)
    this.slideRecover = false;
    this._tackleVictim = null;
    this.slideFinish = null;
    this._slideCd = 0;
    // Поза удара при телепорте не переносится: розыгрыш с центра или
    // расстановка под стандарт не должны застать игрока с наклоном и скруткой
    // от прошлого касания (то же правило, что у узлов причёски)
    this._leanWant = null;
    this._leanT = 0;
    this._leanPost = 0;
    this._leanP = 0;
    this._leanR = 0;
    this._leanA = 0;
    this._leanW = 0;
    this.group.position.y = 0;
    this.group.rotation.x = 0;
    if (this.ai) {
      this.ai.onBall = false;
      this.ai.jockey = false;
      this.ai.dribDir = null;  // мозг AI начинает с чистого листа
      this.ai.holding = false; // кипер не «держит» несуществующий мяч
      this.ai.holdAge = 0;
      this.ai.act = null;
      this.ai.dropkickStarted = false;
    }
    this.group.rotation.y = rot;
    this.shadow.position.x = x;
    this.shadow.position.z = z;
  }

  get facing() {
    return new THREE.Vector3(Math.sin(this.rot), 0, Math.cos(this.rot));
  }

  // Середина кистей скелета в мировых координатах — точка «мяч в руках».
  // null, пока модель не загрузилась (остаёмся на капсуле-фолбэке)
  handsWorldPoint(out) {
    if (!this.model) return null;
    if (this._handL === undefined) {
      this._handL = this.model.getObjectByName('mixamorigLeftHand') || null;
      this._handR = this.model.getObjectByName('mixamorigRightHand') || null;
    }
    if (!this._handL || !this._handR) return null;
    this._handL.getWorldPosition(_handA);
    this._handR.getWorldPosition(_handB);
    return out.copy(_handA).add(_handB).multiplyScalar(0.5);
  }

  // Точка удара в мировых координатах: носок бьющей ноги (клип `kick` бьёт
  // ЛЕВОЙ, клип `tackle` метёт ПРАВОЙ — проверено по риггу) или голова.
  // Нужна, чтобы в кадре контакта мяч оказался ровно на бутсе/лбу, а не
  // «примерно рядом с игроком». null, пока модель не загрузилась.
  strikePointWorld(styleName, out) {
    if (!this.model) return null;
    if (this._bootBone === undefined) {
      this._bootBone = this.model.getObjectByName('mixamorigLeftToeBase') || null;
      this._headBone = this.model.getObjectByName('mixamorigHead') || null;
      this._slideBone = this.model.getObjectByName('mixamorigRightToeBase') || null;
    }
    // ТОЧКА УДАРА ОПРЕДЕЛЯЕТСЯ КЛИПОМ, А НЕ СТИЛЕМ (правка 28.07.2026).
    //
    // Раньше здесь стоял `_bootBone`, то есть ЛЕВЫЙ носок, потому что клип
    // `kick` левоногий, — и он же выдавался за точку удара ЛЮБОГО волея. А
    // высокий волей играет коленом (`knee_r`/`knee_l`), и левый носок в этом
    // клипе всё время лежит на газоне: замер дал его максимальную высоту
    // 0.003 м за весь клип. Дальше срабатывала проверка промаха (missRadius),
    // и удар молча отменялся.
    //
    // Цена этой одной строки, замерена на изолированном стенде (21 фигура
    // заморожена, 35 одинаковых подач): ДО — 11 промахов из 35, и ВСЕ 11
    // коленом, то есть 38 % высоких волеев отменялись; ПОСЛЕ — 0 из 35.
    // Расстояние от БЬЮЩЕГО колена до мяча в тех «промахах» было 0.42…0.83 м:
    // колено стояло на мяче.
    const clip = this.currentName;
    const volley = styleName==='volley' && this.steps?.volley;
    const nod = styleName==='header' && this.steps?.header;
    if (nod?.ready && nod.strike===this.aerialStrike) return out.copy(nod.point);
    // Замыкание проверяется до движения игрока. Расчёт дальности и
    // конкуренция за верховой мяч используют исходную точку клипа.
    if (volley?.ready && volley.strike===this.aerialStrike && clip===volley.strike.clipName) {
      out.copy(volley.point);
      out.y=Math.max(out.y,CONFIG.ball.radius);
      return out;
    }
    const bone = (volley && volley.strike.clipName===clip && !this.aerialStrike &&
      this.steps.limbs[volley.side===1 ? 0 : 1].toe) ||
      (clip && this._pointBone(clip)) ||
      (styleName === 'header' ? this._headBone
        : (styleName === 'tackle' || styleName === 'bicycle') ? this._slideBone
          : this._bootBone);
    if (!bone) return null;
    bone.getWorldPosition(out);
    const head = bone === this._headBone;
    if (!head) out.y = Math.max(out.y, CONFIG.ball.radius);
    return out;
  }

  // Какая кость бьёт в этом клипе. Таблица, а не догадка: имя клипа про ногу
  // говорит честно, а имя стиля («volley») не говорит ничего.
  _pointBone(clip) {
    if (!this._pointBones) {
      const g = (n) => this.model.getObjectByName(n) || null;
      const lToe = g('mixamorigLeftToeBase');
      const rToe = g('mixamorigRightToeBase');
      const head = g('mixamorigHead');
      this._pointBones = {
        kick: lToe,                                  // левоногий тычок
        kick_r: rToe, kick_run: rToe, penalty: rToe,
        volley_drive: rToe,                          // силовой волей
        // Зеркальные клипы (src/mirror.js) бьют ЛЕВОЙ — точка удара своя
        kick_run_l: lToe, penalty_l: lToe, volley_drive_l: lToe,
        knee_r: g('mixamorigRightLeg'),               // высокий волей — КОЛЕНО
        knee_l: g('mixamorigLeftLeg'),
        header: head, header2: head,
        tackle: rToe, tackle2: rToe, bicycle: rToe,
        // Ножницы — тот же клип, что удар через себя, и бьёт та же нога;
        // пятка бьёт носком своего обратного клипа (heel_r собран из kick_r)
        scissor: rToe, heel_r: rToe, heel_l: lToe,
      };
    }
    return this._pointBones[clip] || null;
  }

  // ===== КАСАНИЕ СПИНОЙ К ЦЕЛИ: ПЯТКА / НОЖНИЦЫ / ЧЕРЕЗ СЕБЯ =====
  //
  // Общая точка входа для НАЗЕМНОГО касания (пас, удар, вынос). Верховое
  // замыкание идёт своей дорогой — там стиль выбирает `beginAerialStrike`,
  // потому что клип там подгоняется под прогноз встречи с мячом.
  //
  // Возвращает null (бей как обычно) или описание трюка:
  //   { kind, clip, foot, powerK, liftK, spread, missed }
  // При `missed` мяч не трогается вовсе — игрок машет ногой мимо. Это не
  // поблажка симулятору, а прямая просьба заказчика: «игрок может, как и при
  // обычных ударах при прострелах, не попасть по мячу или не успеть».
  trickTouch(dirX, dirZ, ball) {
    const T = CONFIG.player.trick;
    if (!T || !T.enabled) return null;
    // На стандарте трюков не бывает: мяч стоит, время есть, и промах по нему
    // читался бы поломкой. Розыгрыш и так ставит игрока лицом к цели, но
    // условие явное — чтобы будущий стандарт не пришлось вспоминать
    const m = this.team && this.team.match;
    if (m && (m.state === 'restart' || m.state === 'kickoff')) return null;
    const bp = ball.mesh.position;
    // Угол между тем, куда игрок СМОТРИТ, и тем, куда полетит мяч. Считаем от
    // взгляда, а не от позиции ворот: развернуться игрок не успевает именно
    // относительно своего текущего корпуса
    const f = this.facing;
    const cos = f.x * dirX + f.z * dirZ;
    if (cos > Math.cos((T.angleFrom * Math.PI) / 180)) return null;
    // Мяч выше пятки, но не в воздухе — это дело замыкания (aerial), не наше
    if (bp.y > T.heelMaxY) return null;
    const foot = this.kickFoot(ball);
    const clip = foot === 'L' ? 'heel_l' : 'heel_r';
    if (!this.actions[clip]) return null;
    const rel = Math.hypot(ball.vel.x - this.vel.x, ball.vel.z - this.vel.z);
    const miss = Math.min(T.missMax,
      T.missBase + T.missPerY * Math.max(0, bp.y - CONFIG.ball.radius) + T.missPerRel * rel);
    return {
      kind: 'heel',
      clip,
      foot,
      powerK: T.heelPower,
      liftK: T.heelLift,
      spread: T.heelSpread,
      missed: matchRandom.next() < miss,
    };
  }

  // Исполнить трюковое касание. Возвращает true, если касание СОСТОЯЛОСЬ и
  // мяч уже отправлен; false — если игрок промахнулся (мяч не тронут).
  // Корпус при трюке НЕ доворачивается: он и так стоит правильно — спиной к
  // цели, — а прежний доворот на 180° и был тем самым «выворачиванием».
  playTrick(trick, ball, dir, power, lift, curl = 0, sound='pass', top=0) {
    const P = CONFIG.player;
    this.lastKick = { foot: trick.foot, contact: trick.kind };
    this.playHeel(trick, Math.atan2(dir.x, dir.z));
    this.ownEpisodeT = 0;
    if (trick.missed) {
      // Отмашка вхолостую: мяч летит дальше, а игрок занят клипом. Пауза
      // короче обычного кулдауна — эпизод не должен вставать из-за неудачи
      this.kickCooldown = CONFIG.player.trick.missCooldown;
      return false;
    }
    this.kickCooldown = P.kickCooldown;
    // Разброс направления: бьёшь вслепую, за спину
    const a = ((matchRandom.next() - 0.5) * 2 * trick.spread * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    return this.sendBall(ball,
      { x: dir.x * ca - dir.z * sa, z: dir.x * sa + dir.z * ca },
      power * trick.powerK,
      lift * (trick.liftK != null ? trick.liftK : 1),
      curl,
      sound,
      0,
      top,
    );
  }

  // Мяч уходит в этом же такте, поэтому пятка встречает его сразу, а вторая
  // нога продолжает бег. Клип остаётся вратарю и мячу выше колена.
  playHeel(trick, aim) {
    const A = CONFIG.player.anim;
    this.playOneShot(trick.clip, 1, A.contact[trick.clip], A.clipEnd[trick.clip], 0);
    this.steps?.strike(this, 'heel', trick.foot, { aim, over: trick.missed });
    if (!this.steps?.kick) this.poseBlend?.begin(blendTime('strike'));
  }

  // ===================== ФИНТЫ (правило с 31.07.2026) =====================
  //
  // Пять движений эпохи на одной кнопке (Shift / LT). Какое именно — решает
  // СЕКТОР СТИКА ОТНОСИТЕЛЬНО КУРСА, а не относительно взгляда: финт это
  // разрыв ритма бега, и «вбок» означает вбок от того, куда я еду. На
  // развороте взгляд и курс расходятся, и по взгляду секторы врали бы.
  //
  // Три вещи, на которых стоит вся система.
  //
  // 1. Направление обмана и последующий рывок заданы в координатах поля.
  //    Плечи, таз и стопы показывают их даже пока игрок меняет курс.
  //
  // 2. ЛОЖНЫЙ ВЕКТОР — ЭТО ТО, ЧЕГО ЖДЁТ ЗАЩИТНИК, а не «куда махнула нога».
  //    У степовера он вбок, у разворота — ПРОДОЛЖЕНИЕ КУРСА (защитник ждёт,
  //    что я побегу дальше), у проброса мимо — сторона, куда ушёл МЯЧ (за ним
  //    защитник и тянется, а игрок обегает с другой), у ложного удара — створ.
  //
  // 3. ФИНТ МОЖЕТ НЕ УДАТЬСЯ, и провал рождается из ситуации: быстрый мяч,
  //    опека вплотную, техника игрока. Провалившийся финт МЯЧ ТЕРЯЕТ — толчок
  //    выходит сильнее и мимо, и защитники ничего не покупают.
  //
  // Вправо при взгляде в +Z — это −X (right = forward × up), поэтому
  // right = (−course.z, course.x). Формула выведена и проверена в проекте
  // трижды (updateLoco, бросок вратаря), берём её один в один.

  // Какой финт заказан. stick — направление ввода (или null), opts.fake —
  // ложный удар (Shift + кнопка удара). Возвращает имя движения.
  feintKind(stick, opts = {}) {
    const F = CONFIG.player.feint;
    if (opts.fake) return 'fake';
    const sl = stick ? Math.hypot(stick.x, stick.z) : 0;
    if (sl <= F.stickDead) return 'step';
    const c = this._feintCourse();
    const cosT = Math.max(-1, Math.min(1, (stick.x / sl) * c.x + (stick.z / sl) * c.z));
    const deg = (Math.acos(cosT) * 180) / Math.PI;
    if (deg >= F.turnFrom) return 'roul';
    if (deg >= F.sideFrom) return 'croq';
    return 'past';
  }

  // Курс: куда игрок ЕДЕТ. Стоя на месте курсом становится взгляд
  _feintCourse() {
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (sp > 0.6) return { x: this.vel.x / sp, z: this.vel.z / sp };
    const f = this.facing;
    return { x: f.x, z: f.z };
  }

  // Можно ли сейчас финтить: мяч у ноги, ничего не мешает
  canFeint(ball) {
    const F = CONFIG.player.feint;
    const P = CONFIG.player;
    if (!F.enabled || this.feint || this.feintCd > 0) return false;
    if (this.downT > 0 || this.diveT > 0 || this.tackleT > 0) return false;
    if (this.aerialStrike || this.slideRecover) return false;
    const m = this.team && this.team.match;
    // На стандарте финтов не бывает — по той же причине, что и трюков:
    // мяч стоит, время есть, и промах по нему читался бы поломкой
    if (m && (m.state === 'restart' || m.state === 'kickoff')) return false;
    const bp = ball.mesh.position;
    const pos = this.group.position;
    if (bp.y > P.kickMaxBallY) return false;
    if (this.isToucher === false) return false;
    return Math.hypot(bp.x - pos.x, bp.z - pos.z) < P.controlKeepRadius;
  }

  // Заказать финт. Возвращает true, если движение началось.
  tryFeint(ball, stick = null, opts = {}) {
    if (!this.canFeint(ball)) return false;
    const F = CONFIG.player.feint;
    const P = CONFIG.player;
    const kind = opts.kind || this.feintKind(stick, opts);
    const cfg = F[kind];
    if (!cfg) return false;

    const pos = this.group.position;
    const bp = ball.mesh.position;
    const c = opts.course || this._feintCourse();
    const rx = -c.z;
    const rz = c.x;                       // единичный вектор ВПРАВО от курса
    const sl = stick ? Math.hypot(stick.x, stick.z) : 0;
    const sx = sl > F.stickDead ? stick.x / sl : 0;
    const sz = sl > F.stickDead ? stick.z / sl : 0;

    // Сторона: +1 вправо от курса, −1 влево.
    //
    // СТИК РЕШАЕТ, ТОЛЬКО ЕСЛИ В НЁМ ЕСТЬ БОКОВАЯ СОСТАВЛЯЮЩАЯ. Первая
    // редакция брала `Math.sign(sx·rx + sz·rz) || 1` при любом стике — а у
    // чистого «вперёд» эта проекция РОВНО НОЛЬ, и `|| 1` слепо выбирал право.
    // Трасса поймала последствие: защитник стоял справа, мяч отправляли туда
    // же, он забирал его на пятом кадре, и проброс мимо не удавался НИ РАЗУ
    // (0 обыгранных эпизодов из 20). Без бокового намерения сторону выбирает
    // обстановка, а не знак нуля.
    const latIn = sl > F.stickDead ? sx * rx + sz * rz : 0;
    let side = opts.side || (Math.abs(latIn) > 0.25 ? Math.sign(latIn) : 0);
    const near = this._nearestOpponent();
    if (!side) {
      // Финт продают тому, кто рядом, — значит и в его сторону
      side = near ? (Math.sign((near.p.group.position.x - pos.x) * rx +
        (near.p.group.position.z - pos.z) * rz) || 1) : 1;
    }

    // Ложный вектор — то, чего ждёт защитник (см. шапку)
    let fx = rx * side;
    let fz = rz * side;
    let go = { x: c.x, z: c.z };
    let via = null;
    let spin = 0;
    let ballVel = null;                 // скорость мяча после толчка, м/с
    const sp = Math.hypot(this.vel.x, this.vel.z);

    const auto=opts.source==='auto';
    if (cfg.travel) {
      go=sl>F.stickDead ? {x:sx,z:sz} : {x:c.x,z:c.z};
      fx=-rx*side;fz=-rz*side;
      if(kind==='half')spin=Math.acos(THREE.MathUtils.clamp(c.x*go.x+c.z*go.z,-1,1));
      ballVel=gatherBall(this,ball,kind,c,side,auto);
    } else if (kind === 'croq') {
      // Уходим В сторону стика, продаём ПРОТИВОПОЛОЖНУЮ
      go = sl > F.stickDead ? { x: sx, z: sz } : { x: rx * side, z: rz * side };
      fx = -rx * side;
      fz = -rz * side;
      // МЯЧ ЕДЕТ ВМЕСТЕ С ИГРОКОМ, плюс боковой сдвиг РОВНО СО СКОРОСТЬЮ ЕГО
      // БОКОВОГО ШАГА. Крокета — это перевод ПОД СОБОЙ: мяч и игрок обязаны
      // прийти в одну точку, а значит и ехать вбок они обязаны одинаково.
      // Три редакции промахнулись мимо этого по-разному: 5.4 м/с вбок плюс
      // доля бега дали разрыв 10.35 м, точка по баллистике паса — 3.34 м и
      // 40 % потерь, «сдвиг за время движения» (5.6 м/с) — 5.22 м, потому что
      // сам игрок вбок быстрее `side` не едет и просто не поспевал за мячом.
      const lane = ((bp.x-pos.x)*rx+(bp.z-pos.z)*rz)*side;
      const speed = cfg.side - THREE.MathUtils.clamp(lane/cfg.push,-1.35,1.35);
      ballVel = {
        x: this.vel.x * cfg.carry + go.x * speed,
        z: this.vel.z * cfg.carry + go.z * speed,
      };
    } else if (kind === 'roul') {
      // Разворот: выходим ПО СТИКУ, а защитник ждёт продолжения курса
      go = { x: sx, z: sz };
      fx = c.x;
      fz = c.z;
      spin = (cfg.spin * Math.PI) / 180;
    } else if (kind === 'past') {
      // Мяч мимо защитника с ОДНОЙ стороны, игрок с ДРУГОЙ
      const def = this._feintBlocker(c, cfg);
      // Сторону мяча выбирает СТИК, если человек показал её явно; иначе —
      // геометрия: мяч катится в ту сторону, куда защитник смещён ОТ МОЕЙ
      // ЛИНИИ, а я иду по своей и обхожу его с другой. Так обоим достаётся
      // кратчайший путь, и мяч гарантированно проходит мимо него, а не в него
      let bs = side;
      if (def && !Math.abs(latIn)) {
        const dp0 = def.group.position;
        const q = (dp0.x - pos.x) * rx + (dp0.z - pos.z) * rz;
        bs = Math.abs(q) > 0.35 ? Math.sign(q) : (this._freeSide(def, c) || side);
      }
      const bx = rx * bs;
      const bz = rz * bs;
      fx = bx;                            // защитник тянется ЗА МЯЧОМ
      fz = bz;
      // ТОЧКА СХОДА считается ЧЕСТНОЙ БАЛЛИСТИКОЙ КАЧЕНИЯ, а не «толчком
      // посильнее». Первая редакция задавала мячу 7.5 м/с плюс доля бега —
      // замер поймал это сразу: мяч уезжал на 14–20 м, то есть не «мимо
      // защитника», а в аут. Скорость берём из той же формулы, что у паса
      // (v0 = приход + λ·d), и мяч приходит в точку схода на своих ногах
      let tx;
      let tz;
      if (def) {
        const dp = def.group.position;
        via = {
          x: dp.x - bx * cfg.manGap + c.x * 0.6,
          z: dp.z - bz * cfg.manGap + c.z * 0.6,
        };
        tx = dp.x + bx * cfg.ballGap + c.x * cfg.behind;
        tz = dp.z + bz * cfg.ballGap + c.z * cfg.behind;
      } else {
        // Некого обыгрывать — честный «прокинул и побежал» по курсу
        tx = pos.x + c.x * cfg.behind + bx * 0.8;
        tz = pos.z + c.z * cfg.behind + bz * 0.8;
      }
      const dl = Math.hypot(tx - bp.x, tz - bp.z) || 1;
      // Приход тем быстрее, чем быстрее бежит игрок: мяч не имеет права
      // умереть до его прихода, но и убежать от него не должен
      const arrive = cfg.arrive + sp * cfg.arriveRun;
      const v0 = Math.min(cfg.ballMax, passPower(dl, arrive));
      ballVel = { x: ((tx - bp.x) / dl) * v0, z: ((tz - bp.z) / dl) * v0 };
      go = { x: c.x, z: c.z };
    } else if (kind === 'fake') {
      // Ложный удар: защитник ждёт мяч в створе и бросается в блок
      const aim = this._strikeAimDir(pos.x, pos.z);
      fx = aim.x;
      fz = aim.z;
    }

    // ПРОВАЛ. Считается ДО толчка: провалившийся финт отдаёт мяч сильнее и
    // мимо, а защитники ничего не покупают — они прочли движение
    const FA = F.fail;
    const rel = Math.hypot(ball.vel.x - this.vel.x, ball.vel.z - this.vel.z);
    const press = near ? Math.max(0, 1 - near.d / FA.pressRange) : 0;
    const skill = this.ability!==NEUTRAL ? this.ability.feint : (this.look?.touch ?? .5);
    let risk = FA.base + FA.relAdd * Math.min(1, rel / FA.relRef) + FA.pressAdd * press;
    risk *= Math.max(0.25, 1 - FA.skillK * (skill - 0.5) * 2);
    // Помощь не добавляет случайной потери. Её можно прервать и отобрать мяч.
    const failed = !auto && matchRandom.next() < Math.min(FA.maxOut, risk);

    if (ballVel) {
      let vx = ballVel.x;
      let vz = ballVel.z;
      if (failed) {
        const a = ((matchRandom.next() * 2 - 1) * FA.spread * Math.PI) / 180;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        vx = (ballVel.x * ca - ballVel.z * sa) * FA.pushK;
        vz = (ballVel.x * sa + ballVel.z * ca) * FA.pushK;
      }
      if (this.team?.match.contact?.(this)===false) return false;
      ball.onTouch?.(Math.hypot(vx-ball.vel.x,vz-ball.vel.z),true);
      ball.vel.x = vx;
      ball.vel.z = vz;
      ball.spin = 0;
      ball.afterTouch = 0;
    }

    this.feint = {
      source:opts.source||'button', auto,
      kind, cfg, side, go, via, spin, spinLeft: spin, failed, course:c,
      cooldown:this.kickCooldown, owner:this.team?.match?.lastTouch,
      foot:this.kickFoot(ball)==='L' ? 1 : -1,
      t: cfg.dur, dur: cfg.dur, fake: { x: fx, z: fz },
    };
    this.lastFeint = kind;
    if (auto) {
      this.team.autoDelay=F.help.gap;
      this.team.autoDone=true;
      this.team.bump?.('autoFeint');
    } else if(opts.source==='stick') this.team.bump?.('stickFeint');
    this.feintCd = F.cooldown * (failed ? FA.cooldownK : 1) + cfg.dur;
    // Липкое ведение на время финта молчит — иначе оно в тот же кадр вернуло
    // бы мяч под ногу и никакого проброса не случилось бы
    this.kickCooldown = Math.max(this.kickCooldown, cfg.dur);
    // …но мяч остаётся НАШИМ: эпизод владения держит владение в updateToucher,
    // пока игрок ближайший к своему отпущенному мячу
    this.ownEpisodeT = P.approach.episodeGrace;
    this.dribbleDir = null;
    this.cancelBallApproach();
    this.pendingStrike = null;
    // Переступание продолжает текущий шаг. Ничего не перематываем в кадр пенальти.
    if (this.steps?.balance) {
      this.endOneShot();
      if(cfg.travel || spin || kind==='croq') {
        this.poseBlend?.begin(0);
        this.steps.feint.start(this,this.steps);
      } else this.poseBlend?.begin(kind==='fake' ? .116 : .066);
      this.steps.kick = null;
      this.steps.first.reset();
      this.steps.dribble.reset();
    }
    if (!failed) this.sellFeint(fx, fz, cfg.sell);
    if (this.team && this.team.bump) this.team.bump(failed ? 'feintFail' : 'feint');
    return true;
  }

  _nearestOpponent() {
    if (!this.team || !this.team.opponents) return null;
    const pos = this.group.position;
    let best = null;
    let bd = Infinity;
    for (const o of this.team.opponents) {
      if (o.isKeeper || o.downT > 0) continue;
      const op = o.group.position;
      const d = Math.hypot(op.x - pos.x, op.z - pos.z);
      if (d < bd) { bd = d; best = o; }
    }
    return best ? { p: best, d: bd } : null;
  }

  // Защитник, перекрывший курс: ближайший в конусе впереди
  _feintBlocker(c, cfg) {
    if (!this.team || !this.team.opponents) return null;
    const pos = this.group.position;
    let best = null;
    let bd = Infinity;
    for (const o of this.team.opponents) {
      if (o.isKeeper || o.downT > 0) continue;
      const op = o.group.position;
      const rx = op.x - pos.x;
      const rz = op.z - pos.z;
      const d = Math.hypot(rx, rz) || 1;
      if (d > cfg.range) continue;
      if ((rx * c.x + rz * c.z) / d < cfg.cos) continue;
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }

  // С какой стороны от защитника свободнее: туда и катим мяч
  _freeSide(def, c) {
    const dp = def.group.position;
    const rx = -c.z;
    const rz = c.x;
    let score = 0;
    for (const o of this.team.opponents) {
      if (o === def || o.isKeeper) continue;
      const op = o.group.position;
      const d = Math.hypot(op.x - dp.x, op.z - dp.z);
      if (d > 8) continue;
      const s = Math.sign((op.x - dp.x) * rx + (op.z - dp.z) * rz);
      score -= s * (8 - d);              // где соперники — там теснее
    }
    return Math.sign(score) || 1;
  }

  // ===== ПРОДАЖА ФИНТА ЗАЩИТНИКАМ =====
  // Не «защитник выключается», а СМЕЩЕНИЕ ЦЕЛИ и потеря темпа: он переносит
  // вес не туда. Клюёт только тот, кто на меня СМОТРИТ и достаточно близко,
  // и заметно реже — сдерживающий (jockey): «не выбрасывайся на финт» — это
  // и есть смысл сдерживания, а теперь ещё и его награда.
  sellFeint(fx, fz, strength = 1) {
    const R = CONFIG.player.feint.read;
    if (!this.team || !this.team.opponents) return 0;
    const pos = this.group.position;
    let bought = 0;
    for (const o of this.team.opponents) {
      if (o.isKeeper || o.downT > 0 || o.tackleT > 0) continue;
      const op = o.group.position;
      const dx = pos.x - op.x;
      const dz = pos.z - op.z;
      const d = Math.hypot(dx, dz);
      if (d > R.range || d < 0.01) continue;
      const ux = dx / d;
      const uz = dz / d;
      // ФИНТ ПОКУПАЕТ ТОТ, КТО СО МНОЙ ИГРАЕТ, а не только тот, кто на меня
      // СМОТРИТ. Проверка по одному `facing` выглядела строгой и правильной, а
      // на деле вырезала главного клиента: полевой игрок разворачивается ПО
      // ХОДУ ДВИЖЕНИЯ (aiUpdate), и сдерживающий защитник, пятящийся к своим
      // воротам, формально смотрит ОТ меня — ровно та же грабля, из-за которой
      // вратарь стоял спиной к полю (28.07.2026). Замер по трассе одного
      // эпизода: защитник в 1.86 м, идущий на мяч, финт не покупал ВООБЩЕ.
      // Занятый мной (первый защитник или мой опекун) видит меня по
      // построению — ему разворот корпуса не нужен.
      const engaged = o.team &&
        (o.team.chaser === o || (o.team.marks && o.team.marks.get(o) === this));
      if (!engaged && o.facing.x * ux + o.facing.z * uz < R.faceCos) continue;
      const rated = o.ability && o.ability!==NEUTRAL;
      // При отступлении важна скорость сближения. Если защитник бежит
      // назад медленнее форварда, времени на чтение движения всё меньше.
      const closing = (o.vel.x - (rated ? this.vel.x : 0))*ux + (o.vel.z - (rated ? this.vel.z : 0))*uz;
      const skill = rated ? o.ability.anticipate : (o.look?.touch ?? .5);
      const dribble = this.ability?.feint ?? .5;
      let p = R.base * strength *
        Math.pow(Math.max(0, 1 - d / R.range), R.falloff) *
        (1 + R.closingK * Math.max(0, closing)) *
        Math.max(0.2, 1 + R.skillK * (dribble - skill) * 2);
      if (o.ai && o.ai.jockey) p *= R.jockeyK;
      if (matchRandom.next() >= p) continue;
      if (!o.ai) o.ai = { decideCd: 0, dribDir: null };
      o.ai.feint = { x: fx, z: fz, t: R.recover, dur: R.recover };
      bought++;
    }
    return bought;
  }

  // Кадр финта. Возвращает {x, z, cap} — курс ног и потолок скорости, либо
  // null, если финта нет. Вызывают ОБЕ ветки движения (человек и AI): финт
  // одинаково принадлежит всем 22 фигурам.
  updateFeint(dt, ball, input = null) {
    const f = this.feint;
    if (!f) return null;
    const P = CONFIG.player;
    const cfg = f.cfg;
    const pos = this.group.position;
    const m = this.team?.match;
    const bp = ball.mesh.position;
    const dist = Math.hypot(bp.x-pos.x, bp.z-pos.z);
    const lost = (f.kind!=='past' && m?.toucher && m.toucher!==this) ||
      (m?.lastTouch && m.lastTouch!==this && m.lastTouch!==f.owner) ||
      this.downT>0 || this.tackleT>0 || this.diveT>0;
    // Отпускание может прийти между двумя шагами. Событие заберёт обычный
    // обработчик удара ниже. Чужую паузу и запрет повторного финта сохраняем.
    const next = input && (input.strikeCommitted || input.hasSwipe ||
      (f.auto && (input.move.x*f.course.x+input.move.z*f.course.z)<.87));
    if (lost || next) {
      if (this.kickCooldown <= f.t+1e-6)
        this.kickCooldown = Math.max(0, f.cooldown - (f.dur-f.t));
      this.feint = null;
      if (lost) this.ownEpisodeT = 0;
      this.poseBlend?.begin(next ? .06 : blendTime('turn'));
      return null;
    }
    f.t -= dt;
    if (f.t <= 0) {
      this.feint = null;
      this.beginBallApproach('dribble', ball);
      return null;
    }
    const age = f.dur - f.t;
    const runCap = this._runSpeedCap();
    const stick = input ? Math.hypot(input.move.x,input.move.z) : 0;
    const steer = stick>P.feint.stickDead;
    if (steer && (f.kind==='step' || f.kind==='fake' || f.kind==='croq' || cfg.travel)) {
      f.go.x = input.move.x/stick;
      f.go.z = input.move.z/stick;
    }
    // Два отдельных касания. Первым убираем мяч поперёк бега сразу по команде.
    // Встречная нога отправляет его на выход только если до мяча ещё достать.
    const close = !f.failed && bp.y<P.kickMaxBallY && dist<P.controlKeepRadius;
    if(cfg.travel) return guideMove(this,ball,f,age,runCap,close,dist);
    if (f.kind==='croq' && !f.sent && age >= cfg.push) {
      f.sent = true;
      if (close && dist<P.kickRadius) {
        const along = (bp.x-pos.x)*f.go.x + (bp.z-pos.z)*f.go.z;
        const push = Math.max(cfg.side, runCap + 1.4 - 4*along);
        const across = (bp.z-pos.z)*f.go.x - (bp.x-pos.x)*f.go.z;
        ball.vel.x = f.go.x*push + f.go.z*across*3;
        ball.vel.z = f.go.z*push - f.go.x*across*3;
      }
    }
    // На переступании придерживаем мяч по исходному курсу. Плечи и таз
    // уходят в сторону независимо от мяча. На развороте подошва катит его по дуге.
    if (cfg.ballHold != null && close) {
      const turn = _smooth01((age-.055)/.31);
      const arc = f.spin ? Math.sin(Math.PI*turn)*f.side : 0;
      const k = f.spin ? turn : _smooth01(age/(cfg.hold || .19));
      const dx = f.course.x*(1-k) + f.go.x*k - f.course.z*arc;
      const dz = f.course.z*(1-k) + f.go.z*k + f.course.x*arc;
      ball.vel.x = this.vel.x + (pos.x + dx*cfg.ballHold - bp.x)*cfg.ballK;
      ball.vel.z = this.vel.z + (pos.z + dz*cfg.ballHold - bp.z)*cfg.ballK;
    }

    // ПРОБРОС МИМО. Пока путевая точка не пройдена, ноги идут В ОБХОД
    // защитника — иначе игрок побежал бы сквозь него по кратчайшей к мячу.
    // А ПОСЛЕ неё — СРАЗУ ЗА СВОИМ МЯЧОМ, и это не мелочь: первая редакция
    // держала курс прямо все 0.55 с, мяч уходил вбок по диагонали, и трасса
    // показала итог — игрок бежал по прямой, защитник восстанавливался ровно
    // на мяче и выносил его на 17 м/с. Проброс мимо — это ДВА движения: убрал
    // мяч в сторону и рванул ЗА НИМ.
    if (f.kind === 'past') {
      if (f.via) {
        const dx = f.via.x - pos.x;
        const dz = f.via.z - pos.z;
        const d = Math.hypot(dx, dz);
        // Точку считаем пройденной, когда она уже позади по курсу ухода
        if (d > 0.6 && dx * f.go.x + dz * f.go.z > -0.2) {
          return { x: dx / d, z: dz / d, cap: runCap * cfg.speedK };
        }
        f.via = null;
      }
      const chase = pursuitBall(pos.x, pos.z, ball, runCap * cfg.speedK);
      // При пробросе без преграды подбираем шаг, чтобы не пробежать сквозь мяч.
      const cap = close ? Math.hypot(ball.vel.x,ball.vel.z)+5*(dist-.58) : Infinity;
      return { x: chase.x, z: chase.z, cap: Math.max(0,Math.min(cap,runCap*cfg.speedK)) };
    }

    if (cfg.hold && age < cfg.hold) {
      if (f.kind==='step' && !steer) {
        const w = 1-_smooth01((age-.12)/.06);
        const dx = f.course.x*.64 + f.fake.x*w, dz = f.course.z*.64 + f.fake.z*w;
        const len = Math.hypot(dx,dz);
        return {x:dx/len,z:dz/len,cap:cfg.side};
      }
      if (f.kind==='croq') {
        const w = 1.1*(1-_smooth01(age/cfg.push));
        const dx = f.go.x+f.course.x*w, dz=f.go.z+f.course.z*w;
        const len = Math.hypot(dx,dz);
        return {x:dx/len,z:dz/len,cap:cfg.side-.98*w};
      }
    }
    return { x: f.go.x, z: f.go.z, cap: runCap * cfg.speedK };
  }

  // Направление фигуры при переносе веса и полном обороте.
  // Стоит ПЕРВЫМ в цепочке выбора взгляда — обычная логика «смотрю по ходу»
  // на это время отключается, иначе разворот сам себя гасил бы.
  _driveFeintSpin(dt) {
    const f = this.feint;
    // Первую перестановку делаем лицом к защитнику. Стик и мяч уже
    // ушли вбок, таз довернётся за ними на следующем шаге.
    if (f && !f.spin && (f.kind==='croq' || f.kind==='step' || f.cfg.travel) && f.dur-f.t<=(f.cfg.push || .108)) {
      const angle=Math.atan2(f.course.x,f.course.z)-this.rot;
      const limit=dt*CONFIG.player.turnRate;
      this.rot+=THREE.MathUtils.clamp(Math.atan2(Math.sin(angle),Math.cos(angle)),-limit,limit);
      return true;
    }
    if (!f?.spinLeft) return false;
    const rate = f.spin / (f.dur*(f.kind==='half' ? .81 : 1));
    const step = Math.min(f.spinLeft, rate * dt);
    f.spinLeft -= step;
    // Вправо от курса — это уменьшение rot (rot = atan2(x, z), +X это ВЛЕВО)
    this.rot -= step * f.side;
    while (this.rot > Math.PI) this.rot -= Math.PI * 2;
    while (this.rot < -Math.PI) this.rot += Math.PI * 2;
    return true;
  }

  // Текущий потолок скорости бега (спринт учтён) — для честного прогноза
  // встречи с мячом. Совпадает с расчётом maxSpeed в update()/aiUpdate().
  _runSpeedCap() {
    const P = CONFIG.player;
    const m = this.team && this.team.match;
    const base = P.speed * (m && m.controlled === this ? 1 : CONFIG.ai.speedFactor);
    return base * (1 + (P.sprintFactor - 1) * this.sprintBoost) * this.fitness.pace(this.sprintBoost);
  }

  // Куда игрок будет бить (единичный вектор): в чужие ворота — туда же за время
  // замаха доворачивается корпус, значит туда смотрит и бьющая нога
  _strikeAimDir(fromX, fromZ) {
    if (this.team) {
      const dx = this.team.attackGoalX - fromX;
      const dz = -fromZ;
      const d = Math.hypot(dx, dz);
      if (d > 0.01) return { x: dx / d, z: dz / d };
    }
    const f = this.facing;
    return { x: f.x, z: f.z };
  }

  // Прогноз встречи мяча с ТОЧКОЙ УДАРА (бутса/лоб, а не «центр игрока»).
  // Мини-симуляция той же физики, что в ball.update (гравитация + квадратичный
  // drag + Магнус); игрок при этом бежит в точку прилёта — ровно так его ведёт
  // обязательство замыкания в update(). Отсюда пляшет ВЕСЬ синхрон замыкания:
  // темп клипа, момент прыжка, доворот корпуса, куда встать ногами.
  // Возвращает { t, x, y, z, dist, tx, tz }, где x/y/z — мяч в миг удара,
  // tx/tz — куда встать ИГРОКУ (под волей это на шаг ЗА точку прилёта).
  // styleLock: во время замаха клип уже выбран, и прогноз обязан искать контакт
  // ИМЕННО этой точкой удара (голова/нога). Без замка мяч, круто падающий ниже
  // головы, «переопределял» встречу на ногу — кивок бил на полметра выше мяча.
  predictAerialContact(ball, maxT = CONFIG.player.aerial.readHorizon, styleLock = null) {
    const P = CONFIG.player;
    const A = P.aerial;
    const SY = A.sync;
    const B = CONFIG.ball;
    const APP = P.approach;
    const pos = this.group.position;
    const bp = ball.mesh.position;
    const runMax = this._runSpeedCap();
    const land = predictLanding(ball, A.contactY);
    const landX = land ? land.x : bp.x;
    const landZ = land ? land.z : bp.z;
    const aim = this._strikeAimDir(landX, landZ);

    // КУДА ВСТАВАТЬ НОГАМИ. Точка удара вынесена вперёд от центра фигуры, и
    // раньше её всегда откладывали ПРОТИВ направления на ворота: tx = landX −
    // aim.x · ahead. Пока мяч приходит спереди, это верно. Но если навес падает
    // ЗА СПИНУ, точка оказывается ещё дальше назад, и обязательство замыкания
    // честно ведёт игрока НАЗАД — тот самый «нереалистично отходит назад»
    // (замер на стенде tools/anim-rig.js → aerialTrace: игрок пятился на 7.65 м
    // от ворот, разгоняясь до 6.4 м/с, и только потом бил).
    //
    // Мяч, падающий за спину, замыкать НЕЛЬЗЯ по построению: чтобы попасть по
    // нему в створ, надо оказаться ещё дальше от ворот, чем он. Поэтому вынос
    // откладывается не от оси удара, а от НАПРАВЛЕНИЯ ПРИХОДА МЯЧА — игрок
    // встречает подачу лицом к ней, как в жизни, и остаётся на месте.
    const bvx = ball.vel.x;
    const bvz = ball.vel.z;
    const bvl = Math.hypot(bvx, bvz);
    // «Мяч идёт мне в спину» = его горизонтальный курс совпадает с курсом на
    // ворота, то есть он и так летит туда, куда я собирался бить
    const towardGoal = bvl > 0.5 ? (bvx / bvl) * aim.x + (bvz / bvl) * aim.z : 0;
    const meetX = bvl > 0.5 && towardGoal > CONFIG.player.aerial.meetCos ? -bvx / bvl : aim.x;
    const meetZ = bvl > 0.5 && towardGoal > CONFIG.player.aerial.meetCos ? -bvz / bvl : aim.z;

    // Один прогон с заданным выносом точки удара вперёд от корпуса
    const sweep = (ahead) => {
      // Ноги целятся так, чтобы В ТОЧКЕ ПРИЛЁТА оказалась бутса/лоб, а не живот
      const tx = landX - meetX * ahead;
      const tz = landZ - meetZ * ahead;
      let x = bp.x; let y = bp.y; let z = bp.z;
      const v = { x: ball.vel.x, y: ball.vel.y, z: ball.vel.z };
      const turn = { spin: ball.spin, top: ball.top || 0 };
      let px = pos.x; let pz = pos.z;
      let pvx = this.vel.x; let pvz = this.vel.z;
      const dt = 1 / 90; // мельче кадра: момент контакта нужен точнее рендера
      let best = null;
      for (let t = dt; t <= maxT; t += dt) {
        airStep(v, turn, dt);
        x += v.x * dt; y += v.y * dt; z += v.z * dt;
        // Ноги: разгон к своей точке с торможением у неё (как arrive в update)
        const dxr = tx - px;
        const dzr = tz - pz;
        const dr = Math.hypot(dxr, dzr) || 1;
        const gas = Math.min(1, dr / APP.strikeHoldRadius);
        const ak = Math.min(1, dt * APP.accel);
        pvx += ((dxr / dr) * runMax * gas - pvx) * ak;
        pvz += ((dzr / dr) * runMax * gas - pvz) * ak;
        px += pvx * dt; pz += pvz * dt;
        // Точка удара этого мига: нога вынесена вперёд, голова над корпусом;
        // по высоте достаём не выше, чем позволяют клип и выпрыг
        const bike = styleLock === 'bicycle';
        const sciss = styleLock === 'scissor';
        const head = styleLock ? styleLock === 'header' : y >= A.headerY;
        const off = bike ? SY.bicycleAhead
          : sciss ? SY.scissorAhead
            : (head ? SY.headAhead : SY.bootAhead);
        const sxp = px + meetX * off;
        const szp = pz + meetZ * off;
        const syp = bike
          ? Math.min(y, SY.bicycleHitY)
          : sciss
            ? Math.min(y, SY.scissorHitY)
            : head
              ? Math.min(y, SY.headHitY + A.jumpHeight * this.ability.jump)
              : Math.min(y, this.volleyHitY(y) + SY.volleyHopMax);
        const d3 = Math.hypot(x - sxp, y - syp, z - szp);
        // mx/mz — направление, В КОТОРОМ вынесена точка удара. Его обязан
        // повторить и корпус игрока, иначе модель и реальность разъедутся
        // (см. beginAerialStrike): колено вынесено по ВЗГЛЯДУ, а прогноз
        // считал его вынесенным навстречу мячу — расхождение до 0.9 м.
        if (d3 <= SY.hitRadius) return { t, x, y, z, dist: d3, tx: px, tz: pz, mx: meetX, mz: meetZ };
        if (!best || d3 < best.dist) best = { t, x, y, z, dist: d3, tx: px, tz: pz, mx: meetX, mz: meetZ };
        else if (d3 > best.dist + 0.5) break; // ближайшую точку прошли
        if (y < B.radius) break;              // мяч уже на газоне
      }
      return best || { t: 0, x: bp.x, y: bp.y, z: bp.z, dist: Infinity,
        tx: pos.x, tz: pos.z, mx: meetX, mz: meetZ };
    };

    // Два прохода: первый узнаёт высоту контакта (значит, чем бьём), второй
    // ставит ноги под нужный вынос — под волей это шаг назад от точки прилёта.
    // Если стиль уже зафиксирован замахом, первый проход не нужен.
    if (styleLock) {
      return sweep(styleLock === 'header' ? SY.headAhead : SY.bootAhead);
    }
    const first = sweep(0);
    const ahead = first.y >= A.headerY ? SY.headAhead : SY.bootAhead;
    return ahead > 0.02 ? sweep(ahead) : first;
  }

  // Выпрыг под замыкание: голова — полноценный прыжок, высокий волей — короткий
  // подскок, чтобы бутса дошла до мяча (в клипе она поднимается лишь на ~0.5 м).
  // Верхняя точка в обоих случаях приходится ровно на миг контакта.
  _scheduleStrikeJump(styleName, tHit, contactY, charge) {
    const A = CONFIG.player.aerial;
    const SY = A.sync;
    // Прыгаем РОВНО НА СКОЛЬКО НАДО, чтобы лоб/бутса пришли на мяч. Раньше
    // кивок всегда шёл с полным выпрыгом, и по мячу на уровне груди игрок
    // выпрыгивал так, что лоб проходил на полметра выше (фидбек «по позициям»).
    // Сила нажатия по-прежнему решает: тапом высокий мяч не достать.
    const need = this._strikeJumpNeed(styleName, contactY, charge);
    if (need > 0.04) this.startJump(tHit, need);
  }

  // На сколько подпрыгнуть, чтобы точка удара пришла на мяч (м)
  _strikeJumpNeed(styleName, contactY, charge) {
    const A = CONFIG.player.aerial;
    const SY = A.sync;
    // У акробатики полёт тела нарисован в самом клипе (таз 1.24 → 0.14):
    // второй, искусственный выпрыг сложился бы с ним и унёс фигуру в небо
    if (styleName === 'bicycle' || styleName === 'scissor') return 0;
    if (styleName === 'header') {
      const cap = A.jumpHeight * this.ability.jump *
        (1 - A.jumpChargeH + A.jumpChargeH * Math.min(1, charge));
      return Math.min(cap, contactY - SY.headHitY);
    }
    return Math.min(SY.volleyHopMax, contactY - this.volleyHitY(contactY) - SY.volleyHopSlack);
  }

  // Чем бьём волей на этой высоте и на какой высоте окажется точка удара.
  //
  // Раньше волей ВСЕГДА играл наземный клип `kick`, у которого точка удара —
  // носок на высоте 0.06 м. Мяч на бедре и на груди приходилось «догонять»
  // подскоком, а нога всё равно проходила низом: замер по риггу показал, что в
  // вымеренном кадре контакта носок стоит на 6 см от газона. Теперь мяч выше
  // kneeFrom бьётся КОЛЕНОМ (клипы knee_r/knee_l, точка удара на 1.07 м) —
  // так, как его бьют в жизни, и без всякого подскока.
  volleyHitY(contactY) {
    const SY = CONFIG.player.aerial.sync;
    if (contactY >= SY.kneeFrom) return SY.kneeHitY;
    return this.actions.volley_drive ? SY.driveHitY : SY.bootHitY;
  }

  // Стоит ли игрок спиной к своей цели — условие акробатики (ножницы, удар
  // через себя). Считаем не по взгляду (он мог отстать), а по геометрии: точка
  // удара между игроком и целью означает «мяч передо мной», а не «за спиной».
  //
  // Цель по умолчанию — чужие ворота, но её можно задать направлением: у AI
  // верховое касание бывает и ВЫНОСОМ от своих ворот, и скидкой в середине
  // поля, и «спиной» там надо считать к тому, куда он собрался бить.
  _backToGoal(hit, aimX = null, aimZ = null, cos = null) {
    const pos = this.group.position;
    const need = cos != null ? cos : CONFIG.player.aerial.bicycleCos;
    let dgx;
    let dgz;
    if (aimX != null) {
      dgx = aimX;
      dgz = aimZ;
    } else {
      if (!this.team) return false;
      dgx = this.team.attackGoalX - pos.x;
      dgz = -pos.z;
    }
    const dg = Math.hypot(dgx, dgz) || 1;
    // Направление на мяч в миг контакта
    const dbx = hit.x - pos.x;
    const dbz = hit.z - pos.z;
    const db = Math.hypot(dbx, dbz);
    if (db < 0.3) {
      // Мяч падает прямо на голову — решает взгляд
      const f = this.facing;
      return (f.x * dgx + f.z * dgz) / dg < -need;
    }
    return (dbx * dgx + dbz * dgz) / (db * dg) < -need;
  }

  // ВЫБОР СТИЛЯ ВЕРХОВОГО ЗАМЫКАНИЯ — один на человека и на AI.
  //
  // До 28.07.2026 акробатику знала только человеческая ветка, а AI-замыкание
  // (`aiAerial`) выбирало «голова или волей» и точка. Замер по двум матчам:
  // удар через себя не сыграл НИ РАЗУ — в автосимуляции человека нет вовсе,
  // а компьютер про этот стиль не знал. Теперь стиль общий, и по высоте
  // контакта их три: ниже пояса — обычный волей, выше — ножницы, совсем
  // высоко — через себя. Общее условие у ножниц и «велосипеда» одно: игрок
  // стоит СПИНОЙ к своей цели, то есть разворачиваться ему уже некогда.
  aerialStyle(hit, aimX = null, aimZ = null) {
    const A = CONFIG.player.aerial;
    const T = CONFIG.player.trick;
    const plain = hit.y >= A.headerY ? 'header' : 'volley';
    if (!T || !T.enabled) return plain;
    // ЗАПАС ВРЕМЕНИ МЕРЯЕТСЯ ПО КЛИПУ, А НЕ ПО ОЩУЩЕНИЮ. Первая редакция
    // требовала 0.28 с на замах — и акробатика не случилась НИ РАЗУ: замер по
    // матчу дал у всех двенадцати замыканий запас 0.02…0.23 с. Иначе и быть не
    // может: замах начинается, когда мяч уже в prepareRadius (3 м), а летит он
    // 15 м/с. Настоящее требование мягче — клип успевает, если начать его с
    // фазы, где движение реально начинается (anim.clipFrom), и гнать в потолок
    // темпа: (0.820 − 0.42)/2.9 = 0.14 с у «велосипеда», 0.11 у ножниц.
    if (this.actions.bicycle && hit.y >= A.bicycleFrom && hit.t >= A.bicycleLead &&
        this._backToGoal(hit, aimX, aimZ)) return 'bicycle';
    // Ножницы — младший брат: мяч ниже, движение короче, и на них хватает
    // полуоборота. Через себя бьют, только когда стоишь строго спиной.
    if (this.actions.scissor && hit.y >= T.scissorFrom && hit.t >= T.scissorLead &&
        this._backToGoal(hit, aimX, aimZ, T.scissorCos)) return 'scissor';
    return plain;
  }

  // Промахнётся ли игрок по мячу в акробатическом ударе. Бросок делается ОДИН
  // раз, на входе в замах: пересчитывать его каждый кадр значит превратить
  // решение в дребезг (та же грабля, что у выхода вратаря за медленным мячом).
  trickWillMiss(styleName, hit, ball) {
    const T = CONFIG.player.trick;
    if (!T || !T.enabled) return false;
    if (styleName !== 'bicycle' && styleName !== 'scissor') return false;
    const rel = Math.hypot(ball.vel.x - this.vel.x, ball.vel.z - this.vel.z);
    const p = Math.min(T.missMax,
      T.missBase + T.missPerY * Math.max(0, hit.y - CONFIG.ball.radius) + T.missPerRel * rel);
    return matchRandom.next() < p;
  }

  // Клип волея под высоту и бьющую ногу
  volleyClip(contactY) {
    const SY = CONFIG.player.aerial.sync;
    const foot = (this.lastKick && this.lastKick.foot) || this.dominantFoot;
    if (contactY >= SY.kneeFrom) {
      const n = foot === 'L' ? 'knee_l' : 'knee_r';
      if (this.actions[n]) return n;
    }
    // Ниже колена — СИЛОВОЙ волей. Раньше здесь стоял клип паса: удар с лёта
    // анимировался тем же движением, которым отдают передачу на пять метров.
    // Левой ноге достаётся зеркальный клип — до 28.07.2026 её силовой волей
    // играл правоногим, и нога уходила «сквозь» опорную.
    if (foot === 'L' && this.actions.volley_drive_l) return 'volley_drive_l';
    if (this.actions.volley_drive) return 'volley_drive';
    return foot === 'L' || !this.actions.kick_r ? 'kick' : 'kick_r';
  }

  // Прыжок под удар головой с верхней точкой РОВНО на контакте (hitIn сек).
  // Мячу лететь дольше подъёма — толчок откладывается (jumpDelay), а не
  // растягивается: иначе выпрыг выглядит «вязким», как в аркадах.
  startJump(hitIn, height) {
    const A = CONFIG.player.aerial;
    const rise = Math.max(0.08, Math.min(A.jumpRiseMax, hitIn));
    this.jumpDelay = Math.max(0, hitIn - rise);
    this.jumpRise = rise;
    this.jumpFall = A.jumpFall;
    this.jumpAge = 0;
    this.jumpT = this.jumpDelay + rise + A.jumpFall;
    this.jumpHeight = height;
  }

  // Мяч живёт в руках: каждый кадр следует за кистями по всей анимации —
  // ловля в прыжке, падение, подъём, замах выброса (фидбек Олега 22.07:
  // «мяч висел в центре, пока вратарь падал»). Вызывать ПОСЛЕ aiUpdate,
  // когда микшер уже продвинул позу кадра. Фолбэк — перед грудью.
  holdBallInHands(ball, fallbackY = 1.05) {
    const bp = ball.mesh.position;
    if(this.steps?.keeper?.place(this,ball)) {
      ball.vel.set(0,0,0);
      ball.spin=ball.afterTouch=0;
      return;
    }
    const mid = this.handsWorldPoint(_handA);
    if (mid) {
      bp.set(mid.x, Math.max(CONFIG.ball.radius, mid.y), mid.z);
    } else {
      const f = this.facing;
      const pos = this.group.position;
      bp.set(pos.x + f.x * 0.5, fallbackY, pos.z + f.z * 0.5);
    }
    ball.vel.set(0, 0, 0);
    ball.spin = 0;
  }

  // Передача управления не должна обрывать AI-погоню, а резкий поворот после
  // спринтерского толчка не должен уводить футболиста мимо мяча. Оба случая
  // используют один короткий latch: ноги добегают, стик хранит будущий курс.
  beginBallApproach(kind, ball) {
    const A = CONFIG.player.approach;
    const bp = ball.mesh.position;
    const pos = this.group.position;
    const dist = Math.hypot(bp.x - pos.x, bp.z - pos.z);
    if (kind === 'switch' && dist > A.maxSwitchDist) return false;
    this.ballApproach = {
      kind,
      ttl: kind === 'switch' ? A.switchTimeout : A.dribbleTimeout,
      age: 0,
      closest: dist,
      missArmed: dist <= A.missArmDist,
      contactArmed: kind === 'switch',
      controlTime: 0,
      intent: null,
    };
    return true;
  }

  cancelBallApproach() {
    this.ballApproach = null;
  }

  // Две честные границы завершения автодобегания:
  // 1) мяч действительно отходил — ждём нового физического касания;
  // 2) слабый толчок вообще не отделил мяч от бутсы — подтверждённое владение
  //    и одинаковая скорость означают, что руль уже можно отдать человеку.
  // Формального владения одного кадра недостаточно: controlTime принадлежит
  // самому latch и копит одинаковое реальное время на экранах 30–120 Гц.
  _ballApproachComplete(a, ball, dist) {
    const P = CONFIG.player;
    const A = P.approach;
    const bp = ball.mesh.position;
    // После длинного толчка ноги могут дотянуться до мяча на шаг
    // раньше, чем матч вернёт владение. Сохраняем курс и уже пройденную
    // дистанцию до подбора, иначе блок добегания заведёт новый таймер.
    if (a.kind === 'dribble' && this.isToucher === false &&
        this.team?.match?.lastTouch === this && !this.team.match.toucher) return false;
    if (a.contactArmed && dist <= A.contactRadius) return true;
    if (this.isToucher && atBoot(this,ball,dist)) return true;

    const pos = this.group.position;
    const dx = bp.x - pos.x;
    const dz = bp.z - pos.z;
    const relVx = ball.vel.x - this.vel.x;
    const relVz = ball.vel.z - this.vel.z;
    const separatingSpeed = (dx * relVx + dz * relVz) / Math.max(dist, 0.001);

    // Неотделившийся мяч снова вошёл в физический контакт. Быстро летящий
    // НА игрока мяч тоже честно считается касанием; уходящий — ещё нет.
    if (a.kind === 'dribble' && !a.contactArmed && a.age >= A.settleTime &&
        dist <= A.contactRadius && separatingSpeed <= A.settleSpeed) return true;

    // Расширенная зона «у бутсы» допустима только для мяча, который устойчиво
    // принадлежит игроку и целиком движется вместе с ним. Одна лишь
    // радиальная скорость пропустила бы быстрый мяч, скользящий поперёк ноги.
    const stableControl = a.controlTime >= A.settleTime && this.isToucher === true &&
      dist <= P.stickyRadius && bp.y < CONFIG.ball.radius * 2.2;
    if (!stableControl || Math.hypot(relVx, ball.vel.y, relVz) > A.settleSpeed) return false;

    // switch: владение подтверждено непрерывным интервалом реального времени;
    // dribble: короткая пауза отличает слабый толчок от начала настоящего ухода.
    return a.kind === 'switch' || (!a.contactArmed && a.age >= A.settleTime);
  }

  // Анимация по движению — общая для человека и AI (вызывать раз в кадр).
  // Клип выбирается по соотношению скорости и взгляда: бег вперёд, приставные
  // шаги вбок (strafe), бег спиной (run_back). Вратарь стоит своей стойкой
  // (gk_idle, руки наготове) — фидбек Олега 18.07.2026 «отбивает ногами».
  _updateAnim(dt, speed, opts) {
    if(this.slip && !canSlip(this))this.slip=null;
    const P = CONFIG.player;
    // Высота фигуры над газоном СКЛАДЫВАЕТСЯ из двух источников — выпрыга под
    // замыкание и подъёма таза в ласточке, — поэтому собирается в локальную
    // переменную и ПРИСВАИВАЕТСЯ один раз. Прибавлять к `group.position.y`
    // нельзя: сбрасывать её некому, и за секунду лежачей фазы поправка
    // накопилась бы в метр под газоном (поймано замером сразу после правки).
    let jumpY = 0;
    // Прыжок под удар головой: несимметричная дуга — резкий толчок вверх
    // (jumpRise) и падение (jumpFall). ВЕРХНЯЯ ТОЧКА ставится ровно на миг
    // контакта: startJump растягивает подъём под прогноз прилёта мяча, а
    // jumpDelay откладывает толчок, если мячу лететь ещё долго.
    if (this.jumpT > 0) {
      const A = P.aerial;
      this.jumpT -= dt;
      this.jumpAge += dt;
      const h = this.jumpHeight != null ? this.jumpHeight : A.jumpHeight;
      const a = this.jumpAge - this.jumpDelay;
      let y = 0;
      if (a > 0) {
        y = a < this.jumpRise
          ? (this.duel ? 1-(1-a/this.jumpRise)**2 : Math.sin((a / this.jumpRise) * Math.PI * 0.5)) * h        // толчок
          : Math.max(0, 1 - ((a - this.jumpRise) / this.jumpFall) ** 2) * h; // падение
      }
      jumpY = y;
      if (this.jumpT <= 0) {
        jumpY = 0;
        this.jumpHeight = null;
        // После ловли в прыжке руки переходят от верхней точки к груди.
        if (this.isKeeper && this.ai?.holding) this.poseBlend?.begin(blendTime('exit'));
      }
    }
    // Бросок корпусом (ласточка) и подъём: наклон фигуры по взгляду
    // (порядок эйлера YXZ), после броска — лежим и встаём клипом getup.
    // Подкат: клип Mixamo — стоячий выпад, поэтому скольжение рисуем сами —
    // корпус откинут НАЗАД (ноги вперёд), после слайда сидим на газоне
    const DV = P.aerial.dive;
    let tilt = 0;
    let lift = 0;   // подъём фигуры от газона (ласточка отрывает стопы)
    // Приём: короткий подсед-отклон корпуса — «мягкие ноги» гасят мяч.
    // Клипа у приёма нет (просьба Олега 23.07), но без единого движения
    // корпуса приём читался как удар мяча о столб
    advanceReceive(this,dt);
    if (this.trapCushion > 0) {
      this.trapCushion -= dt;
      const T = P.trap;
      const k = Math.max(0, this.trapCushion) / T.cushionTime;
      // Амплитуда подседа — СВОЙСТВО ЧАСТИ ТЕЛА, а не общая константа: приём
      // грудью виден заметным отклоном, приём стопой — почти нет
      const amp = this.trapTilt != null ? this.trapTilt : T.cushionTilt;
      tilt = -Math.sin(Math.PI * (1 - k)) * amp;
    }
    if (this.tackleT > 0 || this.slideRecover) {
      // Подкат: наклон не трогаем — весь силуэт (скольжение + вставание)
      // даёт сам клип `tackle`, который продолжает играть в фазе recover
      tilt = 0;
      if (this.tackleT <= 0 && this.downT > 0) {
        this.downT -= dt;
        if (this.downT <= 0) this.slideRecover = false;
      }
    } else if (this.diveT > 0) {
      this.diveT -= dt;
      // Длительность и время подъёма — свои у полевой ласточки и у броска
      // вратаря (у кипера они из CONFIG.ai.keeper)
      const dur = this.diveDur || DV.time;
      const rec = this.diveRecover != null ? this.diveRecover : DV.recover;
      // Амплитуда наклона — СВОЙСТВО БРОСКА, а не общая константа. Полевая
      // «ласточка» играет СТОЯЧИЙ клип (kick/header), и весь силуэт падения
      // даёт именно этот наклон. А вратарский gk_dive уже содержит и падение,
      // и подъём (промер по риггу: бёдра 0.95 → 0.18 → 0.92 м) — второй
      // поворот складывался с первым, и вратарь уходил головой на 1.44 м ПОД
      // ГАЗОН на целую секунду (фидбек Олега 26.07: «проваливается и исчезает»)
      const amp = this.diveTilt != null ? this.diveTilt : DV.tiltMax;
      // Огибающая ласточки — smoothstep, а не линейка: у неё нулевая
      // производная на обоих концах, и фигура не щёлкает ни на отрыве от
      // газона, ни в горизонтали (то же правило, что у слоя наклона корпуса)
      const u = _smooth01(1 - Math.max(0, this.diveT) / dur);
      tilt = u * amp;
      // ПИВОТ В ТАЗЕ: без этой поправки поворот вокруг стоп топит фигуру под
      // газон на 0.86 м (замер, tools/aerial-rig.js → diveTrace)
      if (amp > 0) { lift = this._diveLift(tilt, u); this._diveLiftEnd = lift; }
      if (this.diveT <= 0) {
        this.downT = rec;
        this.downDur = rec;
        this.downTiltAmp = amp;
        this._gotUp = false;
        if (amp > 0) {
          // Полевая ласточка приземляется в ту же цепочку, что и сбитый
          // игрок, — через фазу `land`, где наклон уходит в ноль ровно так же
          // быстро, как вступает лежачий клип
          this._fallPhase = 'land';
          this._landT = DV.land;
          this._rollFrom = this.rot;
          this.playOneShot('fallen', 1, 0, null, DV.land * 0.9);
        }
      }
    } else if (this.downT > 0) {
      this.downT -= dt;
      const k = Math.max(0, this.downT) / (this.downDur || DV.recover);
      if (this._fallPhase) {
        // Сбитый игрок и приземлившаяся ласточка: цепочку land → down → rise
        // ведёт `_updateFall`, он же и возвращает остаток ручного силуэта
        const r = this._updateFall(dt);
        tilt = r.tilt;
        lift = r.lift;
        if (this.downT <= 0) this._fallPhase = this.fall = null;
      } else {
        // Полевая «ласточка» играет СТОЯЧИЙ клип, и весь силуэт падения даёт
        // именно ручной наклон — ему и нужен getup в середине лёжки
        if (k < 0.55 && !this._gotUp && (this.downTiltAmp || 0) > 0) {
          this._gotUp = true;
          this.playOneShot('getup', CONFIG.player.fall.getupRate, 0,
            null, blendTime('getup'));
        }
        const amp = this.downTiltAmp != null ? this.downTiltAmp : DV.tiltMax;
        tilt = Math.min(1, k / 0.55) * amp; // поднимаемся вместе с getup
      }
    }
    this.group.rotation.x = tilt;
    this.group.position.y = jumpY + lift;
    if (this.mixer) {
      // Хвост клипа удара обрезан (oneShotUntil): проводка доиграна — ноги
      // сразу возвращаются в бег, эпизод не проседает
      // История выходной позы — ДО всего: в костях сейчас стоит итог прошлого
      // кадра, и другого шанса его запомнить не будет. Из двух прошлых кадров
      // берётся не только поза на миг переключения, но и её СКОРОСТЬ — без неё
      // переход сшить нечем (см. замер в шапке src/pose.js).
      if (this.poseBlend) this.poseBlend.track();
      this._updateHitStop(dt);
      if (this.steps?.volley && !this.steps.volley.advance(this,dt)) this.steps.volley=null;
      if (this.steps?.header && !this.steps.header.advance(this,dt)) this.steps.header=null;
      if (this.oneShot && this.oneShotUntil != null &&
          this.oneShot.time >= this.oneShotUntil) {
        this.trapCushion = 0;
        this.endOneShot();
      }
      this.updateLoco(dt, speed);
      this.poseBlend.mix(this.mixer, dt);
      const volley = this.steps?.volley;
      if (volley) {
        this.lockRootXZ();
        volley.mark(this, this.steps);
      }
      this.steps?.header?.mark(this);
      // Поправка позы — СРАЗУ после микшера и ДО всего остального: слои «живой
      // корпус», причёска и ткань обязаны видеть уже сшитую позу, иначе голова
      // и хвост поедут по несшитой и опоздают на кадр.
      this.steps?.apply(this);
      if (this.fall && this.steps) fallPose(this);
      if (this.poseBlend) this.poseBlend.apply();
      if (!volley) this.lockRootXZ();
      if (this.oneShot?.getClip().name === 'tackle') this.steps?.liftSoles(CONFIG.player.tackle.sole);
      if (volley) this.steps.applyVolley(this);
      this.updatePose(dt, speed);
      // Корпус в ударе — ПОСЛЕ «живого корпуса»: тот на время одноразовых клипов
      // молчит, и эти два слоя никогда не спорят за одни и те же кости
      this._updateStrikeLean(dt);
      // Жест должен попасть в тот же шаг, что и натяжение рукавов.
      const cheering = opts?.celebrateAt > 0;
      if (this.fall && this.steps) fallSupport(this);
      else if (opts?.centre!=null && this.steps?.balance) centreReady(this,opts.centre);
      else if (opts?.booking && this.steps) opts.booking.react(this);
      else if (opts?.appeal) appeal(this,opts.appeal);
      else if (opts?.exchange && this.steps) opts.exchange.greet(this);
      else if (opts?.spot) spotReady(this,opts.spot);
      else if (cheering) raiseArms(this, opts.celebrateAt, opts.waveSide, opts.goalTime);
      else if(this.duel || this.steps?.header) this.steps?.applyDuel(this);
      else if(this.brace) shoulderPose(this,dt);
      else if(this.gesture) playerGesture(this);
      if (cheering || (this.steps?.balance &&
          (!this.oneShot || this.steps.kick || this.steps.volley || this.steps.header)))
        this.steps?.liftShoulders();
      if(opts?.exchange && this.steps)opts.exchange.touch(this);
      // Прыжок и клип ловли могут пропустить шаг ног. Перчатки
      // доводим по мячу уже после сшивки клипов и постановки груди.
      if (this.steps?.keeper) {
        for (const leg of this.steps.limbs) {
          if (this.steps.keeper.gather) this.steps.keeper.arm(this, leg);
          else leg.stretching = false;
        }
      }
      // Волосы и ткань — ПОСЛЕДНИМИ. Раньше нельзя: и микшер, и слой «живой
      // корпус» переписывают поворот головы, и причёска поехала бы за ним
      // с опозданием на кадр.
      if (this.hair) this.hair.update(dt);
      if (this.cloth) updateCloth(this, dt);
    } else {
      // Капсула-фолбэк: лёгкое покачивание вместо анимаций
      this.bobT += dt * speed * 1.8;
      this.body.position.y = P.height / 2 + Math.abs(Math.sin(this.bobT)) * 0.06 * (speed / P.speed);
    }
  }

  // ===== AI-канал управления («ноги» исполняют решения мозга из src/ai/) =====

  // Движение AI-игрока: та же физика разгона/разворота, что у человека,
  // но без ввода. move — желаемый вектор 0..1; opts: sprint, face (угол,
  // куда смотреть стоя на месте). Вызывается ровно раз в кадр вместо update().
  aiUpdate(dt, move, opts = {}) {
    const P = CONFIG.player;
    const F = CONFIG.field;
    const pos = this.group.position;
    this.turnLook = null; // взгляд за стрелкой бывает только у ведомого человеком

    if (this.kickCooldown > 0) this.kickCooldown -= dt;
    if (this.challengeCd > 0) this.challengeCd -= dt;
    if (this.tackleCd > 0) this.tackleCd -= dt;
    if (this._slideCd > 0) this._slideCd -= dt;
    if (this.feintCd > 0) this.feintCd -= dt;
    // Обыгранный финтом защитник восстанавливается по РЕАЛЬНОМУ такту кадра,
    // а не по такту решений мозга: перенос веса — это физика, а не решение
    if (this.ai && this.ai.feint) {
      this.ai.feint.t -= dt;
      if (this.ai.feint.t <= 0) this.ai.feint = null;
    }
    // Эпизод владения тает и у AI: updateToucher смотрит его у всех 22,
    // иначе бывший управляемый «зависал» вечным хозяином оттолкнутого мяча
    if (this.ownEpisodeT > 0) this.ownEpisodeT -= dt;

    // ФИНТ идёт и у компьютера — тем же кодом, что у человека. Мяч ему нужен
    // тот же самый, поэтому его передаёт мозг (opts.ball): у aiUpdate своего
    // мяча нет, а заводить второй источник правды в проекте нельзя
    let feintMove = null;
    if (this.feint && opts.ball) feintMove = this.updateFeint(dt, opts.ball);
    else if (this.feint) this.feint = null;   // мяча не дали — финт не ведём

    // Лежим после броска — не двигаемся; в броске — несёт по курсу ласточки;
    // в подкате — скользим по слайду
    if (this.downT > 0) move = { x: 0, z: 0 };
    else if (this.diveT > 0 && this.diveDir) move = this.diveDir;
    else if (this.tackleT > 0 && this.tackleDir) move = this.tackleDir;

    const sprinting = !!opts.sprint;
    const boostK = sprinting ? Math.min(1, dt * 12) : Math.min(1, dt / P.sprintInertia);
    this.sprintBoost += ((sprinting ? 1 : 0) - this.sprintBoost) * boostK;

    let maxSpeed = P.speed * CONFIG.ai.speedFactor *
      (this.isToucher ? P.dribbleSpeedFactor : 1);
    maxSpeed *= (1 + (P.sprintFactor - 1) * this.sprintBoost) * this.fitness.pace(this.sprintBoost);
    // Кап скорости от мозга: сдерживающий защитник зеркалит темп владельца
    if (opts.speedCap != null) maxSpeed = Math.min(maxSpeed, opts.speedCap);
    // В броске скорость ЗАДАЁТСЯ, а не «берётся максимум»: у вратаря она своя
    // и заметно ниже обычного бега. С Math.max кипер летел в броске 6.4 м/с
    // вместо положенных 3.4 и накрывал руками весь створ (замер 26.07)
    if (this.diveT > 0) maxSpeed = this.diveSpeed || P.aerial.dive.lunge;
    if (this.tackleT > 0) {
      const kT = Math.max(0, this.tackleT / P.tackle.time);
      const sTop = this.tackleSpeed || P.tackle.speedMin;
      maxSpeed = P.tackle.speedEnd + (sTop - P.tackle.speedEnd) * kT;
    }

    let mvx = move.x;
    let mvz = move.z;
    const il = Math.hypot(mvx, mvz);
    if (il > 1) {
      mvx /= il;
      mvz /= il;
    }
    // Финт забирает руль целиком — и курс, и потолок скорости (см. update)
    if (feintMove) {
      mvx = feintMove.x;
      mvz = feintMove.z;
      if (feintMove.cap != null) maxSpeed = feintMove.cap;
    }

    if(this.fall) {
      // Встречный импульс остаётся в движении до контакта бедром.
      // Поворот стика или взгляд на мяч уже не могут развернуть тело.
      const f=P.fall, drag=this.fall.age<f.dropGround?f.skid:f.stop;
      this.vel.multiplyScalar(Math.exp(-dt*drag));
    } else if (this.duel) {
      // Импульс обоих участников рассчитан до перемещения первого из них.
      this.vel.x=this.duel.vx;
      this.vel.z=this.duel.vz;
    } else if (feintMove || this.isKeeper || this.diveT>0 || this.tackleT>0 || this.aerialStrike || this.downT>0) {
      const k = Math.min(1, dt * (feintMove ? P.approach.accel : P.accel));
      this.vel.x += (mvx * maxSpeed - this.vel.x) * k;
      this.vel.z += (mvz * maxSpeed - this.vel.z) * k;
    } else drive(this,mvx*maxSpeed,mvz*maxSpeed,dt,!!opts.sprint);
    this.wish.x=mvx*maxSpeed;
    this.wish.z=mvz*maxSpeed;
    pos.x += this.vel.x * dt;
    pos.z += this.vel.z * dt;

    // AI не выбегает за поле дальше пары метров
    const maxX = F.length / 2 + 2;
    const maxZ = F.width / 2 + 2;
    pos.x = Math.max(-maxX, Math.min(maxX, pos.x));
    pos.z = Math.max(-maxZ, Math.min(maxZ, pos.z));

    // Корпус: бежим — смотрим по ходу; стоим — куда велел мозг (обычно на мяч)
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if(this.fall) {
      this.rot=this.fall.rot;
    } else if (this.isKeeper && (this.diveT>0 || this.downT>0) && this.diveFace != null) {
      // Удар со стороны бровки: встаём грудью к полю за время
      // толчка. Направление полёта при этом уже зафиксировано.
      const yaw=this.diveFace-this.rot;
      const delta=Math.atan2(Math.sin(yaw),Math.cos(yaw));
      const step=Math.min(P.turnMax,CONFIG.ai.keeper.pose.dive.turn)*dt;
      this.rot+=Math.max(-step,Math.min(step,delta));
    } else if (this._driveFeintSpin(dt)) {
      // Разворот Марадоны: корпус крутит сам финт
    } else if (this._driveFaceLock(dt)) {
      // Корпус доезжает в только что нанесённый удар — руль на это время его
    } else if (this.aerialStrike && this.aerialStrike.aimRot != null) {
      this._turnIntoStrike(dt); // замах замыкания: корпус приходит в удар к контакту
    } else {
      let want = null;
      // ВРАТАРЬ СМОТРИТ В ПОЛЕ, А НЕ ПО ХОДУ ДВИЖЕНИЯ (правило с 28.07.2026).
      // Прежняя строка «бежим — смотрим по ходу» верна для полевого и НЕВЕРНА
      // для кипера: он ходит по дуге приставным шагом и пятится к линии, не
      // отрывая глаз от мяча. Без замка вратарь, возвращающийся на ленточку,
      // разворачивался К СВОИМ ВОРОТАМ — то есть стоял спиной к мячу и к полю
      // (фидбек Олега 28.07.2026). Замок заодно ВКЛЮЧАЕТ нужную лестницу:
      // движение поперёк взгляда само выбирает приставной шаг (gk_side_*),
      // а движение назад — run_back. Клипы были, но выбирать их было нечему.
      if (opts.face != null && (opts.faceLock || speed <= 0.5)) want = opts.face;
      else if (this.steps?.balance) want = this.steps.balance.course(this, speed);
      else if (speed > 0.5) want = Math.atan2(this.vel.x, this.vel.z);
      if (want != null) {
        let d = want - this.rot;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        const turn = P.turnRate * (1 - (1 - P.sprintTurnFactor) * this.sprintBoost);
        // Поднявшись, сначала доворачиваемся к отскоку с той же
        // скоростью, что в толчке. После этого снова обычный шаг.
        const rising=this.isKeeper && this.diveFace!=null;
        const step = (rising ? Math.min(P.turnMax,CONFIG.ai.keeper.pose.dive.turn) : P.turnMax) * dt;
        if (rising && Math.abs(d)<step) this.diveFace=null;
        this.rot += Math.max(-step, Math.min(step, d * Math.min(1, turn * dt)));
      }
    }
    this.group.rotation.y = this.rot;
    this.guarding = !!(this.ai?.jockey && !this.team?.attacking);
    this._updateAnim(dt, speed, opts);
    this.shadow.position.x = pos.x;
    this.shadow.position.z = pos.z;
  }

  // Компьютер сам выбирает курс, расстояние и сила касания общие с человеком.
  aiDribble(dt, ball, dirX, dirZ, sprint = false) {
    if (this.feint || this.tackleT>0 || this.aerialStrike || this.downT>0) return;
    playTouch(this,ball,dirX,dirZ,false,sprint);
  }

  // Вызывается после удара, когда мяч уже летит. Автора полёта знают вратарь,
  // трибуны и блоки защитников. В протокол идёт только удар по воротам:
  // той же кнопкой мяч выбивают из своей штрафной.
  recordShot() {
    if (!this.team) return;
    const m = this.team.match;
    m.shotBy = this;
    const {shot,target,z} = shotFlight(m.ball,this.team.attackGoalX);
    const clear = !shot && !m.restart?.direct;
    m.fixture?.shot(m,this,target,clear);
    this.team.bump(clear ? 'clear' : 'shot');
    if (clear) return;
    if (z !== undefined && !m.restart) m.otherTeam(this.team).memory?.shot(z,m.ball.mesh.position.z);
    if (this.team.seqPasses >= 3) this.team.bump('shotAfter3');
  }

  sendBall(ball,dir,power,lift,curl=0,sound,weightError=0,top=0) {
    if (this.team?.match.onDelivery?.(this)===false) return false;
    // Погрешность только при реальном касании. Предпросмотр паса и
    // поиск адресата не меняют генератор и не поворачивают прицел.
    const cross=sound==='cross';
    if(weightError>0) {
      const k=1+(matchRandom.next()*2-1)*weightError;
      power*=k;lift*=k;
    }
    if ((cross || sound==='pass') && this.ability!==NEUTRAL) {
      const a=this.ability, distance=Math.max(0,(power-10)*1.75), worn=execution(this);
      const technique=weightError>0 ? a.longPass : cross ? a.cross : passSkill(this,distance);
      const noise=(cross ? .021 : .004+Math.min(.012,distance*.00042)) * worn *
        (1+this.sprintBoost*.52) * Math.max(.25,1-5*(technique-1));
      // Уставший недодаёт. Дальность дуги растёт как квадрат силы, поэтому
      // навесу достаётся половина той же недодачи.
      if (worn>1) {
        const k=1-matchRandom.next()*(worn-1)*CONFIG.player.fitness.touch.short*(lift>1 ? .5 : 1);
        power*=k;
        lift*=k;
      }
      const corner=cross && this.team?.match.restart?.type==='corner';
      dir=this._scatter(dir,corner ? noise*a.deadBall : noise);
      // Опека, разворот и усталость. У подачи и диагонали погрешность своя.
      if(!cross && !(weightError>0)) power*=slipPass(this,ball,dir);
    }
    ball.strike(dir,power,lift,curl,cross?'pass':sound,top);
    return true;
  }

  aiKick(ball, dir, power, lift, curl = 0, anim = null, weightError = 0) {
    const d = Math.hypot(dir.x, dir.z) || 1;
    const ndir = { x: dir.x / d, z: dir.z / d };
    const foot = this.kickFoot(ball);
    // МЯЧ ЗА СПИНУ ОТПРАВЛЯЮТ ПЯТКОЙ. Прежде тут при любом угле играл тычок
    // вперёд, а корпус потом доворачивался — до 180° за считаные кадры. Замер
    // по двум матчам: 42 % касаний AI шли под углом больше 100° к взгляду.
    const trick = this.trickTouch(ndir.x, ndir.z, ball);
    const contactSound=anim==='instep'||anim==='side'||anim==='chip' ? 'kick' : anim==='cross' ? 'cross' : 'pass';
    if (trick) {
      return this.playTrick(trick, ball, ndir, power, lift, curl, contactSound, dir.top);
    }
    // Накат входит в расчёт дуги, поэтому приходит вместе с направлением.
    if (!this.sendBall(ball, ndir, power, lift, curl, contactSound, weightError, dir.top)) return false;
    this.lastKick = { foot, contact: contactSound==='kick' ? anim : 'inside' };
    // В этом такте поворот ещё выполнит aiUpdate. На втором повороте
    // плечи дёргались вдвое быстрее, чем при человеческом ударе.
    this._faceLock = Math.atan2(ndir.x, ndir.z);
    this._faceLockT = CONFIG.player.strikeFaceTime;
    this.kickCooldown = CONFIG.player.kickCooldown;
    this.ownEpisodeT = 0; // передача закрывает эпизод владения
    if (typeof anim === 'string') this.playStrike(anim);
    else if (anim) this.playOneShot(anim.name, anim.ts, anim.at, anim.end);
    else this.playStrike('pass');
    // КОРПУС В УДАРЕ — И У AI ТОЖЕ. Первая редакция слоя вешалась только на
    // человеческие ветки (shoot и doCross), а через aiKick идут ВСЕ касания
    // двадцати одного компьютерного игрока — то есть почти всё, что зритель
    // видит в матче. Один вызов здесь закрывает их пасы, навесы и удары разом.
    this.setStrikeLean({
      clip: this.currentName,
      lift,
      power: Math.min(1, power / CONFIG.shot.powerMax),
      foot,
    });
    return true;
  }

  update(dt, input, ball) {
    if(this.fall)return this.aiUpdate(dt,{x:0,z:0});
    this.turnLook = null;
    const P = CONFIG.player;
    const APP = P.approach;
    const F = CONFIG.field;
    const pos = this.group.position;

    if (this.kickCooldown > 0) this.kickCooldown -= dt;
    if (this.challengeCd > 0) this.challengeCd -= dt;
    if (this.cutT > 0) this.cutT -= dt;
    if (this.tackleCd > 0) this.tackleCd -= dt;
    if (this._slideCd > 0) this._slideCd -= dt;
    if (this.feintCd > 0) this.feintCd -= dt;
    // Обыгранность финтом тает и у управляемого. Рулить она им не рулит (это
    // отняло бы у человека управление), но обязана СГОРЕТЬ: иначе игрок,
    // купивший финт и тут же взятый под курсор, вернулся бы в AI с висящей
    // на нём просроченной меткой
    if (this.ai && this.ai.feint) {
      this.ai.feint.t -= dt;
      if (this.ai.feint.t <= 0) this.ai.feint = null;
    }
    this.updateTackle(dt, ball);
    if (this.team?.match.state === 'restart') return;
    const downed = this.downT > 0; // лежим после броска — ввод не работает

    // ФИНТ (Shift / LT). Заказ читается ДО движения и до касания при ведении:
    // толчок мяча обязан случиться раньше, чем ведение вернёт его под ногу.
    // Не исполнился (нет мяча, кулдаун) — заказ снимаем, иначе он дождался
    // бы владения и выстрелил сам по себе через секунду.
    const manual=input.consumeFeint?.();
    const motion=input.turn?.read(this,input,ball,dt,manual);
    const feint=manual || motion;
    if (feint && !input.strikeCommitted && !this.pendingStrike) {
      const {aim,fake} = feint;
      const fl = Math.hypot(aim.x, aim.z);
      const stick = fl > 0.01 ? { x: aim.x / fl, z: aim.z / fl } : null;
      this.tryFeint(ball, stick, motion || {fake});
    }
    const feintMove = this.updateFeint(dt, ball, input);

    // Замах удара, два режима (решение Олега, 17.07.2026):
    // - начал замах НА БЕГУ (быстрее runKeepSpeed) — бег продолжается, будет
    //   удар с хода подъёмом; стрелки продолжают рулить бегом;
    // - начал С МЕСТА / на шаге — прицельная стойка: игрок тормозит, взгляд
    //   заморожен, стрелки двигают прицел по створу (щечка, как раньше)
    const m=this.team?.match, owner=m?.toucher;
    const defending=m?.state==='play' && !this.isToucher &&
      (owner ? owner.team!==this.team : m.possession!==this.team) &&
      ball.mesh.position.y<P.kickMaxBallY;
    const touch = input.touch;
    const marking = touch?.action === 'mark';
    // Между касаниями ведущего арбитр на несколько кадров освобождает мяч.
    // На удержанном ОТБОРЕ продолжаем перекрывать линию между ним и воротами.
    const jockey=defending && !downed && !owner?.isKeeper &&
      (marking || (input.pass.held && input.pass.defending && !!owner));
    const pressing=defending && touch?.action === 'press' && !downed &&
      !owner?.isKeeper && this.diveT<=0 && this.tackleT<=0 && !feintMove;
    const aiming = input.shot.held && !input.shot.defending;
    const speedNow = Math.hypot(this.vel.x, this.vel.z);
    if (aiming && !this.chargeRun && speedNow > CONFIG.shot.runKeepSpeed) this.chargeRun = true;
    if (!aiming) this.chargeRun = false;
    if (!input.shot.held) this.shotSpent = false;
    const bpEarly = ball.mesh.position;
    // Прицельная стойка — только под мяч, который реально играется с газона.
    // Если мяч ЛЕТИТ на игрока, удержание D означает заказ ЗАМЫКАНИЯ: ноги
    // обязаны бежать под мяч, а не вкапываться в газон. Раньше игрок замирал
    // и навес проходил в метре от него (замер в живой игре 24.07)
    // ЗАЯВКА НА ЗАМЫКАНИЕ (правило с 29.07.2026). Заявку подаёт ЛЮБАЯ боевая
    // кнопка — удар, пас и пас на ход: «пока зажата кнопка удара (или паса),
    // пока мяч летит к игроку, это считается заявкой» (просьба Олега).
    //
    // Окно считается по ДОСТИЖИМОСТИ, а не по прежним 14 м: навес с фланга
    // летит около двух секунд с двадцати с лишним метров, и на прежнем радиусе
    // заявку нельзя было подать в принципе — ноги трогались с места лишь в
    // последнюю секунду. Условие «мяч уже снижается» тоже снято: на восходящей
    // ветке подачи бежать под неё как раз и надо.
    const passOrder=input.pass.held || input.through.held ||
      input.pass.consumePeek()!==null || input.through.consumePeek()!==null ||
      this.pendingStrike?.type==='pass' || this.pendingStrike?.type==='through';
    const rcvTeam = this.team;
    const assigned=rcvTeam?.receiver===this && rcvTeam.receiveTimer>0;
    // В последние такты игрок уже подставил грудь или поднял ногу.
    // Сохраняем эту позу и шаг до встречи, даже если ПАС уже отпустили.
    const redirect=assigned && passOrder && !aiming && !input.hasSwipe &&
      !this.aerialStrike && this.steps && !this.airPose?.hit && this.airPose?.lead<=P.trap.plant &&
      rcvTeam.match.possession===rcvTeam && rcvTeam.match.lastTouch!==this;
    const claiming = aiming || (passOrder && !redirect);
    const CL = P.aerial.claim;
    const claimReach = CL.lead * (this._runSpeedCap() || P.speed) + APP.strikePursuitRange;
    const dClaim = Math.hypot(bpEarly.x - pos.x, bpEarly.z - pos.z);
    // Мяч должен ИДТИ КО МНЕ: иначе зажатая кнопка тянула бы игрока за любым
    // мячом в поле, в том числе за улетающим прочь
    const closingClaim = (bpEarly.x - pos.x) * ball.vel.x + (bpEarly.z - pos.z) * ball.vel.z < 2;
    const aerialIntent = !!this.aerialStrike ||
      (claiming && !downed && this.diveT <= 0 && this.kickCooldown <= 0 &&
        bpEarly.y > P.kickMaxBallY && closingClaim && dClaim < claimReach);
    const brake = aiming && !this.chargeRun && !aerialIntent;

    // --- Бег: плавный разгон к желаемой скорости (спринт — быстрее) ---
    // На дальней передаче ПРЕСС даёт ускорение и под высоким мячом.
    const chase = touch?.action === 'press' && dClaim > CONFIG.touch.press.sprint;
    // Стик вернулся в центр: игрок останавливается с мячом, даже если
    // палец ещё лежит на РЫВКЕ.
    const stick = Math.hypot(input.move.x, input.move.z);
    this.stickIdle = stick > APP.intentDeadZone ? 0 : this.stickIdle + dt;
    const halt = this.stickIdle > P.sprintHalt && (this.hasBall || this.ballApproach?.kind === 'dribble');
    const dash = input.sprint && !halt;
    let sprinting = (dash || chase) && !brake;
    let approachMove = null;
    let easing = false;
    let strikeMove = null;
    let approachIntentAtContact = null;

    // На быстром беге кнопка действия превращает стрелки в ПРИЦЕЛ. Пока
    // навес/пас/удар заряжается или ждёт окно дополнительных тапов, ноги
    // сохраняют разбег к мячу и не принимают резкую смену прицела за поворот.
    // В обороне это не включается: без владения S остаётся навалом корпусом.
    const strikeCommitted = !!input.strikeCommitted && !jockey && !input.shot.defending;
    // «Эпизод владения» покрывает случай, когда спринтерский толчок только что
    // вынес мяч вперёд из зоны контроля (hasBall/isToucher на миг false): игрок
    // ещё хозяин, если мяч рядом, низом и НЕ у соперника (фидбек Олега 22.07:
    // при навесе/ударе на бегу со стиком вбок игрок убегал от мяча).
    const mmatch = this.team && this.team.match;
    const oppHasBall = mmatch && mmatch.toucher &&
      mmatch.toucher !== this && mmatch.toucher.team !== this.team;
    const inEpisode = this.ownEpisodeT > 0 && !oppHasBall &&
      bpEarly.y <= P.kickMaxBallY &&
      Math.hypot(bpEarly.x - pos.x, bpEarly.z - pos.z) < APP.strikePursuitRange;
    const ownsBallForStrike =
      this.isToucher === true || this.hasBall || this.controlling || inEpisode;
    if (strikeCommitted && ownsBallForStrike &&
        (speedNow > P.sprintTouchMinSpeed || this.sprintBoost > 0.35)) {
      this.strikeContactLock = true;
    }
    if (!strikeCommitted && !this.pendingStrike) this.strikeContactLock = false;
    const strikeRunLock = this.strikeContactLock && !brake &&
      !downed && this.diveT <= 0 && bpEarly.y <= P.kickMaxBallY &&
      (speedNow > P.sprintTouchMinSpeed || this.sprintBoost > 0.35);

    // Замах навеса/удара/паса на бегу, но спринтерский толчок вынес мяч вперёд
    // из зоны контроля: поднимаем ТО ЖЕ обязательство добежать, что и при
    // обычном ведении (безлимитная погоня), — ноги гонятся за своим мячом, а
    // стик работает прицелом и не уводит вбок. strikeRunLock один держал мяч
    // лишь в strikePursuitRange, и сильный толчок вырывался за него, унося
    // игрока по стику (фидбек Олега 22.07: «убегает от мяча при навесе/беге»).
    if (this.strikeContactLock && !this.ballApproach && !this.pendingStrike &&
        !brake && !downed && this.diveT <= 0 && bpEarly.y <= P.kickMaxBallY) {
      const ddLock = Math.hypot(bpEarly.x - pos.x, bpEarly.z - pos.z);
      if (ddLock > APP.contactRadius && ddLock < APP.maxSwitchDist) {
        this.beginBallApproach('dribble', ball);
      }
    }

    // Обязательство завершить касание. Пока оно живо, стик запоминается как
    // будущий курс, но ноги каждый кадр пересчитывают погоню за движущимся мячом.
    // Это не магнит мяча: меняется только траектория футболиста.
    if (this.ballApproach) {
      const a = this.ballApproach;
      a.ttl -= dt;
      a.age += dt;
      const intentLen = Math.hypot(input.move.x, input.move.z);
      if (intentLen > APP.intentDeadZone) {
        a.intent = { x: input.move.x / intentLen, z: input.move.z / intentLen };
      }

      const approachDist = Math.hypot(bpEarly.x - pos.x, bpEarly.z - pos.z);
      const controlSeen = this.isToucher === true && approachDist <= P.stickyRadius &&
        bpEarly.y < CONFIG.ball.radius * 2.2;
      a.controlTime = controlSeen ? a.controlTime + dt : 0;
      const cancelRun = a.kind==='switch' && a.age>.09 && intentLen>.6 &&
        (input.move.x*(bpEarly.x-pos.x)+input.move.z*(bpEarly.z-pos.z)) < -.35*approachDist &&
        this.team?.receiver!==this && approachDist>1.6;
      const unavailable = cancelRun || a.ttl <= 0 || downed || this.diveT > 0 || brake ||
        this.kickCooldown > 0 || bpEarly.y > APP.maxBallY;
      if (unavailable) {
        this.cancelBallApproach();
      } else {
        if (a.kind === 'dribble' && approachDist >= APP.departRadius) a.contactArmed = true;
        a.closest = Math.min(a.closest, approachDist);
        if (a.kind === 'switch') {
          if (approachDist <= APP.missArmDist) a.missArmed = true;
          if (a.missArmed && approachDist > a.closest + APP.missMargin) {
            this.cancelBallApproach(); // добежал в зону, но мяч уже прошёл мимо
          }
        }
        // Мяч ещё под ногой, а стик просит другой курс или остановку. Манёвр
        // начинаем сразу, но не резче, чем бутса успеет вернуться к мячу.
        const share = a.kind === 'dribble' && this.isToucher && this.keptTouch &&
          (stick <= APP.intentDeadZone || input.knock || sprintCut(this, input.move))
          ? turnShare(this, ball, input.move, sprintTouchIn(this, true), dt) : 0;
        if (this.ballApproach && (share === 1 || this._ballApproachComplete(a, ball, approachDist))) {
          approachIntentAtContact = a.intent;
          this.cancelBallApproach();
        }
        if (this.ballApproach) {
          approachMove = pursuitBall(pos.x, pos.z, ball, P.speed * P.sprintFactor * this.fitness.pace(1));
          if (share > 0) {
            const d = turnStep(this, input.move, P.ground.brake * share * dt);
            this.vel.x += d.x;
            this.vel.z += d.z;
            approachMove = null;
            easing = true;
          }
          if (a.kind === 'switch' && approachDist > APP.autoSprintDist) sprinting = true;
        }
      }
    }

    // Пас или подача адресованы ЭТОМУ игроку (курсор уже на нём): до касания
    // мяча ноги бегут ТОЛЬКО на мяч/точку прилёта — стрелки в это время
    // выбирают направление будущего удара, а не курс бега (фидбек Олега
    // 22.07: замыкающий убегал по стику; теперь правило живёт весь эпизод —
    // и пока подача летит, и когда мяч уже опустился и катится в штрафной).
    // Нажатый удар (pendingStrike) ведёт своей веткой ниже — цель та же.
    let receiverMove = null;
    // Приём и скидка в касание — разные намерения. В штрафной действуют
    // те же правила. Удержание или очередь удара забирают приоритет сразу.
    const receivingLob=assigned && rcvTeam.waitingForLob;
    const receiveFree=!input.strikeCommitted && !input.hasSwipe && !this.pendingStrike &&
      !this.aerialStrike && !aerialIntent && !downed && this.diveT<=0 &&
      rcvTeam?.match?.possession===rcvTeam && rcvTeam?.match?.lastTouch!==this;
    const air=receiveFree || redirect ? airRead(this,ball,assigned) : null;
    shapeReceive(this,air,false,input.move);
    if (assigned && (!this.hasBall || receivingLob) && !downed && this.diveT <= 0 && !brake &&
        this.kickCooldown <= 0) {
      let tgt = null;
      if (bpEarly.y > P.kickMaxBallY) {
        // Верховой мяч: к точке прилёта (не за тенью мяча)
        tgt = predictLanding(ball, P.aerial.contactY) || rcvTeam.receiveTarget;
      } else if (rcvTeam.receiveSpace && rcvTeam.receiveTarget) {
        // ПАС В ЗОНУ НИЗОМ. До 28.07.2026 цель ставилась ТОЛЬКО верховому мячу,
        // и управляемый человеком адресат наземного паса гнался за самим мячом
        // по кратчайшей (pursuitBall целится с упреждением ВПЕРЁД мяча). То есть
        // весь смысл паса на перспективу — «беги в точку, мяч придёт туда» —
        // для человека не работал: его игрок срезал угол к мячу и приходил
        // не в зону, а в бок траектории.
        const rt = rcvTeam.receiveTarget;
        const dLeft = Math.hypot(rt.x - bpEarly.x, rt.z - bpEarly.z);
        // …но у самой точки мяч уже там, и гнаться надо за мячом
        if (dLeft > APP.strikeHoldRadius) tgt = rt;
      }
      if (air) {
        receiverMove=air.move;
        approachMove=null;
        sprinting=input.sprint || Math.hypot(air.move.x,air.move.z)>.62;
      } else if (bpEarly.y<=P.kickMaxBallY && rcvTeam.receiveTarget) {
        receiverMove=meetGround(this,ball,rcvTeam.receiveTarget,rcvTeam.receiveSpace);
        approachMove=null;
        sprinting=input.sprint || (rcvTeam.receiveSpace &&
          Math.hypot(rcvTeam.receiveTarget.x-pos.x,rcvTeam.receiveTarget.z-pos.z)>3);
      } else if (tgt) {
        const dcx = tgt.x - pos.x;
        const dcz = tgt.z - pos.z;
        const dc = Math.hypot(dcx, dcz);
        if (dc > APP.strikeHoldRadius) {
          receiverMove = { x: dcx / dc, z: dcz / dc };
          if (dc > 2) sprinting = true; // далеко от точки — врываемся на скорости
        }
      } else {
        // Мяч низом (пас в ноги / опустившаяся подача): навстречу мячу
        const dBall = Math.hypot(bpEarly.x - pos.x, bpEarly.z - pos.z);
        if (dBall > APP.strikeHoldRadius) {
          receiverMove = pursuitBall(pos.x, pos.z, ball, P.speed * P.sprintFactor * this.fitness.pace(1));
          if (dBall > 2) sprinting = true;
        }
      }
    }

    // Врывание под замыкание: пока держим D, а мяч ЛЕТИТ на нас, ноги идут к
    // точке встречи — до замаха это точка прилёта, во время замаха её ведёт сам
    // замах. Без этого прицельная стойка вкапывала игрока и навес проходил
    // мимо в метре (замер в живой игре 24.07)
    let aerialTarget = null;
    if (aerialIntent && !downed && this.diveT <= 0) {
      // Цель врывания — та же точка, куда прогноз ставит ноги под удар (под
      // волей это шаг ЗА точку прилёта, чтобы мяч пришёл на бутсу). Во время
      // замаха её ведёт сам замах. Раньше ноги бежали в точку прилёта, а мяч
      // оказывался у живота — бутса промахивалась почти на метр
      if (this.aerialStrike && this.aerialStrike.point) {
        aerialTarget = this.aerialStrike.point;
      } else {
        // Горизонт прогноза — окно ЗАЯВКИ, а не прежние interceptT: пока кнопка
        // зажата, мяч ведётся с самого начала полёта (навес с фланга летит
        // ~1.8 с, и заявку надо принимать сразу). Время встречи отдаём дальше:
        // по нему считается темп подхода.
        const pre = this.predictAerialContact(ball, P.aerial.claim.lead);
        aerialTarget = pre.dist < Infinity
          ? { x: pre.tx, z: pre.tz, t: pre.t }
          : predictLanding(ball, P.aerial.contactY);
      }
      if (aerialTarget) {
        const dTa = Math.hypot(aerialTarget.x - pos.x, aerialTarget.z - pos.z);
        if (dTa > 2 && !this.aerialStrike) sprinting = true; // далеко — врываемся
      }
    }

    // Инерция спринта (фидбек Олега): включается быстро, спадает плавно.
    // Отпустил ⚡/E — темп ещё живёт ~секунду: можно отпустить спринт
    // и тут же пробить с лёта на скорости
    const boostK = sprinting ? Math.min(1, dt * 12) : Math.min(1, dt / P.sprintInertia);
    this.sprintBoost += ((sprinting ? 1 : 0) - this.sprintBoost) * boostK;
    // Кап скорости дриблинга — только когда мяч РЕАЛЬНО у ноги: за своим
    // оттолкнутым мячом бежим в полный спринт. Иначе на развороте 180° мяч
    // после толчка (×1.5 скорости) был быстрее закапанного игрока (гистерезис
    // hasBall тянется до 2.4 м) — вечный отрыв (фидбек Олега 22.07)
    const ballAtFoot = Math.hypot(bpEarly.x - pos.x, bpEarly.z - pos.z) < P.stickyRadius;
    let maxSpeed = P.speed * (this.hasBall && ballAtFoot
      ? P.dribbleSpeedFactor + (P.sprintBallFactor - P.dribbleSpeedFactor) * this.sprintBoost : 1);
    maxSpeed *= (1 + (P.sprintFactor - 1) * this.sprintBoost) * this.fitness.pace(this.sprintBoost);
    if (this.ballApproach?.kind === 'dribble') {
      // До своего мяча дотягиваемся на уже набранной скорости, даже если
      // РЫВОК отпущен. Иначе торможение начиналось бы с погони.
      maxSpeed = Math.max(maxSpeed, Math.min(Math.max(speedNow, this.touchSpeed || 0), P.speed * P.sprintFactor));
    } else if (input.feintHeld && this.hasBall && ballAtFoot) {
      // Ближний контроль стоит темпа. С первым касанием остаток рывка
      // больше не разгоняет короткий шаг.
      maxSpeed = closePace(this);
    }
    let mvx = (brake || downed) ? 0 : input.move.x;
    let mvz = (brake || downed) ? 0 : input.move.z;

    // Бросок корпусом: несёт по курсу ласточки, руль отключён
    if (this.diveT > 0 && this.diveDir) {
      mvx = this.diveDir.x;
      mvz = this.diveDir.z;
      maxSpeed = Math.max(maxSpeed, P.aerial.dive.lunge);
    } else if (this.tackleT > 0 && this.tackleDir) {
      // Подкат: скользим по слайду с затуханием, руль отключён
      mvx = this.tackleDir.x;
      mvz = this.tackleDir.z;
      const kT = Math.max(0, this.tackleT / P.tackle.time);
      const sTop = this.tackleSpeed || P.tackle.speedMin;
      maxSpeed = P.tackle.speedEnd + (sTop - P.tackle.speedEnd) * kT;
    }

    if (strikeRunLock) {
      const dd = Math.hypot(bpEarly.x - pos.x, bpEarly.z - pos.z);
      // Свой мяч на замахе догоняем на всей дистанции эпизода (не только
      // strikePursuitRange): сильный спринт-толчок вырывался за неё
      if (dd < APP.maxSwitchDist) {
        if (dd > APP.strikeHoldRadius) {
          strikeMove = pursuitBall(pos.x, pos.z, ball, P.speed * P.sprintFactor * this.fitness.pace(1));
        } else {
          // Мяч прямо у бутсы: продолжаем прежний разбег. Использовать здесь
          // input.move нельзя — это и есть направление будущего действия.
          const runLen = Math.hypot(this.vel.x, this.vel.z);
          strikeMove = runLen > 0.4
            ? { x: this.vel.x / runLen, z: this.vel.z / runLen }
            : { x: this.facing.x, z: this.facing.z };
        }
        mvx = strikeMove.x;
        mvz = strikeMove.z;
      }
    }

    // Ожидание исполнения (пас/удар нажат, мяч ещё не в зоне ноги): игрок
    // ДОБЕГАЕТ до мяча сам, а стик в это время рулит НАПРАВЛЕНИЕМ паса,
    // не уводя бег — раньше смена направления в этот момент «убегала от
    // мяча» и пас сгорал (фидбек Олега, 18.07.2026). Так это делает PES:
    // код доводит игрока до касания, направление берётся из намерения.
    if (this.pendingStrike && !brake && !downed && this.diveT <= 0) {
      // Мяч летит верхом, а игрок ждёт удар — бежим не за тенью мяча,
      // а к ТОЧКЕ ПРИЗЕМЛЕНИЯ (замыкание навеса: врывание на прилёт)
      let tx = bpEarly.x;
      let tz = bpEarly.z;
      let range = APP.strikePursuitRange;
      if (bpEarly.y > P.kickMaxBallY &&
          (this.pendingStrike.type === 'shot' || this.pendingStrike.type === 'swipe')) {
        const land = predictLanding(ball, P.aerial.contactY);
        if (land) {
          tx = land.x;
          tz = land.z;
          range = 16; // под навес добегаем издалека
        }
      }
      const dd = Math.hypot(tx - pos.x, tz - pos.z);
      if (dd < range && dd > APP.strikeHoldRadius) {
        mvx = (tx - pos.x) / dd;
        mvz = (tz - pos.z) / dd;
      }
    }

    // pendingStrike уже сам добегает к мячу/точке приземления и имеет приоритет.
    // В остальных случаях latch заменяет боковой ввод жёстким pursuit до контакта.
    if (approachMove && !this.pendingStrike && !brake && !downed && this.diveT <= 0) {
      mvx = approachMove.x;
      mvz = approachMove.z;
    } else if (easing) {
      mvx = this.vel.x / maxSpeed;
      mvz = this.vel.z / maxSpeed;
    }

    // Бег адресата на мяч — ниже latch/удара по приоритету, но выше
    // бокового стика: пока удар не нажат, ноги идут к мячу/точке прилёта
    if (receiverMove && (!this.pendingStrike || redirect) && !approachMove && !strikeMove) {
      mvx = receiverMove.x;
      mvz = receiverMove.z;
      // airRead задаёт долю полного спринта. На коротком последнем
      // шаге сохраняем рассчитанный темп при любом положении кнопки.
      if(air)maxSpeed=air.speed;
    }

    // Замах замыкания — приоритет надо всем: ноги ДОБЕГАЮТ до точки контакта,
    // а не стоят и не уходят по стику (стрелки в это время — прицел удара).
    // Так рождается врывание: игрок встречает мяч на ходу, и сила разбега
    // уходит в удар (aerial.runPower). Мяч ждать себя не заставляет.
    let aerialMove = null;
    if (aerialTarget) {
      // Время до встречи: в замахе его ведёт сам замах, до замаха — прогноз.
      // По нему считается ТЕМП подхода, иначе игрок проскакивает точку.
      const tMeet = this.aerialStrike
        ? this.aerialStrike.hitAt - this.aerialStrike.t
        : (aerialTarget.t != null ? aerialTarget.t : null);
      if(this.aerialStrike?.passKind) {
        // За оставшиеся шаги погасить боковую скорость. На последнем
        // шаге не проезжать мимо мяча по инерции обычного замыкания.
        maxSpeed=P.speed*P.sprintFactor*this.fitness.pace(1);
        const k=Math.min(1,dt*APP.accel);
        const coast=dt*(1-k)/k*(1-Math.pow(1-k,Math.max(0,tMeet/dt)));
        const dx=aerialTarget.x-pos.x-this.vel.x*coast;
        const dz=aerialTarget.z-pos.z-this.vel.z*coast;
        const den=Math.max(.001,Math.hypot(dx,dz),maxSpeed*(tMeet-coast));
        aerialMove={x:dx/den,z:dz/den};
      } else aerialMove = this.strikeApproach(aerialTarget.x, aerialTarget.z, tMeet);
      mvx = aerialMove.x;
      mvz = aerialMove.z;
    }

    // ФИНТ ЗАБИРАЕТ РУЛЬ ЦЕЛИКОМ — и курс, и потолок скорости. Потолок именно
    // ЗАМЕНЯЕТСЯ, а не ограничивается: у проброса мимо он ВЫШЕ обычного (это
    // рывок мимо защитника), а у разворота — заметно ниже, и Math.min забрал
    // бы у первого весь смысл
    if (feintMove) {
      mvx = feintMove.x;
      mvz = feintMove.z;
      if (feintMove.cap != null) maxSpeed = feintMove.cap;
    }

    // Между смягчением и первым шагом не обгоняем опускающийся мяч.
    // На пробросе сохраняем разгон. Пас в касание живёт своей веткой.
    if(this.airPose?.hit && !this.airPose.run && this.kickCooldown>0 &&
        mmatch?.lastTouch===this && !this.pendingStrike && !strikeCommitted && !downed &&
        !this.tackleT && !feintMove && bpEarly.y>P.trap.minAir) {
      const along=ball.vel.x*mvx+ball.vel.z*mvz;
      maxSpeed=Math.min(maxSpeed,Math.max(.6,along+.35));
    }
    if (pressing) {
      const move = pressMove(pos, ball, input.move);
      mvx = move.x;
      mvz = move.z;
    }
    if (jockey && this.tackleT<=0 && !feintMove) {
      const op=owner?.group.position || bpEarly, velocity=owner?.vel || ball.vel, G=P.ground;
      const goal=this.team.ownGoalX-op.x;
      const len=Math.hypot(goal,op.z)||1;
      const dx=op.x+goal/len*G.contain+velocity.x*.16-pos.x;
      const dz=op.z-op.z/len*G.contain+velocity.z*.16-pos.z;
      const d=Math.hypot(dx,dz);
      const k=1/Math.max(1.8,d);
      mvx=dx*k+input.move.x*.60;
      mvz=dz*k+input.move.z*.60;
      const scale=Math.max(1,Math.hypot(mvx,mvz));
      mvx/=scale; mvz/=scale;
    }
    const challenge=this.challenge && challengeStep(this,input.move);
    if(challenge) {mvx=challenge.x;mvz=challenge.z;}
    const urgent=approachMove || strikeMove || receiverMove || aerialMove || challenge || this.cutT>0;
    if (feintMove || this.diveT>0 || this.tackleT>0 || this.aerialStrike || downed) {
      const k=Math.min(1,dt*((urgent || feintMove) ? APP.accel : P.accel));
      this.vel.x+=(mvx*maxSpeed-this.vel.x)*k;
      this.vel.z+=(mvz*maxSpeed-this.vel.z)*k;
    } else drive(this,mvx*maxSpeed,mvz*maxSpeed,dt,urgent || jockey || pressing,sprinting);
    this.wish.x=mvx*maxSpeed;
    this.wish.z=mvz*maxSpeed;
    pos.x += this.vel.x * dt;
    pos.z += this.vel.z * dt;

    // Не убегаем дальше зоны за полем
    const maxX = F.length / 2 + F.apron - 2;
    const maxZ = F.width / 2 + F.apron - 2;
    pos.x = Math.max(-maxX, Math.min(maxX, pos.x));
    pos.z = Math.max(-maxZ, Math.min(maxZ, pos.z));

    // Match определяет владельца до движения и запаздывает на кадр, поэтому
    // настоящий первый контакт фиксируем здесь — уже ПОСЛЕ шага футболиста.
    if (this.ballApproach) {
      const contactDist = Math.hypot(bpEarly.x - pos.x, bpEarly.z - pos.z);
      const a = this.ballApproach;
      if (bpEarly.y <= APP.maxBallY && this._ballApproachComplete(a, ball, contactDist)) {
        approachIntentAtContact = a.intent;
        this.cancelBallApproach();
      }
    }

    // --- Разворот корпуса. Вблизи ворот D заказывает опорный шаг,
    // включая короткий тап и приём с разворота. Жест и финт сохраняют
    // собственное направление. Защитный D по-прежнему означает отбор.
    // При ведении, пока мяч ДАЛЕКО впереди, игрок смотрит НА МЯЧ и бежит за
    // ним — корпус разворачивается на новый курс только когда мяч рядом с ногой
    // (фидбек Олега: иначе игрок доворачивался раньше мяча, и мяч «прилетал
    // сбоку»). Вне ведения — обычный разворот в сторону бега.
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const liningUp = !input.shot.defending && !input.feintHeld && !oppHasBall &&
      !downed && !this.feint && this.diveT<=0 && this.tackleT<=0 && this.kickCooldown<=0 &&
      !aerialIntent && bpEarly.y<P.kickMaxBallY && dClaim<APP.strikePursuitRange &&
      (aiming || input.shot.consumePeek()!==null || this.pendingStrike?.type==='shot');
    const gx = liningUp && this.team ? this.team.attackGoalX-bpEarly.x : 0;
    const range = Math.hypot(gx,bpEarly.z);
    const pivot = liningUp && gx!==0 && range<CONFIG.shot.turnRange;
    if (pivot) {
      this._faceLock=Math.atan2(gx,-bpEarly.z);
      this._faceLockT=P.strikeFaceTime;
    }
    if (this._driveFeintSpin(dt)) {
      // Разворот Марадоны: корпус крутит сам финт, обычная логика молчит
    } else if (this._driveFaceLock(dt)) {
      // Корпус доезжает в только что нанесённый удар (см. faceStrike)
    } else if (this.aerialStrike && this.aerialStrike.aimRot != null) {
      // Замах замыкания: корпус доворачивается в удар РОВНО к мигу контакта —
      // не раньше (иначе игрок бежит боком) и не позже (иначе бьёт мимо кадра)
      this._turnIntoStrike(dt);
    } else if (air && air.t<.32 && air.margin<.48) {
      const d=air.face-this.rot, limit=P.turnMax*dt;
      this.rot+=THREE.MathUtils.clamp(Math.atan2(Math.sin(d),Math.cos(d))*dt*P.turnRate,-limit,limit);
    } else if (!brake && speed > 0.5) {
      let want;
      const bpp = ball.mesh.position; // bp определяется ниже — берём позицию напрямую
      const bd2 = Math.hypot(bpp.x - pos.x, bpp.z - pos.z);
      if(challenge?.face!=null) want=challenge.face;
      else if (this.ballApproach && bd2 > APP.contactRadius) {
        want = Math.atan2(bpp.x - pos.x, bpp.z - pos.z);
      } else if (this.controlling && bd2 > P.dribbleChaseDist) {
        want = Math.atan2(bpp.x - pos.x, bpp.z - pos.z); // смотрим на мяч, пока догоняем
      } else {
        want = this.steps?.balance?.course(this, speed) ?? Math.atan2(this.vel.x, this.vel.z);
      }
      let d = want - this.rot;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      // Тяжесть разворотов растёт с инерцией темпа (на выбеге — тоже тяжёлые).
      // Потолок в °/кадр обязателен: без него множитель «доля остатка за кадр»
      // давал 42° в первом кадре разворота на 180° и вязкий хвост после.
      const turn = P.turnRate * (1 - (1 - P.sprintTurnFactor) * this.sprintBoost);
      const step = P.turnMax * dt;
      const want2 = d * Math.min(1, turn * dt);
      this.rot += Math.max(-step, Math.min(step, want2));
    }
    // Новый курс виден по голове и плечам раньше, чем его примут ноги.
    this.turnLook = stick > APP.intentDeadZone && speed > P.sprintTouchMinSpeed && !downed && !this.feint &&
      (this.hasBall || this.ballApproach?.kind === 'dribble') &&
      this.vel.x * input.move.x + this.vel.z * input.move.z < .87 * speed * stick
      ? Math.atan2(input.move.x, input.move.z) : null;
    this.guarding = jockey || pressing;
    if (jockey && speed<4.6 && !this.tackleT) {
      const angle=Math.atan2(bpEarly.x-pos.x,bpEarly.z-pos.z)-this.rot;
      this.rot+=Math.atan2(Math.sin(angle),Math.cos(angle))*Math.min(1,dt*P.turnRate);
    }
    this.group.rotation.y = this.rot;

    // В этом же такте ставим позу, записываем её в повтор и только затем
    // интегрируем мяч. Положение мяча в момент удара остаётся неизменным.
    if(receiveFree && this.kickCooldown<=0 && !this.feint && this.tackleT<=0 &&
        !this.slideRecover && this.jumpT<=0 && bpEarly.y>=P.trap.minAir) {
      const c=this.bodyContactPoint(bpEarly);
      if(approaching(this,ball,c)) {
        const got=this.trapBall(ball,c,input.move,{technical:!!input.feintHeld,sprint:input.sprint});
        if(got && input.feintHeld)input.markControl?.();
      }
    }
    this._updateAnim(dt, speed);

    this.shadow.position.x = pos.x;
    this.shadow.position.z = pos.z;

    // --- Контроль мяча: гистерезис (фидбек Олега, 17.07.2026, вторая итерация) ---
    // ПОДОБРАТЬ мяч можно только вплотную (controlRadius), но раз подобрал —
    // «поводок» дриблинга тянется до controlKeepRadius: на спринте (мяч в 1.7 м)
    // и в поворотах контроль не рвётся, мяч доворачивает за дугой игрока.
    // Раньше зона была одна: спринт выталкивал мяч за неё, и контроль умирал.
    const bp = ball.mesh.position;
    const dist = Math.hypot(bp.x - pos.x, bp.z - pos.z);
    const reach = this.controlling ? P.controlKeepRadius : P.controlRadius;
    // isToucher выставляет Match: из 22 игроков мячом владеет ближайший.
    // В одиночных тестах поля нет — undefined !== false, всё работает как раньше.
    const wasControlling=this.controlling;
    this.hasBall = this.isToucher !== false &&
      this.kickCooldown <= 0 &&
      dist < reach &&
      bp.y < CONFIG.ball.radius * 2.2;
    this.controlling = this.hasBall;
    // «Эпизод владения»: держим окно живым, пока мяч у ног; после толчка на
    // спринте (hasBall на миг false) окно тает — контактный ассист замаха
    // навеса/удара опирается на него, а не на строгое владение этим кадром
    if (this.hasBall) this.ownEpisodeT = P.approach.episodeGrace;
    else if (this.ownEpisodeT > 0) this.ownEpisodeT = Math.max(0, this.ownEpisodeT - dt);

    // Эпизод жив, а мяч не у ноги (разворот сорвал липучку, толчок прокатился
    // мимо, мяч на миг «ничей») — ноги ОБЯЗАНЫ сначала вернуться к мячу,
    // стик хранится как будущий поворот (правило контактного ассиста;
    // фидбек Олега 22.07: «при смене направления убегает от мяча»).
    // После паса/удара не включается: kickCooldown и обнулённый эпизод
    // То же на рывке, если мяч выкатился за бутсу раньше, чем нога вернулась.
    const loose = this.hasBall && this.touchPeriod === P.sprintTouchInterval && this.keptTouch &&
      dist > P.stickyRadius && sprintTouchIn(this, true) <= 0;
    if (this.ownEpisodeT > 0 && (!this.hasBall || loose) && !this.ballApproach &&
        !this.pendingStrike && this.kickCooldown <= 0 && this.downT <= 0 &&
        this.diveT <= 0 && !brake && bp.y <= APP.maxBallY &&
        dist < P.dribbleReclaim) {
      const ownerNow = this.team && this.team.match ? this.team.match.toucher : null;
      if (!ownerNow || ownerNow === this) this.beginBallApproach('dribble', ball);
    }
    const canKick = this.kickCooldown <= 0 && (!owner || owner===this) &&
      dist < P.kickRadius &&
      bp.y < P.kickMaxBallY;

    const turning = pivot && (gx*Math.sin(this.rot)-bp.z*Math.cos(this.rot)) <
      range*Math.cos(CONFIG.shot.readyAngle);
    if (canKick && this.hasBall && speed<CONFIG.shot.runKeepSpeed && pivot) {
      if (turning) setForTurn(this,ball,gx/range,-bp.z/range);
      else if (speed<.5 && this.touchCd<=0 && this.keptTouch) ball.vel.x=ball.vel.z=0;
    }
    if (this.dribbleTouchCd > 0) this.dribbleTouchCd -= dt;
    if (!this.hasBall) this.dribbleDir = null; // мяч потерян — курс ведения сброшен
    // Пока добегаем до мяча или готовим удар, не тратим касание на ведение.
    if (this.hasBall && !this.feint && !feintMove && !this.ballApproach && !strikeRunLock &&
        !this.pendingStrike && input.pass.consumePeek()===null && input.through.consumePeek()===null && input.shot.consumePeek()===null) {
      // У бокового отскока сначала подставляем стопу. Длинный толчок
      // на рывке доступен со следующего шага.
      // Отпущенный в повороте РЫВОК не меняет саму подрезку.
      const cut = sprintCut(this, input.move);
      // После подрезки мяч катится вбок. Подбираем его, как только вернулась
      // стопа: пока копится полный толчок, он уходит дальше ноги.
      const loose = this.cutT > 0 && !cut && wideOf(this, ball);
      if ((dash || (cut && this.touchPeriod === P.sprintTouchInterval)) && !loose &&
          !receivingLob && speed > P.sprintTouchMinSpeed && !input.feintHeld && !atBoot(this,ball,dist) &&
          (this.keptTouch || Math.hypot(ball.vel.x-this.vel.x,ball.vel.z-this.vel.z)<P.ground.fast)) {
        // Дриблинг на спринте — ТОЛЧКАМИ (фидбек Олега, 17.07.2026):
        // игрок пинает мяч вперёд, тот катится и тормозит (трение в ball.update),
        // игрок догоняет и пинает снова — мяч ритмично то у ног, то на отдалении.
        // Курс ведения (dribbleDir) обновляется В МОМЕНТ КАСАНИЯ — смена
        // направления применяется «через касание», как в PES.
        const dd = this.dribbleDir || { x: this.facing.x, z: this.facing.z };
        const relX = bp.x - pos.x, relZ = bp.z - pos.z;
        const ahead = relX * dd.x + relZ * dd.z; // проекция на курс ведения
        // Боковую поправку даём только при встрече бутсы с мячом.
        const latX = relX - ahead * dd.x;
        const latZ = relZ - ahead * dd.z;
        // Мяч подкатился к ноге и пауза выдержана — новый толчок
        // Длинный проброс возможен только в свободную полосу и на свежих ногах.
        const long = input.knock && !cut && stick > APP.intentDeadZone && this.fitness.reserve > P.knock.reserve &&
          room(this, input.move.x / stick, input.move.z / stick, P.knock.room) >= P.knock.room;
        const near = cut || long ? dist <= P.stickyRadius : ahead < P.sprintTouchTrigger && dist <= APP.contactRadius;
        // Стрелки часто меняют через центр. В эти такты мяч катится сам,
        // толкать его по старому курсу уже нельзя.
        if (near && (stick > APP.intentDeadZone || approachIntentAtContact) && sprintTouchIn(this, cut || long) <= 0) {
          if (long) input.consumeKnock();
          // Толчок — в сторону ввода (руль применяется у мяча), без ввода — по корпусу
          let pdx = this.facing.x;
          let pdz = this.facing.z;
          const rl = Math.hypot(input.move.x, input.move.z);
          if (rl > APP.intentDeadZone) {
            pdx = input.move.x / rl;
            pdz = input.move.z / rl;
          } else if (approachIntentAtContact) {
            pdx = approachIntentAtContact.x;
            pdz = approachIntentAtContact.z;
          }
          // Резкий разворот ГАСИТ толчок: мяч «притормаживается под
          // разворот», а не улетает вбок на полной скорости — иначе новый
          // курс 90°+ на спринте отправлял мяч на 13 м/с в сторону и игрок
          // физически не успевал (фидбек Олега 22.07)
          const runL = Math.hypot(this.vel.x, this.vel.z);
          let turnDot = 1;
          if (runL > 0.5) turnDot = (this.vel.x / runL) * pdx + (this.vel.z / runL) * pdz;
          const pushK = P.sprintTurnPushMin +
            (1 - P.sprintTurnPushMin) * Math.max(0, turnDot);
          // На первых метрах игрок ещё набирает скорость. К следующему
          // шагу он должен догнать мяч, не успев забежать за него.
          const R = P.ground.carry;
          const gain = Math.min(R.catchUp, Math.max(0, maxSpeed - speed));
          const aheadSpeed = speed + gain + Math.max(0, R.near - ahead) / P.sprintTouchInterval;
          const push = Math.max(rollPush(speed, long ? P.knock.time : P.sprintTouchTime), aheadSpeed) * pushK;
          if (this.team?.match.contact(this)===false) return;
          const oldX = ball.vel.x, oldZ = ball.vel.z;
          ball.vel.x = pdx * push - latX * P.sprintTouchLateral;
          ball.vel.z = pdz * push - latZ * P.sprintTouchLateral;
          if (turnDot < .76) cutAround(this, ball.vel, relX, relZ, pdx, pdz);
          ball.onTouch?.(Math.hypot(ball.vel.x - oldX, ball.vel.z - oldZ), false);
          this.steps?.touch(this, ball, this.touchFoot || 1, false);
          this.touchSpeed = speed;
          this.keptTouch=true;
          this.dribbleDir = { x: pdx, z: pdz };
          this.touchCd = this.touchPeriod = this.dribbleTouchCd = P.sprintTouchInterval;
          // После резкой подрезки мяч катится вбок или навстречу. Ноги сразу
          // уходят на новый курс, добегать до него по старому незачем.
          if (Math.min(turnDot, dd.x * pdx + dd.z * pdz) > P.sprintCutCos) this.beginBallApproach('dribble', ball);
          else this.cutT = P.sprintCutTime;
        }
      } else if (!brake) {
        // Ближние касания при замедлении и манёврах.
        // Обычный шаг и короткие касания при зажатом финте.
        const dir = Math.hypot(input.move.x,input.move.z)>.25 ? input.move : this.facing;
        playTouch(this,ball,dir.x,dir.z,input.feintHeld,sprinting);
      }
    }

    // --- Замахи: событие этого кадра или недавнее из буфера «удара с хода».
    // Нажал чуть раньше, чем добежал до мяча — удар исполнится в момент,
    // когда мяч войдёт в зону ноги (kickRadius). Так бьют с хода и с паса на ход.
    let pass = input.pass.consume();
    const passMod = input.pass.modWas;
    let through = input.through.consume();
    const throughMod = input.through.modWas;
    let cross = input.consumeCross();
    let shot = input.shot.consume();
    // Второе нажатие УДАРА сразу за первым прижимает мяч, а не копит новый замах.
    if (input.shot.again) {
      input.shot.again = false;
      if (this.pressLow(ball)) input.shot.drop();
    }
    // Замыкание волея стартовало ещё на удержании D — гасим событие отпускания,
    // чтобы после волея не вылетел лишний удар (фидбек Олега 24.07)
    if (this._eatEdge.shot && shot !== null) { shot = null; this._eatEdge.shot = false; }
    if (this._eatEdge.pass && pass !== null) { pass = null; this._eatEdge.pass = false; }
    if (this._eatEdge.through && through !== null) { through = null; this._eatEdge.through = false; }
    const swipe = input.consumeSwipe();

    // Подкат (○ из PES, ресёрч 13): фронт нажатия НАВЕСА, когда мяч не у
    // нашей команды. Полоска навеса гасится — лёжа не навешивают
    if (input.consumeCrossPress() && !downed && this.diveT <= 0 && !m?.ballOurs) {
      const al = Math.hypot(input.move.x, input.move.z);
      const aim = al > 0.3 ? { x: input.move.x / al, z: input.move.z / al } : null;
      if (this.tryTackle(ball, aim)) {
        input.cancelCross();
        cross = null;
      }
    }

    // Борьба корпусом (ресёрч 12): кнопка ПАСА, когда мяч не у нас, —
    // навал плечом на владельца / оттеснение соперника под верховым мячом
    // Правый палец не взводит игровые удары в обороне. ПРЕСС предлагает
    // тот же выпад, что и ОТБОР, только когда до мяча уже достать ногой.
    const duel = touch?.duel;
    if (duel) touch.duel = null;
    if (defending && !downed && owner && !owner.isKeeper && !this.tackleT) {
      if (duel === 'shoulder') this.tryChallenge(ball);
      else if (duel === 'poke' || (pressing && dist <= CONFIG.touch.press.toe))
        this.poke(ball, owner);
    }
    // Смысл кнопки задан при нажатии: выигранный отбор не отправит мяч
    // в трибуны, а начатый пас не станет толчком.
    if (pass!==null && !downed) {
      const role=input.pass.roleWas;
      if (role==='defend') {
        if (owner && owner.team!==this.team && !owner.isKeeper) this.tryChallenge(ball);
        pass=null;
      } else if (role!=='attack' && this.tryChallenge(ball)) pass=null;
    }
    if (shot!==null && input.shot.roleWas==='defend') {
      if (defending && !downed && owner && !owner.isKeeper) this.poke(ball,owner);
      shot=null;
    }

    let strike = null;
    if (pass !== null) strike = { type: 'pass', v: pass, mod: passMod };
    else if (through !== null) strike = { type: 'through', v: through, mod: throughMod };
    else if (cross !== null) strike = { type: 'cross', v: cross };
    else if (shot !== null) strike = { type: 'shot', v: shot, mod:input.shot.modWas, bend:input.shot.bendWas };
    else if (swipe !== null) strike = { type: 'swipe', v: swipe };

    if (downed || this.tackleT > 0) strike = null; // лежим/в подкате — замахи не копим

    if (strike) {
      // Удар по летящему мячу живёт в буфере дольше обычного: жми D,
      // пока навес в воздухе — замыкание исполнится в момент прилёта
      const airborne = bp.y > P.kickMaxBallY &&
        (strike.type === 'shot' ||
          (strike.type === 'swipe' && strike.v && strike.v.kind === 'shot'));
      // ЗАКАЗ ПАСА В КАСАНИЕ ЖИВЁТ ВСЁ ВРЕМЯ ПОЛЁТА МЯЧА. Раньше продление в
      // воздухе было выдано ТОЛЬКО удару, и заявка на пас сгорала за 0.45 с —
      // то есть отдать в касание было физически нечем. Окно щедрое сознательно:
      // EA переписала конвейер ввода ради ОДНОГО кадра, потому что игроки
      // замечают именно его. Дешевле быть слишком отзывчивым, чем формально
      // правым — «игра меня не послушала» читается поломкой
      const airPass = bp.y > P.kickMaxBallY &&
        (strike.type === 'pass' || strike.type === 'through');
      // Мяч задел соперник. Вернётся под ногу — сыграем, нет — команда сгорит.
      const away = !!owner && owner.team !== this.team;
      this.pendingStrike = {
        ...strike, away,
        ttl: away ? P.button.back : airborne ? P.aerial.buffer
          : (airPass ? P.firstTime.buffer : P.strikeBufferTime),
        aim: input.releasedAim(pass, through, shot),
        // Модификатор берётся из ЗАЩЁЛКИ КНОПКИ (состояние Q/LB в момент
        // НАЖАТИЯ), а не спрашивается заново: к кадру отпускания Q успевает
        // подняться, и заброс молча превращался в обычный пас на ход
        combo: strike.mod || input.comboHeld,
      };
    } else if (this.pendingStrike) {
      const ps = this.pendingStrike;
      const psAirShot = bp.y > P.kickMaxBallY &&
        (ps.type === 'shot' || (ps.type === 'swipe' && ps.v && ps.v.kind === 'shot'));
      const psAirPass = bp.y > P.kickMaxBallY &&
        (ps.type === 'pass' || ps.type === 'through');
      if (psAirShot) {
        // Подача ещё в полёте — заказ замыкания НЕ сгорает: жми D в любой
        // момент полёта, удар исполнится на прилёте (фидбек Олега 22.07:
        // завершение после навеса должно ощущаться ударом, а не отскоком)
        ps.ttl = Math.max(ps.ttl, P.aerial.buffer);
      } else if (psAirPass) {
        ps.ttl = Math.max(ps.ttl, P.firstTime.grace); // прощаем и опоздавший ввод
      } else {
        // ЗАВЕРШЕНИЕ В ПАДЕНИИ. Удар заказан, мяч низко и уже за пределами
        // зоны ноги — вместо того чтобы дать заказу сгореть, пробуем достать
        // вытянутой ногой в слайде. Достанет или нет — решит проверка ноги,
        // ровно как в обычном подкате: гарантий нет, и в этом весь смысл.
        if ((ps.type === 'shot' || (ps.type === 'swipe' && ps.v && ps.v.kind === 'shot')) &&
            this.trySlideFinish(ball)) {
          this.pendingStrike = null;
        } else {
          ps.ttl -= dt;
          if (ps.ttl <= 0) this.pendingStrike = null; // не добежал — сгорело
        }
      }
    }

    // ОТКРЫВАНИЕ ПОД ПАС ВО ВРЕМЯ ЗАМАХА. Держишь W дольше тапа — тренер уже
    // отправляет партнёра в сектор прицела, и к отпусканию кнопки тот разогнан.
    // Если партнёра уже вызвали отдельно, сохраняем его задание
    // до самой передачи. В остальных случаях замах тоже служит сигналом.
    if (input.through.held && this.team && this.team.armSpaceRun &&
        (this.isToucher || this.hasBall)) {
      this.team.armSpaceRun(this, input.through.aim, input.through.charge01);
    }

    // Пока пас ждёт мяча, стик пишет НАПРАВЛЕНИЕ будущей передачи:
    // игрок добегает сам (см. выше), а намерение живёт до исполнения
    if (this.pendingStrike &&
        (this.pendingStrike.type === 'pass' || this.pendingStrike.type === 'through')) {
      const ail = Math.hypot(input.move.x, input.move.z);
      if (ail > 0.3) {
        this.pendingStrike.aim = { x: input.move.x / ail, z: input.move.z / ail };
      }
    }

    const diving = this.diveT > 0;
    // Быстрый мяч навстречу стопа встречает там, куда достаёт: такт-другой
    // ожидания вместо удара на вытянутой ноге, где бутсу дёргало на полметра.
    const soon = Math.hypot(bp.x+(ball.vel.x-this.vel.x)*dt-this.group.position.x,
      bp.z+(ball.vel.z-this.vel.z)*dt-this.group.position.z);
    const early = !wasControlling && soon < dist && soon >= reachFor(this, ball);
    // У самой стопы даём завершить скидку. Иначе за такт до контакта
    // низовой пас назад подменяет её случайным ударом пяткой.
    if (canKick && !early && !(redirect && air) && !diving && !downed && this.pendingStrike &&
        !(this.pendingStrike.away && owner!==this) &&
        !(turning && this.pendingStrike.type==='shot')) {
      const s = this.pendingStrike;
      this.pendingStrike = null;
      this.strikeContactLock = false;
      this.cancelBallApproach(); // после паса/удара не гонимся за собственным мячом
      this.ownEpisodeT = 0;      // передача закрывает эпизод владения
      const lerp = (a, b, t) => a + (b - a) * t;
      if (s.type === 'pass' || s.type === 'through') {
        // S — пас В НОГИ; W — пас В ЗОНУ (на ход); Q/LB + W — ЗАБРОС в зону.
        // Раскладка заброса взята у FIFA один в один (L1+△ = lobbed through
        // pass). Модификатор Q/LB один, а смысл у него разный на разных
        // кнопках: с пасом это по-прежнему СТЕНОЧКА, с пасом на ход — заброс.
        const lob = s.type === 'through' && (s.combo || input.comboHeld);
        const kind = lob ? 'lob' : s.type;
        const cfg = s.type === 'pass' ? P.pass : P.through;
        const power = lerp(cfg.powerMin, cfg.powerMax, s.v);
        let aimDir = null;
        if (s.aim) {
          aimDir = new THREE.Vector3(s.aim.x, 0, s.aim.z);
          this.faceStrike(Math.atan2(s.aim.x, s.aim.z)); // корпус ДОЕЗЖАЕТ по пасу
        }
        const assist = this.passAssist
          ? this.passAssist(this, kind, power, aimDir, { charge: s.v })
          : null;
        let pdir = assist ? assist.dir : (aimDir || this.facing);
        let ppow = assist ? assist.power : power;
        let plift = assist && assist.lift != null ? assist.lift : cfg.lift;
        // ПАС В КАСАНИЕ ПО КАТЯЩЕМУСЯ МЯЧУ. Мяч ещё не был под контролем и
        // подкатился на скорости — значит игрок бьёт по нему сходу, и цена та
        // же, что у паса с лёта: помощь урезана, разброс добавлен, сила цела
        const ftGround = !wasControlling &&
          Math.hypot(ball.vel.x - this.vel.x, ball.vel.z - this.vel.z) >= P.firstTime.groundRel;
        if (ftGround) {
          const raw = aimDir || new THREE.Vector3(this.facing.x, 0, this.facing.z);
          const cost = this.firstTimeCost(ball, raw.x, raw.z);
          if (assist) {
            pdir = raw.clone().lerp(assist.dir, cost.assistK).normalize();
            ppow = power + (assist.power - power) * cost.assistK;
            if (assist.lift != null) plift = cfg.lift + (assist.lift - cfg.lift) * cost.assistK;
          }
          pdir = this._scatter(pdir, cost.noise);
        }
        if (!assist && lob) {
          // Под стик никого — ручной заброс по нарисованному направлению.
          // Свобода дороже помощи: мяч летит туда, куда показали
          const th = (P.lob.angleNear * Math.PI) / 180;
          ppow = Math.max(P.lob.powerFloor, Math.min(P.lob.powerMax, power * 0.75));
          plift = ppow * Math.tan(th);
        }
        // ПЕРЕДЕРЖКА ЖИВА И ПРИ ПОМОЩИ. Баллистика решателя кладёт мяч ровно в
        // точку, и без этой добавки шкала выше единицы перестала бы что-либо
        // значить — а наказание за плохой тайминг в PES обязательно
        if (s.v > 1) {
          const over = 1 + (s.v - 1) * CONFIG.cross.overPower;
          ppow *= over;
          if (plift > 1) plift *= over;
        }
        // Пас себе за спину человек отдаёт ПЯТКОЙ — на тех же условиях, что AI
        const ptrick = this.trickTouch(pdir.x, pdir.z, ball);
        if (ptrick) {
          if (!this.playTrick(ptrick, ball, pdir, ppow, plift)) return;
        } else {
          if (!this.sendBall(ball, pdir, ppow, plift,0,'pass')) return;
          this.lastKick = {foot:this.kickFoot(ball),contact:'inside'};
          this.kickCooldown = P.kickCooldown;
          // СЕМЕЙСТВО КЛИПОВ ПО ВИДУ ПАСА. Раньше человек на любой передаче
          // играл `toe` — короткий тычок, — и пас на ход визуально ничем не
          // отличался от паса в ноги, хотя семейство `through` с настоящей
          // проводкой лежит в таблице ударов с 26.07 и не использовалось
          // человеком НИ РАЗУ
          this.playStrike(lob ? 'cross' : (s.type === 'through' ? 'through' : 'pass'));
          this.setStrikeLean({
            clip: this.currentName,
            lift: plift,
            power: Math.min(1, s.v),
            foot: (this.lastKick && this.lastKick.foot) || this.dominantFoot,
          });
        }
        // СТЕНОЧКА (Q/LB + пас, 22.07.2026): пас ушёл партнёру — пасующий сам
        // рвёт вперёд за спину опекуну, курсор переходит на адресата (как
        // L1+пас в PES 5/6). Возврат мяча на ход — W
        if (assist?.pass) this.team.commitPass(assist.pass,this,ftGround);
        if (!lob && assist && (s.combo || input.comboHeld) &&
            this.team && this.team.startManualOneTwo) {
          this.team.startManualOneTwo(this);
        }
      } else if (s.type === 'cross') {
        this.doCross(s.v, input, ball);
      } else if (s.type === 'shot') {
        // ЛОЖНЫЙ УДАР: Shift удерживается в момент удара — полный замах,
        // мяча нога не касается, защитники бросаются в блок. Модификатор
        // спрашивается на СОБЫТИИ, а не защёлкивается при нажатии (как у Q):
        // ложный удар — это короткий тап, Shift к отпусканию ещё зажат
        const fl = Math.hypot(input.move.x, input.move.z);
        const fstick = fl > 0.01 ? { x: input.move.x / fl, z: input.move.z / fl } : null;
        if (!(input.feintHeld && this.tryFeint(ball, fstick, { fake: true }))) {
          this.shoot(s.v, input, ball, null, { aim:s.aim, pivot, chip:s.mod, bend:s.bend, low:s.low });
        }
      } else if (s.type === 'swipe') {
        this.swipeShot(s.v, input, ball);
      }
    }

    // Замыкание верхового мяча (ресёрч 11): мяч выше зоны ноги, но в
    // досягаемости — удар исполняется В ОДНО КАСАНИЕ, с лёта или головой.
    // Мощь и точность решает врывание (скорость бега), см. shoot(aerial).
    // В броске (ласточка) зона контакта другая: вытянутый корпус достаёт
    // дальше и ниже, но выше dive.maxY в падении не дотянуться
    const A = P.aerial;
    const DV = A.dive;
    // Замыкание с лёта/головой — В ОДНО КАСАНИЕ (PES 6): замах стартует, пока
    // мяч ещё подлетает (prepareRadius), мяч НЕ замирает, а перенаправляется
    // в момент контакта. В броске (ласточка) — мгновенный удар, замаха нет.
    const canAerialDive = this.kickCooldown <= 0 && !downed && diving &&
      dist < A.reach + DV.stretch && bp.y >= DV.minY && bp.y <= DV.maxY;
    // Мяч подлетает (снижается и не улетает от игрока) — тогда замах оправдан
    const closingAerial = ball.vel.y < 2 &&
      (bp.x - pos.x) * ball.vel.x + (bp.z - pos.z) * ball.vel.z < 2;
    // Зона замаха шире зоны удара (3 м): чтобы замах успел прочитаться, решение
    // принимается заранее — а раз заранее, то и проверять надо ПРОГНОЗНУЮ высоту
    // контакта, а не сегодняшнюю высоту мяча. Иначе игрок затевал бы кивок под
    // мяч, который к нему прикатится по газону.
    // ЗАЯВКА СТАРТУЕТ ЗАМАХ ПО ВРЕМЕНИ, А НЕ ПО ДИСТАНЦИИ (правило с
    // 29.07.2026). Прежний триггер `dist < prepareRadius` (3 м) для подачи
    // сверху срабатывал за 0.24 с до мяча: игрок физически не успевал ни
    // добежать, ни толком замахнуться, а держать кнопку заранее было
    // бессмысленно. Замер до правки (volley-rig → pressGrid): удар выходил
    // только при нажатии за 0.15 с, 3 попытки из 18.
    // Заявке НЕ требуется, чтобы мяч уже снижался: подачу надо заказывать,
    // пока она ещё набирает высоту. Условие `ball.vel.y < 2` внутри
    // closingAerial держало заявку мёртвой всю восходящую ветку навеса —
    // замер: при нажатии за 1.6 с до мяча замах не начинался вовсе.
    // Горизонтальное сближение (closingClaim) при этом обязательно: за
    // улетающим прочь мячом зажатая кнопка тянуть не должна.
    const claimPrep = claiming && bp.y > P.kickMaxBallY && closingClaim;
    const wantPass = this.pendingStrike &&
      (this.pendingStrike.type === 'pass' || this.pendingStrike.type === 'through');
    const layoff=!input.shot.held && (wantPass || (!this.pendingStrike && (input.pass.held || input.through.held)));
    let passPoint=null,direct=null;
    let canAerialPrep = this.kickCooldown <= 0 && !downed && !diving && this.tackleT<=0 &&
      !this.aerialStrike && ((dist < A.prepareRadius && closingAerial) || claimPrep || (redirect && air));
    if (canAerialPrep) {
      // Решает ПРОГНОЗНАЯ высота контакта, а не сегодняшняя высота мяча.
      // Проверка «мяч уже ниже maxY» откладывала замах до последнего мига:
      // навес падает почти отвесно, и к моменту, когда он опускался в зону,
      // бить было уже нечем — замах не успевал (замер в игре 24.07)
      // …и замах начинается ТОЛЬКО если прогноз нашёл настоящий контакт: мяч
      // реально придёт на бутсу/лоб. Иначе игрок молотит воздух и теряет темп.
      // Это же условие и отвечает за «не 100 % мячей замыкаются»: заявка не
      // принимается, если игрок к точке встречи физически не поспевает —
      // прогноз симулирует его бег и честно возвращает промах.
      const horizon=claimPrep ? A.claim.lead : A.readHorizon;
      if(layoff && redirect && air) {
        const c=this.bodyContactPoint(bp);
        if(approaching(this,ball,c)) {
          const s=this.steps;
          const parts=c.part==='head'?[s.head]:c.part==='chest'?[s.chest,s.mid]:
            s.limbs.map(l=>c.part==='thigh'?l.lower:l.toe);
          for(const bone of parts) {
            const sp=bone.getWorldPosition(_handA);
            if(this._strikeGap(sp,ball,dt)<=A.sync.contactRadius && !this._aerialContestLost(ball,dt,sp)) {
              direct=c;
              break;
            }
          }
        }
        canAerialPrep=!!direct;
      } else if(layoff && (bp.y>=A.sync.kneeFrom || ball.vel.y>0)) {
        passPoint=firstTimePoint(this,ball,horizon);
        canAerialPrep=!!passPoint;
      } else {
        const pre = this.predictAerialContact(ball,horizon);
        canAerialPrep = pre.y >= P.kickMaxBallY && pre.y <= A.maxY &&
          pre.dist <= A.sync.hitRadius * 1.5;
      }
    }
    const wantShot = this.pendingStrike &&
      (this.pendingStrike.type === 'shot' ||
        (this.pendingStrike.type === 'swipe' && this.pendingStrike.v.kind === 'shot'));
    if (canAerialDive && wantShot) {
      const s = this.pendingStrike;
      this.pendingStrike = null;
      if (s.type === 'shot') {
        this.shoot(s.v, input, ball, null, { aerial: true, dive: true });
      } else {
        const gdir = new THREE.Vector3(s.v.dir.x, 0, s.v.dir.z).normalize();
        this.shoot(Math.min(s.v.power, 1.3), input, ball,
          { dir: gdir, curl: s.v.curl * CONFIG.shot.swipeCurl },
          { aerial: true, dive: true });
      }
    } else if (canAerialPrep && (wantShot || (input.shot.held && !this.shotSpent))) {
      // Начинаем замах в одно касание: мяч подлетает, перенаправление в контакте.
      // Триггер и по УДЕРЖАНИЮ D (замах волея копится, пока мяч летит) — иначе
      // держащий D для мощного волея не бил вовсе (фидбек Олега 24.07).
      if (wantShot) {
        this.beginAerialStrike(this.pendingStrike, input, ball, { claim: claimPrep });
        this.pendingStrike = null;
      } else {
        this.beginAerialStrike({ type: 'shot', v: Math.max(0.15, input.shot.charge01) },
          input, ball, { claim: true });
        this._eatEdge.shot = true; // событие отпускания D не должно дать второй удар
      }
    } else if (canAerialPrep && layoff) {
      // ПАС С ЛЁТА. Тот же замах в одно касание, только в кадре контакта мяч
      // уходит не в ворота, а партнёру. Ветка одного касания раньше принимала
      // ТОЛЬКО удар — заявка на пас по мячу в воздухе не исполнялась в принципе.
      // Триггер и по УДЕРЖАНИЮ (правило с 29.07.2026): «пока зажата кнопка
      // удара ИЛИ ПАСА, пока мяч летит к игроку, это считается заявкой».
      // Раньше пас с лёта заказывался только отпусканием, то есть держать
      // кнопку под навес было бессмысленно — заявка не подавалась вовсе.
      const kind = wantPass ? this.pendingStrike.type : input.pass.held ? 'pass' : 'through';
      const act = input[kind];
      const order=wantPass ? this.pendingStrike :
        {type:kind,v:Math.max(.15,act.charge01),aim:act.aim,combo:act.mod};
      if (!wantPass) this._eatEdge[kind] = true;
      if(direct) {
        this.pendingStrike=null;
        this.finishAerial({styleName:direct.part==='head'?'header':'volley',redirect:true,
          passKind:kind,passAim:order.aim,passCombo:order.combo,charge:order.v,input},ball);
      } else {
        this.beginAerialStrike(order,input,ball,{claim:claimPrep || !wantPass,passPoint});
      }
    } else if (wantShot && !diving && !downed && this.kickCooldown <= 0 &&
        dist >= A.reach && dist < DV.reach &&
        bp.y >= DV.minY && bp.y <= DV.maxY) {
      // Удар в падении (просьба Олега): на ноги не успеваю, а мяч ПРОЛЕТАЕТ
      // МИМО — бросок корпусом. Если мяч и так летит в игрока, броска нет:
      // дождёмся обычного замыкания (проверка ближайшей точки траектории)
      const sp2 = ball.vel.x * ball.vel.x + ball.vel.z * ball.vel.z;
      if (sp2 > 9) {
        const relX = bp.x - pos.x;
        const relZ = bp.z - pos.z;
        const tCa = Math.max(0, -(relX * ball.vel.x + relZ * ball.vel.z) / sp2);
        const closest = Math.hypot(relX + ball.vel.x * tCa, relZ + ball.vel.z * tCa);
        if (closest > A.reach * 0.75) {
          this.startDive(relX / dist, relZ / dist, bp.y);
        }
      }
    }

    // --- Aftertouch: пока свежеотбитый мяч летит, направление докручивает его ---
    // (на iPad это тот же виртуальный стик — жест одинаковый на всех платформах)
    // Помощь в ударах усиливает докрутку: легче дотянуть мяч в угол
    const B = CONFIG.ball;
    if (ball.afterTouch > 0 && ball.guided && bp.y > B.radius * 1.5) {
      const vx = ball.vel.x;
      const vz = ball.vel.z;
      const sp = Math.hypot(vx, vz);
      if (sp > 1) {
        const AS = CONFIG.shot.assist;
        const rate = B.afterTouchRate * (1 + AS.level * AS.touchRate);
        // Докрутка только добавляет: закрученный щёчкой она не распрямляет.
        const cap = Math.max(B.afterTouchMax * (1 + AS.level * AS.touchMax), Math.abs(ball.spin));
        // Стрелка, которой целились, уже вошла в прицел. Докручивает только
        // новое движение, иначе удержанная клавиша уводит мяч за штангу.
        const h = ball.aimHeld, mv = input.move;
        if (h && mv.x*h.x+mv.z*h.z < B.afterTouchHold*(h.x*h.x+h.z*h.z)) ball.aimHeld = null;
        // Боковая составляющая ввода относительно направления полёта → закрутка
        const lat = ball.aimHeld ? 0 : (mv.x * -vz + mv.z * vx) / sp;
        ball.air.spin = Math.max(-cap, Math.min(cap, ball.spin + lat * rate * dt));
      }
    }
  }

  // Один расчёт для маркера на поле, радара и самого удара.
  crossPlan(type,charge,aim,ball,order=null) {
    const preferred=order?.from===this ? order.mate : null;
    const pass=highPass(this,ball.mesh.position,type,charge,aim,this.kickFoot(ball),preferred,order?.directional);
    if(pass && pass.mate===preferred)return {box:false,pass};
    if(!boxCross(this,aim,pass))return {box:false,pass};
    // Вблизи вместо сильной подачи через партнёра нужна короткая дуга.
    if(order?.directional && pass && Math.hypot(pass.target.x-ball.mesh.position.x,
      pass.target.z-ball.mesh.position.z)<CONFIG.cross.aim.minDist)return {box:false,pass};
    return {box:true,pass:null,target:order?.directional ? pass?.target : null};
  }

  // Адрес внутри штрафной по полоске силы и направлению подачи.
  crossSolution(type, charge, input, ball, extraSpin = 0) {
    const C=CONFIG.cross, F=CONFIG.field, B=CONFIG.ball;
    const pos=this.group.position, bp=ball.mesh.position;
    const atk=this.team?.side ?? Math.sign(pos.x||1);
    const goalX=atk*F.length/2;

    // Адрес по полоске: 0.15 — ближняя штанга, ~0.6 — центр, 1.0 — дальняя.
    // Передержка (>1) продолжает тащить точку за дальнюю — мяч уйдёт от всех.
    const A = C.aim;
    const side = Math.sign(pos.z || 1); // с какого фланга подаём
    const zoneT = (Math.min(charge, 1) - 0.15) / 0.85;
    let targetZ = side * A.nearZ - side * (A.nearZ + A.farZ) * Math.max(0, zoneT);
    if (charge > 1) targetZ -= side * A.overZ * (charge - 1) / 0.3;

    // Стрелки уточняют адрес прямо в мировых осях («куда тяну — туда сдвиг»):
    // вдоль поля — глубина (к вратарской / оттянуть на 11 м), поперёк — штанги
    let depth = A.depth - atk * input.move.x * A.aimDepth;
    depth = Math.max(A.depthMin, Math.min(A.depthMax, depth));
    targetZ += input.move.z * A.aimSide;
    const targetX = goalX - atk * depth;

    // При подаче пальцем ищем партнёра в секторе свайпа. Зона навеса
    // может помочь при пустом секторе, только если она на том же курсе.
    const dx = (input.target?.x ?? targetX) - bp.x;
    const dz = (input.target?.z ?? targetZ) - bp.z;
    const dist = Math.hypot(dx, dz);
    if(input.directional && dx*input.move.x+dz*input.move.z<dist*swipeCone())return null;
    if (dist < A.minDist) return null; // сам уже в точке адреса — навод не нужен

    // Баллистика под адрес: угол дуги задан типом, скорость — чтобы долететь.
    // powerMin/powerMax держат характер типа (прострел не станет свечой);
    // недолёт низового прострела честен — он доскачет отскоками.
    const theta = (type.angle * Math.PI) / 180;
    const g = -B.gravity;
    let power = Math.sqrt((g * dist) / (2 * Math.tan(theta))) * C.dragFudge;
    power = Math.max(type.powerMin, Math.min(type.powerMax, power));
    // Передержка бьёт СИЛЬНЕЕ баллистики — мяч перелетает всех и уходит
    // за дальнюю бровку, как в PES (кламп выше не даст честного перелёта)
    if (charge > 1) power *= 1 + (charge - 1) * C.overPower;
    const lift = power * Math.tan(theta);
    const flight = (2 * lift) / g; // время до приземления

    // Дуга от ноги: внутренняя сторона правой режет влево (spin < 0), левой —
    // вправо. С правого фланга правая нога даёт аутсвингер, с левого — инсвингер.
    const foot = this.kickFoot(ball);
    let spin = (foot === 'R' ? -1 : 1) * type.curl + extraSpin;

    // Компенсация прицела: Магнус вертит вектор скорости со скоростью
    // spin·magnus рад/с — целимся против сноса (curlComp > 0.5, потому что
    // на излёте скорость падает, а крутка жива — дуга доворачивает сильнее)
    const comp = -C.curlComp * spin * B.magnus * flight;
    const ca = Math.cos(comp);
    const sa = Math.sin(comp);
    const nx = dx / dist;
    const nz = dz / dist;
    const dir = new THREE.Vector3(nx * ca - nz * sa, 0, nx * sa + nz * ca);

    return { dir, power, lift, spin, foot };
  }

  // Число нажатий выбирает дугу, полоска — адрес.
  doCross(ev, input, ball) {
    const C=CONFIG.cross;
    const type=ev.taps===1 ? C.high : ev.taps===2 ? C.mid : C.low;
    const aim=ev.aim || input.move;
    const {box,pass,target}=this.crossPlan(type,ev.charge,aim,ball,ev);
    if(pass)return this.loftedPass(pass,ball);
    const sol=box && this.crossSolution(type,ev.charge,{move:aim,directional:ev.directional,target},ball);
    if(sol) {
      if(!this.sendBall(ball,sol.dir,sol.power,sol.lift,sol.spin,'cross'))return;
      this.lastKick={foot:sol.foot,contact:'inside'};
    } else {
      // Пустой сектор — свободный вынос в указанном направлении.
      const d=Math.hypot(aim.x,aim.z);
      const dir=d>.3 ? {x:aim.x/d,z:aim.z/d} : this.facing;
      const power=type.powerMin+(type.powerMax-type.powerMin)*ev.charge;
      const curl=(this.kickFoot(ball)==='R'?-1:1)*type.curl*C.longPass.curlK;
      if(!this.sendBall(ball,dir,power,power*Math.tan(type.angle*Math.PI/180),curl,'pass'))return;
      this.faceStrike(Math.atan2(dir.x,dir.z));
    }
    // Левый палец уже ведёт игрока и не должен докручивать подачу правого.
    if(ev.directional)ball.afterTouch=0;
    this.kickCooldown=CONFIG.player.kickCooldown;
    this.ownEpisodeT=0;
    this.playStrike('cross');
    if(box && (sol || !ev.directional))this.afterCross(ball);
    else if(ev.directional && type!==C.low) {
      const run=runOnPass(this,ball);
      if(run)this.team.commitPass(run,this);
    }
  }

  loftedPass(pass,ball) {
    const {dir,power,lift,spin,foot,mate}=pass;
    if(!this.sendBall(ball,dir,power,lift,spin,'pass'))return;
    // Курсор уже на партнёре. Стик задаёт первый шаг, без докрутки
    // предыдущего удара. Разброс от техники пасующего остаётся.
    ball.afterTouch=0;
    this.lastKick={foot,contact:'inside'};
    this.faceStrike(Math.atan2(dir.x,dir.z));
    this.kickCooldown=CONFIG.player.kickCooldown;
    this.ownEpisodeT=0;
    this.playStrike(pass.lob?'cross':'through');
    this.setStrikeLean({clip:this.currentName,lift,power:Math.min(1,power/30),foot});
    this.team.commitPass(pass,this);
    const m=this.team.match;
    if(this.team===m.humanTeam && mate!==m.controlled)m.setControlled(mate,.4);
  }

  // После подачи (ресёрч 11, принцип PES «курсор на принимающего»):
  // тренер назначает замыкающего под точку приземления — тот врывается
  // на прилёт; человеку курсор сразу передаётся на него, чтобы вести
  // врывание и жать удар в момент прилёта. В одиночных тестах team нет.
  afterCross(ball) {
    const team = this.team;
    if (!team || !team.onCrossStruck) return;
    const receiver = team.onCrossStruck(ball);
    const m = team.match;
    if (receiver && m && team === m.humanTeam && receiver !== m.controlled) {
      m.setControlled(receiver, 0.35);
    }
  }

  // Жест-свайп с тача — «как нарисовал, так и полетело»:
  // направление пальца — куда (независимо от бега), длина — сила,
  // скорость жеста — характер (медленно — свеча, резко — прострел),
  // изгиб траектории пальца — подкрутка. Короткий росчерк — пас на ход.
  // Во фланговом коридоре навес-жест НАВОДИТСЯ в штрафную (как с клавиатуры):
  // рисуешь в сторону ворот — длина выбирает адрес, изгиб докручивает дугу.
  swipeShot(sw, input, ball) {
    const S = CONFIG.shot;
    const C = CONFIG.cross;
    const P = CONFIG.player;
    const dir = new THREE.Vector3(sw.dir.x, 0, sw.dir.z).normalize();
    const charge = Math.min(sw.power, 1.3);
    const curl = sw.curl * S.swipeCurl; // палец уводит вправо — мяч уходит вправо

    // Жест, начатый на кнопке УДАР, — именно удар по нарисованному курсу.
    // Свободный жест из круга НАВЕС ниже сохраняет прежнюю логику подачи.
    if (sw.kind === 'shot') {
      this.shoot(charge, input, ball, { dir, curl });
      return;
    }

    if (charge < 0.45) {
      // Короткий росчерк — ПАС В ЗОНУ (на ход). Планшет получает ту же
      // механику, что клавиатура: длина росчерка = дальность выноса, а
      // СКОРОСТЬ жеста выбирает форму — резкий даёт настильный пас низом,
      // медленный ЗАБРОС за спину (та же грамматика, что у навеса, где
      // скорость жеста выбирает тип дуги)
      const c01 = Math.max(0.15, Math.min(1.3, charge / 0.45));
      const kind = sw.speed < CONFIG.cross.swipeLobSpeed ? 'lob' : 'through';
      const assist = this.passAssist
        ? this.passAssist(this, kind, P.through.powerMin +
          (P.through.powerMax - P.through.powerMin) * c01, dir, { charge: c01 })
        : null;
      if (assist) {
        if (!this.sendBall(ball, assist.dir, assist.power,
          assist.lift != null ? assist.lift : P.through.lift,0,'pass')) return;
        if (assist.pass) this.team.commitPass(assist.pass,this);
        this.faceStrike(Math.atan2(assist.dir.x, assist.dir.z));
        this.kickCooldown = P.kickCooldown;
        this.playStrike(kind === 'lob' ? 'cross' : 'through');
        return;
      }
      const fw = this.applyFootwork(curl, ball);
      const power = P.through.powerMin + (P.through.powerMax - P.through.powerMin) * (charge / 0.45);
      this.sendBall(ball, dir, power * fw.powerF, P.through.lift, curl * 0.5 * fw.curlF,'pass');
    } else {
      // Тип дуги по скорости жеста (экранов/сек): медленный — свеча,
      // средний — настильный, резкий — низовой прострел
      const type = sw.speed < 1.2 ? C.high : (sw.speed < 2.6 ? C.mid : C.low);
      // Самонаведение: жест нарисован в сторону штрафной — берём PES-решение,
      // изгиб пальца добавляется к природной крутке ноги
      const {box,pass}=this.crossPlan(type,charge,dir,ball);
      if(pass)return this.loftedPass(pass,ball);
      const sol = box && this.crossSolution(type, charge, input, ball, curl * 0.5);
      if (sol && sol.dir.dot(dir) > 0.25) {
        this.sendBall(ball, sol.dir, sol.power, sol.lift, sol.spin,'cross');
        this.lastKick = { foot: sol.foot, contact: 'inside' };
        this.faceStrike(Math.atan2(sol.dir.x, sol.dir.z));
        this.kickCooldown = P.kickCooldown;
        this.playStrike('through');
        this.afterCross(ball);
        return;
      }
      const fw = this.applyFootwork(curl, ball);
      const power = (type.powerMin + (type.powerMax - type.powerMin) * charge) * fw.powerF;
      const lift = power * Math.tan((type.angle * Math.PI) / 180);
      if(!this.sendBall(ball,dir,power,lift,curl*fw.curlF,box?'cross':'pass'))return;
      if(box)this.afterCross(ball);
    }
    // Развернуться в сторону мяча — читаемость
    this.faceStrike(Math.atan2(dir.x, dir.z));
    this.kickCooldown = P.kickCooldown;
    this.playStrike('through');
    // Навес всегда идёт вверх — корпус откидывается назад заметнее всего
    this.setStrikeLean({
      lift: 8,
      power: 0.9,
      foot: (this.lastKick && this.lastKick.foot) || this.dominantFoot,
    });
  }

  // Какой ногой бьём: мяч слева от корпуса — левой, справа — правой,
  // почти по центру — доминантной. Корпусом рулит игрок, ногу выбирает игра.
  // (Знаки: side > 0 — мяч справа от корпуса. Раньше тут был зеркальный баг:
  // нога и знак подкрутки были перепутаны ОБА — и компенсировали друг друга.
  // Починено 17.07.2026 ради честной дуги навеса «от ноги».)
  get dominantFoot() {
    return this.ability!==NEUTRAL && this.look?.profile?.foot==='L' ? 'L' : CONFIG.player.dominantFoot;
  }

  kickFoot(ball) {
    const P = CONFIG.player;
    const bp = ball.mesh.position;
    const pos = this.group.position;
    const side = this.facing.x * (bp.z - pos.z) - this.facing.z * (bp.x - pos.x);
    // Играющий обеими ногами не тянется через мяч даже при небольшом смещении.
    const both = this.ability!==NEUTRAL && this.look?.profile?.foot==='B';
    if (Math.abs(side) < (both ? P.footDeadZone*.12 : P.footDeadZone)) return this.dominantFoot;
    return side > 0 ? 'R' : 'L';
  }

  // Часть стопы под нужную крутку: «внутрь» бьющей ноги — щечка/внутренний
  // подъём (естественно, без штрафов); «наружу» — внешняя сторона стопы
  // («шведка», стиль Роберто Карлоса): мощнее, но крутка и точность капризнее.
  // Знаки подкрутки: curl > 0 — мяч в полёте уходит ВПРАВО от направления
  // (см. Магнус в ball.js), правая нога внутренней стороной режет ВЛЕВО.
  applyFootwork(curl, ball) {
    const P = CONFIG.player;
    const foot = this.kickFoot(ball);
    let contact = 'inside';
    let powerF = 1, curlF = 1, noiseF = 1;
    if (Math.abs(curl) > 0.15) {
      const inside = (foot === 'R') === (curl < 0);
      if (!inside) {
        contact = 'outside';
        powerF = P.trivela.power;
        curlF = P.trivela.curl;
        noiseF = P.trivela.noise;
      }
    }
    this.lastKick = { foot, contact }; // отладка/баланс; позже — левши и зеркальные анимации
    return { foot, contact, powerF, curlF, noiseF };
  }

  // Насколько соперник дышит в спину: 0 дальше space, 1 вплотную к мячу.
  pressedAt(point,space) {
    let pressure=0;
    for(const o of this.team?.opponents || []) {
      if(o.downT>0) continue;
      const q=o.group.position;
      pressure=Math.max(pressure,1-Math.hypot(q.x-point.x,q.z-point.z)/space);
    }
    return pressure;
  }

  // Выбор типа удара (сам, по контексту — решение Олега, 17.07.2026):
  // короткий тап -> НОСОК (тычок в касание); на скорости или по приходящему
  // мячу (пас на ход) -> ПОДЪЁМ (с лёта, driven); иначе -> ЩЕЧКА (плассированный)
  strikeStyle(charge, ball) {
    const ST = CONFIG.shot.styles;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const rel = Math.hypot(ball.vel.x - this.vel.x, ball.vel.z - this.vel.z);
    // Приходящий на скорости мяч бьётся с лёта ПОДЪЁМОМ (driven) — даже тапом:
    // первое касание прострела это удар ногой, а не «подставить носок». Проверка
    // до тычка (фидбек Олега 24.07: низкий прострел выходил слабым toe-тычком)
    if (rel >= ST.instep.minBallRel || speed >= ST.instep.minRunSpeed) return 'instep';
    if (charge <= ST.toe.maxCharge) return 'toe';
    return 'side';
  }

  // Низкий пушечный по второму нажатию. Отпускание не ждёт его ни такта: пока
  // мяч не дошёл до ноги, меняем заказ, а ушедшему мячу добавляем только накат.
  pressLow(ball) {
    const L=CONFIG.shot.low, s=this.pendingStrike;
    if(s?.type==='shot' && !s.mod && ball.mesh.position.y<=CONFIG.player.kickMaxBallY)
      return s.low=true;
    const k=ball.shot;
    if(!k || k.seq!==ball.seq || k.team!==this.team || ball.strikeAge>L.window+.05) return false;
    ball.shot=null;
    ball.top=dipTo(ball,k.x,L.at);
    ball.turn.launch(ball.vel,ball.spin,ball.top);
    return true;
  }

  // Удар (D). В конусе к воротам — прицельный: стрелки выбирают угол створа
  // (вверх экрана = дальняя штанга), замах — высоту; траектория решается
  // баллистикой, так что мяч реально прилетает в выбранную точку.
  // Поверх — модификаторы типа удара: подъём мощнее и настильнее,
  // носок слабее/ниже/шумнее, щечка точнее всех.
  shoot(charge, input, ball, gesture = null, opts = {}) {
    const S = CONFIG.shot;
    const F = CONFIG.field;
    const G = CONFIG.goal;
    const B = CONFIG.ball;
    const A = CONFIG.player.aerial;
    const bp = ball.mesh.position;

    // Тип удара: обычный выбирается контекстом (strikeStyle); замыкание
    // верхового мяча (opts.aerial) — головой или с лёта, по высоте мяча
    // Закрученный и низкий удары человек заказывает сам, см. CONFIG.shot.
    // Дуга, проведённая от кнопки УДАР, — тот же закрученный.
    const drawn = gesture && Math.abs(gesture.curl) >= S.swipeCurl * S.swipeArc;
    const curled = (opts.bend || drawn) && !opts.aerial && !opts.chip ? S.curled : null;
    const low = opts.low && !curled && !opts.aerial && !opts.chip ? S.low : null;
    const styleName = opts.aerial
      ? (bp.y >= A.headerY ? 'header' : 'volley')
      : opts.chip ? 'chip' : curled ? 'side' : this.strikeStyle(charge, ball);
    const chip=styleName==='chip';
    const st = chip ? S.styles.side : S.styles[styleName];
    this.lastStrikeStyle = styleName;
    // У тычка сила почти не зависит от замаха — он всегда «средний, но мгновенный»
    const effCharge = styleName === 'toe' ? st.effCharge : charge;
    let power = (S.powerMin + (S.powerMax - S.powerMin) * effCharge) * st.powerFactor *
      (styleName==='header' ? 1 : this.ability.power) * ((curled || low)?.power ?? 1);
    let top = 0;
    // Помощь в ударах глушит часть шума исполнения (слайдер в НАСТРОЙКАХ).
    // АКРОБАТИКА — исключение: «такой удар менее точен, помощь в направлении
    // слабее, чем обычная» (просьба Олега). Бьёшь через себя, в падении, не
    // видя ворот — прицел обязан быть хуже, иначе трюк становится бесплатным
    // и вытесняет нормальный удар.
    const AS = S.assist;
    const TR = opts.trick ? CONFIG.player.trick : null;
    const noiseK = Math.max(0, 1 - AS.level * AS.noiseCut);
    let nz = S.noiseZ * st.noiseFactor * noiseK * (TR ? TR.noiseK : 1);
    let ny = S.noiseY * st.noiseFactor * noiseK * (TR ? TR.noiseK : 1);
    // ЦЕНА ОТКЛОНЕНИЯ ОТ ИДЕАЛЬНОГО ТАЙМИНГА ЗАМЫКАНИЯ. Задаётся В МЕТРАХ НА
    // ЛИНИИ ВОРОТ, а не множителем к общему шуму, и это принципиально: шум
    // `noiseZ` — рычаг баланса ВСЕХ ударов игры, и раздувать его ради второго
    // этажа значит менять всё остальное заодно. Ноль = прежнее поведение
    let claimSpread = 0;   // м: добавка к разбросу по створу
    let claimRise = 0;     // м: СИММЕТРИЧНАЯ ошибка по высоте (может уйти выше)
    let claimAssistK = 1;  // во сколько раз слабее прощение промаха

    // Щечка «вырезает» мяч внутрь бьющей ноги: корпус выбирает ногу,
    // нога — сторону завитка (правая — влево, левая — вправо).
    // Подъём и носок бьют без вращения (driven/тычок).
    let curl = 0;
    if (opts.aerial) {
      // Замыкание бьётся «чисто»: кивок и удар с лёта без подкрутки
    } else if (gesture) {
      const fw = this.applyFootwork(gesture.curl, ball);
      power *= fw.powerF;
      curl = (curled ? Math.sign(gesture.curl) * curled.curl : gesture.curl) * fw.curlF;
    } else if (styleName === 'side') {
      const foot = this.kickFoot(ball);
      curl = (foot === 'R' ? -1 : 1) * (curled || st).curl; // внутренняя сторона: правая режет влево
      this.lastKick = { foot, contact: 'inside' };
    }

    const f = gesture ? gesture.dir : this.facing;
    if (gesture) this.faceStrike(Math.atan2(f.x, f.z));

    // Сердце замыкания (ресёрч 11, принцип PES): мощь даёт ВРЫВАНИЕ.
    // Скорость бега в сторону удара конвертируется в силу; на скорости
    // корпус вложен в удар — прицел точнее; статичный прыжок — шумный кивок
    if (opts.aerial) {
      const runIn = Math.max(0, this.vel.x * f.x + this.vel.z * f.z);
      power *= 1 + Math.min(A.runPowerCap, runIn * A.runPower);
      // Первое касание (PES 6): часть скорости ПРИХОДЯЩЕГО мяча идёт в силу —
      // сильный прострел замыкается мощнее (мяч не гасится, а перенаправляется)
      power += Math.hypot(ball.vel.x, ball.vel.z) * A.oneTouchMomentum;
      const spd = Math.hypot(this.vel.x, this.vel.z);
      const mul = spd < A.standSpeed ? A.standNoise : A.runNoise;
      nz *= mul;
      ny *= mul;
      // ИДЕАЛЬНЫЙ ТАЙМИНГ ЗАМЫКАНИЯ (правило с 31.07.2026, фидбек Олега:
      // «легко выигрываю второй этаж, если долго зажимаю кнопку удара; надо
      // сбалансировать — если держу слишком долго, мяч должен лететь не так
      // точно, как если идеально по таймингу»).
      //
      // ЧТО БЫЛО. Расплата точностью за передержку в коде СТОЯЛА (множитель
      // `claim.noiseK` живой, не мёртвая ветка), но она НИЧЕГО НЕ МОГЛА
      // СДЕЛАТЬ — по арифметике, а не по недосмотру. Замыкание целится в ЦЕНТР
      // ворот (`baseZ = 0` ниже), полуствор 3.50 м, а весь разброс при полном
      // заряде составлял ±0.63 м, то есть 18 % полуствора. Замер на стенде
      // (volley-rig → aimSpread, 24 повтора на строку): держал 0.05 с → медиана
      // отклонения 0.54 м, 100 % в створ; 0.20 с → 0.64 м, 100 % в створ;
      // 0.40 с → 0.59 м, 100 % в створ. Точность НЕ ПАДАЛА ВООБЩЕ, а скорость
      // мяча за те же удержания росла с 25.2 до 36.6 м/с. Передержка была
      // чистой выгодой, и выбора «сильно или точно» не существовало.
      //
      // ПОЧЕМУ НЕ ПРОСТО ПОДНЯТЬ noiseK. Он множит и `nz`, и `ny`; вертикали
      // хватает и нынешней (мяч выше перекладины уходит быстро), а вот по
      // створу нужны МЕТРЫ. Поэтому цена задаётся прямо в метрах на линии
      // ворот и складывается с общим шумом, не трогая его шкалу.
      //
      // И ГЛАВНОЕ — ПОНЯТИЯ «ИДЕАЛЬНО» В КОДЕ НЕ БЫЛО ВОВСЕ: заряд измерялся,
      // а вот отклонение от какой-либо правильной величины — нет, поэтому
      // «менее точно, чем при идеальном тайминге» буквально не с чем было
      // сравнивать. Теперь есть `claim.ideal` — заряд, до которого тайминг
      // прощается полностью; дальше цена растёт квадратично.
      // ЧЕСТНО ПРО ФОРМУ: замер показал, что итоговая кривая МОНОТОННАЯ, а не
      // с минимумом на идеале (на слабом конце разброс определяет собственный
      // шум исполнения standNoise/runNoise, он вдвое с лишним больше добавки).
      // Получилась классическая развилка «сила против точности» — числа и
      // разбор в комментарии к `claim.ideal` в config.js.
      const CLM = A.claim;
      if (CLM && CLM.ideal != null && charge != null) {
        const cap = CONFIG.player.chargeOverCap || 1.3;
        const over = charge > CLM.ideal
          ? Math.min(1, (charge - CLM.ideal) / Math.max(0.01, cap - CLM.ideal)) : 0;
        const under = charge < CLM.ideal
          ? Math.min(1, (CLM.ideal - charge) / Math.max(0.01, CLM.ideal)) : 0;
        // Квадрат по передержке: около идеала цена почти нулевая (окно должно
        // ПРОЩАТЬ небольшую неточность, иначе механика читается лотереей), а
        // к упору растёт резко. Недобор дешевле: тычок и так слабый
        claimSpread = CLM.spreadOver * over * over + CLM.spreadUnder * under;
        claimRise = CLM.riseOver * over * over;
        claimAssistK = 1 - CLM.assistDrop * over;
        // Старый множитель шума остаётся — он отвечает за «дрожь» исполнения,
        // а новая добавка за промах по створу. Считается от того же `over`
        const kNoise = 1 + (CLM.noiseK - 1) * over;
        nz *= kNoise;
        ny *= kNoise;
        // ПОТОЛОК СКОРОСТИ. Замер: передержка разгоняла мяч с 31 до 58 м/с —
        // это вдвое быстрее самых сильных ударов в футболе и быстрее «пушки»
        // (34 м/с), на которой калиброван стенд сетки ворот. Верховое касание
        // физически не может быть мощнее удара с разбега по стоячему мячу
        power = Math.min(power, CLM.powerCap);
      }
      if (opts.dive) {
        // В падении: бьёшь без опоры — слабее и шумнее; прыжка нет (ласточка)
        power *= A.dive.powerFactor;
        nz *= A.dive.noise;
        ny *= A.dive.noise;
      } else if (styleName === 'header' && !opts.compute) {
        // Прыжок под голову ставит beginAerialStrike (замах уже идёт); в режиме
        // compute (пересчёт удара в момент контакта) прыжок не трогаем
        this.startJump(A.jumpRise,
          A.jumpHeight * this.ability.jump * (1 - A.jumpChargeH + A.jumpChargeH * Math.min(1, charge)));
      }
    }
    // Для замыкания и удара с разворота берём ворота атаковавшей команды.
    // При приёме спиной и на простреле направление корпуса ещё меняется.
    const goalX = ((opts.aerial || opts.pivot) && this.team)
      ? this.team.attackGoalX
      : (f.x >= 0 ? 1 : -1) * (F.length / 2);
    const toGoal = new THREE.Vector3(goalX - bp.x, 0, -bp.z);
    const dist = toGoal.length();
    const angle = f.angleTo(toGoal.normalize()) * (180 / Math.PI);

    // Прицельная баллистика — только на ЧУЖИЕ ворота: лицом к своим удар
    // остаётся свободным выносом, а не «ассистом в свой угол» (автогол)
    const aimOk = !this.team || goalX === this.team.attackGoalX;

    // Замыкание идёт по прицельной ветке ВСЕГДА (наводится на ворота), даже
    // если корпус смотрит вбок — иначе кивок/удар с лёта улетал «в поле».
    // В последней трети прицел включается при готовности опорной ноги.
    // Издали для него по-прежнему нужно смотреть в створ.
    const useAim = aimOk && dist > 2.5 &&
      (opts.aerial || opts.pivot || (angle < S.assistAngle && dist < S.assistDist && Math.abs(f.x) > 0.1));

    const launch = new THREE.Vector3();
    if (useAim) {
      // БЕЗ магнита: базовый прицел — точка, куда смотрит игрок на линии ворот.
      // Стрелки сдвигают её; за штангу — можно, промах реален. Замыкание боком
      // к воротам взгляда не имеет — целим в центр створа, стрелки уводят в угол.
      const baseZ = opts.aerial || (opts.pivot && Math.abs(f.x)<.1)
        ? 0
        : bp.z + (f.z / f.x) * (goalX - bp.x);
      const aimZ = gesture && !opts.aerial ? 0 : opts.aim?.z || 0;
      const maxZ = G.width / 2 + S.aimSlack;
      let targetZ, help = 1;
      if (gesture || opts.aerial) {
        // Свайп уже содержит угол, верховой мяч направляется отдельно.
        targetZ = Math.max(-maxZ, Math.min(maxZ, baseZ)) + aimZ*S.aimRange;
      } else {
        // Наклон стика во время замаха выбирает место в створе.
        // При полном отклонении можно пробить в дальний даже с фланга.
        const manual = Math.sqrt(Math.min(1,Math.abs(aimZ)));
        const neutral = S.neutralAim*Math.tanh(baseZ/S.aimEase);
        targetZ = neutral*(1-manual)+Math.sign(aimZ)*manual*(st.aimRange ?? S.aimRange);
      }
      if (!opts.aerial) {
        const price=shotPrice({dist,angle,charge:effCharge,sprint:this.sprintBoost,
          ball:Math.hypot(ball.vel.x-this.vel.x,ball.vel.z-this.vel.z),
          pressure:this.pressedAt(bp,S.price.space)*this.ability.pressure,drawn:!!gesture});
        nz+=price.error*noiseK;
        ny+=price.error*noiseK*S.price.rise;
        help=price.help;
        const spread=curled ? curled.spread+(1-curled.spread)*this.sprintBoost : low?.spread ?? 1;
        nz*=spread;
        ny*=spread;
      }
      const idealHeight = (S.heightMin + (S.heightMax - S.heightMin) *
        Math.min(effCharge / S.overchargeFrom, 1)) * (st.heightFactor || 1) * (low?.height ?? 1);
      let targetY=idealHeight;
      if (effCharge > S.overchargeFrom) targetY += matchRandom.next() * S.overchargeRise * (low?.height ?? 1); // перезаряд — риск выше ворот
      const precision=shotError(this,dist,styleName==='header');
      nz*=precision;
      ny*=precision;
      targetZ += (matchRandom.next() - 0.5) * 2 * nz;
      targetY += (matchRandom.next() - 0.5) * 2 * ny;
      // ЦЕНА ТАЙМИНГА ЗАМЫКАНИЯ. По створу — просто добавка к разбросу.
      // По высоте — СИММЕТРИЧНАЯ: `overchargeRise` выше поднимает цель только
      // ВВЕРХ, и для обычного удара это наказание (мяч над перекладиной), а для
      // замыкания наоборот ПОДАРОК — у кивка цель по высоте занижена
      // (heightFactor 0.55), и подъём кладёт мяч в верхний угол. Мазаный удар
      // головой уходит куда угодно, и вверх, и в газон
      if (claimSpread > 0) targetZ += (matchRandom.next() - 0.5) * 2 * claimSpread;
      if (claimRise > 0) targetY += (matchRandom.next() - 0.5) * 2 * claimRise;

      // Помощь в ударах: небольшой промах прощается — прицел дотягивается
      // в створ (максимум level×pullMeters метров). Чем меньше был промах,
      // тем глубже от штанги ложится мяч (tuck) — спасённые удары не липнут
      // все в одну точку у штанги. Прицел, изначально попадающий в створ,
      // не трогается; сознательный удар сильно мимо останется промахом.
      // ПОМОЩЬ НЕ СПАСАЕТ ПЕРЕДЕРЖАННЫЙ УДАР. Иначе цена тайминга съедалась бы
      // ассистом целиком: прощение 0.6 м покрывало весь прежний вылет за
      // штангу (0.24 м), то есть промахнуться было невозможно в принципе.
      // Тот же приём, что у акробатики (`trick.assistK`): сознательно
      // рискованный удар обязан оставаться рискованным
      const forgive = AS.level * AS.pullMeters * (TR ? TR.assistK : 1) * claimAssistK * help;
      const postEdge = G.width / 2 - B.radius;  // прицел, при котором мяч ещё в створе
      if (Math.abs(targetZ) > postEdge) {
        const miss = Math.abs(targetZ) - postEdge;
        targetZ = Math.sign(targetZ) * (miss > forgive
          ? postEdge + miss - forgive
          : postEdge - (forgive - miss) * AS.tuck);
      }
      const barEdge = G.height - B.radius;
      if (targetY > barEdge) {
        const over = targetY - barEdge;
        targetY = over > forgive
          ? barEdge + over - forgive
          : barEdge - (forgive - over) * AS.tuck;
      }

      const dir = new THREE.Vector3(goalX - bp.x, 0, targetZ - bp.z);
      const flightDist = dir.length();
      dir.normalize();
      if(chip) {
        // Носок заходит под мяч. Ошибка по высоте превращается
        // в недолёт или перелёт, а направление по-прежнему выбирает стик.
        const arc=chipArc(flightDist,effCharge,bp.y,(targetY-idealHeight)*S.chip.error);
        launch.set(dir.x*arc.power,arc.lift,dir.z*arc.power);
      } else if(!opts.aerial && (!gesture || curled)) {
        const strike=shotLaunch(goalX-bp.x,targetZ-bp.z,power,curl,targetY,bp.y,(curled || low || st).top ?? 0);
        top=strike.top;
        launch.set(strike.x*power,strike.lift,strike.z*power);
      } else {
        // Поправка на сопротивление воздуха: реальный полёт дольше идеального
        // (0.80 подобрано симуляцией под квадратичный drag)
        const t = flightDist / (power * 0.80);
        // Замыкание сверху может бить вниз, кивком в газон.
        let vy = (targetY - bp.y) / t - 0.5 * B.gravity * t;
        vy = Math.max(opts.aerial ? A.downLift : 0, Math.min(S.maxLift, vy));
        launch.set(dir.x * power, vy, dir.z * power);
      }
    } else if(chip) {
      const arc=chipArc(S.chip.limit,effCharge,bp.y);
      launch.set(f.x*arc.power,arc.lift,f.z*arc.power);
    } else if (opts.aerial && this.team) {
      // Замыкание у самой линии (dist ≤ 2.5): всё равно бьём В ВОРОТА, а не
      // по корпусу — иначе кивок в упор улетал мимо (фидбек Олега 22.07)
      const lift = (S.freeLiftMin + (S.freeLiftMax - S.freeLiftMin) * effCharge) * st.liftFactor;
      const d = new THREE.Vector3(goalX - bp.x, 0, -bp.z);
      if (d.lengthSq() < 0.01) d.set(Math.sign(goalX) || 1, 0, 0);
      d.normalize();
      launch.set(d.x * power, lift, d.z * power);
    } else {
      // Обычный удар по направлению взгляда, высота растёт с замахом
      const lift = (S.freeLiftMin + (S.freeLiftMax - S.freeLiftMin) * effCharge) * st.liftFactor;
      launch.set(f.x * power, lift, f.z * power);
    }
    this.kickCooldown = CONFIG.player.kickCooldown;
    // Замыкание (голова / с лёта): анимация замаха играет СЕЙЧАС с начала, а
    // мяч вылетает В КАДРЕ КОНТАКТА клипа (как вратарский вынос/вбрасывание) —
    // иначе мяч улетал раньше анимации удара (фидбек Олега 23.07). Бросок
    // (ласточка) и обычный удар исполняются мгновенно, как раньше.
    // Режим compute: вернуть вектор удара, НЕ применяя (замыкание в одно
    // касание пересчитывает удар в момент контакта из текущей позиции мяча)
    if (opts.compute) return { vel: launch, spin: curl, top };

    // Ласточка и обычный удар — применяем сразу; клип с кадра контакта
    if (this.team?.match.onDelivery?.(this)===false) return;
    ball.seq=(ball.seq||0)+1;
    ball.strikeAge=0;
    ball.vel.copy(launch);
    ballKick(launch.length() / CONFIG.audio.field.kickRef, styleName==='header'?'head':'kick');
    ball.spin = curl; // щечка подкручена внутрь ноги, подъём/носок — чистые
    ball.top = top;
    // Второе нажатие УДАРА ещё успеет прижать этот мяч к траве, см. pressLow.
    ball.shot = opts.aerial || chip || low ? null : { seq:ball.seq, team:this.team, x:goalX };
    ball.aimHeld = heldAim(input);
    ball.afterTouch = B.afterTouchTime; // докрутка направлением доступна и тут
    this.recordShot();
    // Клип по типу удара. У головы и удара с лёта клип задан в стиле ЖЁСТКО
    // (st.anim) — там кадр контакта вымерен по риггу и завязан на
    // CONFIG.player.aerial.sync, подменять его нельзя. Наземные удары
    // (носок / подъём / щёчка) выбирают клип по бьющей ноге.
    // БРОСОК КОРПУСОМ СВОЙ КЛИП НЕ ПЕРЕЗАПУСКАЕТ. Он уже играет ныряющую позу,
    // подогнанную по темпу под длину полёта (см. startDive), и перезапуск в
    // кадре удара стирал её начисто: `playStrike('volley')` подставлял ЧЕКАНКУ
    // КОЛЕНОМ, а у 'header' таблицы ударов нет вовсе — и нырок головой
    // доигрывался фолбэком `kick`, то есть тычком ноги. Ласточка честно
    // запускалась (замер: 2 раза за 5 минут матча) и сама себя затирала —
    // отсюда и ощущение, что механики нет.
    if (opts.dive && this.diveT > 0 && this.oneShot) { /* силуэт уже в кадре */ }
    else if (st.anim) this.playOneShot(st.anim, st.animTs, st.animAt);
    // УДАР ПО ВОРОТАМ ИГРАЕТ СВОЁ СЕМЕЙСТВО. Раньше он анимационно ничем не
    // отличался от паса — тот же клип-тычок, только строка таблицы другая, и
    // «кайфу от забитого гола» взяться было неоткуда. Тычок в касание (добивание
    // с метра) и удар из падения остаются короткими: там замаха и нет.
    else {
      this.lastKick = {foot:this.kickFoot(ball),contact:styleName};
      this.playStrike(styleName);
    }
    // Удар по воротам «держит кадр»: чем сильнее бьём, тем дольше
    if (!opts.dive) this.hitStop(effCharge);
    // Корпус ложится ПО СИТУАЦИИ: подъём мяча откидывает плечи назад, настильный
    // удар наваливает над мячом, а боковой завал идёт в сторону опорной ноги
    this.setStrikeLean({
      lift: launch.y,
      power: effCharge,
      foot: (this.lastKick && this.lastKick.foot) || this.dominantFoot,
    });
  }

  // ===== ИГРА В КАСАНИЕ (правило с 28.07.2026) =====
  //
  // Просьба Олега: «надо добавить возможность делать пас с лёта — чтобы, не
  // принимая мяч, отдавать его в касание».
  //
  // ЦЕНА КАСАНИЯ — ТОЧНОСТЬ, А НЕ СИЛА, и это не вкус, а прямая формулировка
  // EA для FC 26: «точность паса в касание снижена, несмотря на возросшую
  // отзывчивость», при том что анимации там наоборот ускорены. Если резать
  // силу, механика теряет смысл — быстрота и есть её награда. Если не резать
  // НИЧЕГО, игра скатывается в ping-pong (главная претензия к FC 25).
  //
  // Главный рычаг — ПОМОЩЬ ПРИЦЕЛА (assistK): в касание игра доворачивает мяч
  // на партнёра вдвое слабее. Второй — шум, и он растёт с ситуацией: чем
  // быстрее мяч относительно игрока, чем круче разворот и чем ближе опекун,
  // тем кривее выходит передача.
  firstTimeCost(ball, dirX, dirZ) {
    const FT = CONFIG.player.firstTime;
    const rel = Math.hypot(ball.vel.x - this.vel.x, ball.vel.z - this.vel.z);
    let deg = FT.noiseDeg + FT.relSpeedAdd * Math.min(1, rel / FT.relSpeedRef);
    // Разворот: пас на 180° от взгляда исполняется вслепую
    const cosT = Math.max(-1, Math.min(1, dirX * this.facing.x + dirZ * this.facing.z));
    deg += FT.angleAdd * (1 - cosT) / 2;
    // Опекун вплотную
    if (this.team && this.team.opponents) {
      const pos = this.group.position;
      let dOpp = Infinity;
      for (const o of this.team.opponents) {
        if (o.isKeeper) continue;
        const op = o.group.position;
        dOpp = Math.min(dOpp, Math.hypot(op.x - pos.x, op.z - pos.z));
      }
      deg += FT.pressAdd * Math.max(0, 1 - dOpp / FT.pressRange);
    }
    // Навык игрока: «один и тот же инпут в ногах плеймейкера и в ногах
    // центрального защитника даёт разный результат» — это и есть характер
    // состава, и стоит он одну строчку в JSON
    const skill = this.ability!==NEUTRAL ? this.ability.trap : (this.look?.touch ?? .5);
    deg *= Math.max(0.4, 1 - 0.7 * (skill - 0.5) * 2);
    return { assistK: FT.assistK, noise: (deg * Math.PI) / 180, powerK: FT.powerK };
  }

  // Повернуть направление на случайный угол в пределах noise (радианы)
  _scatter(dir, noise) {
    if (!(noise > 0)) return dir;
    const a = (matchRandom.next() - 0.5) * 2 * noise;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    return new THREE.Vector3(dir.x * ca - dir.z * sa, 0, dir.x * sa + dir.z * ca);
  }

  // Куда уйдёт мяч, отданный В КАСАНИЕ с лёта. Тот же ассист, что у обычного
  // паса, но с урезанной помощью и добавленным шумом.
  solveFirstTimePass(as, ball) {
    const P = CONFIG.player;
    const lob = as.passKind === 'through' && as.passCombo;
    const kind = lob ? 'lob' : as.passKind;
    const cfg = as.passKind === 'pass' ? P.pass : P.through;
    const charge = as.charge != null ? as.charge : 0.6;
    const power = cfg.powerMin + (cfg.powerMax - cfg.powerMin) * Math.min(1.3, charge);
    let aimDir = null;
    if (as.passAim) aimDir = new THREE.Vector3(as.passAim.x, 0, as.passAim.z);
    const raw = aimDir || new THREE.Vector3(this.facing.x, 0, this.facing.z);
    const assist = this.passAssist
      ? this.passAssist(this, kind, power, aimDir, { charge })
      : null;
    const cost = this.firstTimeCost(ball, raw.x, raw.z);
    let dir = raw.clone();
    let pow = power;
    let lift = cfg.lift;
    if (assist) {
      // ПОМОЩЬ УРЕЗАНА: направление лишь ЧАСТИЧНО доворачивается на адресата,
      // остальное остаётся тем, что нарисовал человек. Это главный
      // предохранитель от ping-pong: касание перестаёт быть бесплатно точным
      dir = raw.clone().lerp(assist.dir, cost.assistK).normalize();
      pow = power + (assist.power - power) * cost.assistK;
      if (assist.lift != null) lift = cfg.lift + (assist.lift - cfg.lift) * cost.assistK;
    }
    dir = this._scatter(dir, cost.noise);
    pow *= cost.powerK;
    // Импульс приходящего мяча складывается с ударом — в касание мяч всегда
    // уходит живее, чем с места. Это и есть награда за темп
    const inc = Math.hypot(ball.vel.x, ball.vel.z);
    pow += inc * CONFIG.player.aerial.oneTouchMomentum;
    this.lastStrikeStyle = as.styleName;
    return { vel: new THREE.Vector3(dir.x * pow, lift, dir.z * pow), pass: assist?.pass };
  }

  // ===== Замыкание в ОДНО КАСАНИЕ (PES 6, фидбек Олега 23–24.07.2026) =====
  // Мяч НЕ замирает у игрока (это и создавало «зависание»): замах начинается,
  // пока мяч подлетает, а перенаправление в ворота — в момент реального
  // контакта, сохраняя импульс приходящего мяча. Голова — с прыжком.
  //
  // Главное с 24.07: замах ПРИВЯЗАН К ПРОГНОЗУ ПРИЛЁТА. Клип удара получает
  // такой темп (и такой стартовый кадр), чтобы измеренный кадр контакта
  // (sync.hitKick / sync.hitHeader) пришёлся ровно на встречу с мячом. Прыжок
  // выходит в верхнюю точку тем же мигом, корпус доворачивается в удар к тому
  // же мигу. Раньше клип играл «своим» темпом, а мяч улетал когда придётся —
  // голова кивала уже вслед улетевшему мячу (замер: расхождение до 0.26 с).
  beginAerialStrike(s, input, ball, opts = {}) {
    const A = CONFIG.player.aerial;
    const SY = A.sync;
    const charge = s.type === 'swipe' ? Math.min(s.v.power, 1.3) : s.v;
    // ПАС С ЛЁТА — тот же механизм замыкания, только в кадре контакта мяч
    // уходит не в ворота, а партнёру. Один и тот же синхрон (кадр контакта
    // клипа = миг встречи с мячом) обслуживает и удар, и передачу
    const passKind = (s.type === 'pass' || s.type === 'through') ? s.type : null;

    // Где и когда мяч реально встретится с игроком.
    // ЗАЯВКА ЖДЁТ ДОЛЬШЕ (правило с 29.07.2026). `maxWait` = 0.35 с — это
    // страховка от «замер в замахе на полсекунды» для АВТОМАТИЧЕСКОГО
    // замыкания. У заявки человека смысл обратный: он сам держит кнопку и
    // сам решил ждать мяч, поэтому потолок — окно заявки. Без этого замах
    // мог стартовать только за треть секунды до мяча, то есть уже на бегу,
    // и точка встречи уточнялась в последний момент (замер: зазор 1.14 м).
    const claimed = !!opts.claim;
    const horizon = claimed ? A.claim.lead : A.readHorizon;
    const hit = opts.passPoint || this.predictAerialContact(ball, horizon);
    const tHit = Math.max(SY.leadMin,
      Math.min(claimed ? A.claim.lead : A.maxWait, hit.t));
    // Стиль решает ПРОГНОЗНАЯ высота контакта, а не высота мяча сейчас:
    // опускающийся мяч, что сегодня на груди, к удару придёт под колено —
    // и это волей ногой, а не кивок головой в пустоту
    // АКРОБАТИКА. Условия ровно те, при которых она и случается в жизни: мяч
    // не на земле, игрок стоит СПИНОЙ к воротам (развернуться уже некогда) и до
    // встречи есть время на замах. Клип несёт и полёт тела, и падение на спину,
    // и подъём — поэтому искусственный выпрыг ему не нужен вовсе.
    // ПАС В КАСАНИЕ АКРОБАТИКОЙ НЕ ИГРАЕТСЯ. Удар через себя и ножницы — это
    // завершение, а не передача: через себя партнёру не отдают
    const styleName = passKind ? (hit.y >= A.headerY ? 'header' : 'volley')
      : this.aerialStyle(hit);

    let gesture = null;
    if (s.type === 'swipe') {
      const gdir = new THREE.Vector3(s.v.dir.x, 0, s.v.dir.z).normalize();
      gesture = { dir: gdir, curl: -s.v.curl * CONFIG.shot.swipeCurl };
    }
    // При скидке корпус встречает мяч, а стик выбирает партнёра.
    let aimRot = null;
    if (passKind && hit.mx!=null) {
      aimRot = Math.atan2(hit.mx,hit.mz);
    } else if (gesture) {
      aimRot = Math.atan2(gesture.dir.x, gesture.dir.z);
    } else if (claimed && hit.mx != null && (hit.mx || hit.mz)) {
      // КОРПУС РАЗВОРАЧИВАЕТСЯ ТУДА, КУДА ВЫНЕСЕНА ТОЧКА УДАРА (правило с
      // 29.07.2026). Раньше он вставал на ЧУЖИЕ ВОРОТА, а прогноз встречи
      // выносил колено/бутсу навстречу мячу — две разные оси. Замер
      // (volley-rig → traceOne): игрок доходил до точки замаха идеально
      // (0.02 м) и всё равно мазал, потому что колено смотрело на ворота,
      // а мяч проходил в 0.93 м сбоку — ровно двойной вынос бутсы.
      //
      // На полёт мяча это не влияет: направление удара считается отдельно и
      // от угла корпуса не зависит (правило 28.07 про доводку корпуса), а
      // замыкание всё так же наводится на ворота внутри shoot().
      //
      // ТОЛЬКО ДЛЯ ЗАЯВКИ ЧЕЛОВЕКА. Навязывать разворот компьютеру нельзя:
      // замер (aerial-rig → contactStats, 2 матча) показал падение касаний
      // с эталонных ~10 за матч до 4 — у AI замах живёт короче, и разворот
      // корпуса он доиграть не успевает. Его геометрия отлажена прошлой
      // сессией и трогать её этой правкой незачем.
      aimRot = Math.atan2(hit.mx, hit.mz);
    } else if (this.team) {
      aimRot = Math.atan2(this.team.attackGoalX - hit.x, -hit.z);
    }

    this.aerialStrike = {
      styleName,
      charge,
      claimed,    // замах по заявке человека: ждёт мяч дольше и копит заряд
      passKind,
      passAim: s.aim || null,
      passCombo: !!s.combo,
      gesture,
      input,      // сохраняем ввод: прицел стрелками читается в момент контакта
      aimRot,
      point: { x: hit.tx, z: hit.tz }, // ноги встают ровно сюда
      t: 0,
      hitAt: tHit,
      hitY: hit.y,   // прогнозная высота контакта: по ней выбирается клип волея
      minDist: Infinity,
      clipDelay: 0,
      clipStarted: false,
      // Кубик на «не попал по мячу» бросается ЗДЕСЬ, один раз за замах
      willMiss: this.trickWillMiss(styleName, hit, ball),
    };
    this._scheduleStrikeClip(tHit, true);
    this._scheduleStrikeJump(styleName, tHit, hit.y, charge);
    // Блокируем повторный триггер/приём, пока идёт замах (но не даём кулдаун
    // на весь удар — он выставится при контакте)
    this.pendingStrike = null;
  }

  // Подгон клипа удара под момент контакта (сердце синхрона).
  // tLeft — сколько секунд осталось до встречи с мячом.
  // fresh = true — клип ещё не запущен: выбираем темп и стартовый кадр;
  // fresh = false — клип уже играет: сервоприводом правим только темп, чтобы
  // кадр контакта доехал ровно к уточнённому прогнозу (мяч тормозится о воздух,
  // игрок доворачивает бег — момент встречи всё время «плывёт»).
  _scheduleStrikeClip(tLeft, fresh) {
    const as = this.aerialStrike;
    if (!as) return;
    const SY = CONFIG.player.aerial.sync;
    // Клип выбирается ОДИН РАЗ, на входе в замах, и дальше не меняется: темп
    // ведёт сервопривод, а подмена клипа посреди замаха сбросила бы его.
    // Волей идёт коленом или носком по прогнозной высоте контакта.
    if (!as.clipName) {
      as.clipName = (as.styleName === 'bicycle' || as.styleName === 'scissor' ||
        as.styleName === 'header')
        ? as.styleName
        : this.volleyClip(as.hitY != null ? as.hitY : 1.0);
    }
    const clip = this.actions[as.clipName] ? as.clipName : 'kick';
    // Кадр контакта — из ЕДИНОЙ таблицы CONFIG.player.anim.contact. Раньше он
    // жил ещё и в aerial.sync своей копией, и копии успели разойтись.
    const hitFrame = CONFIG.player.anim.contact[clip] != null
      ? CONFIG.player.anim.contact[clip] : 0.175;
    // Докуда доигрывать — СВОЁ у каждого клипа. Общего числа тут быть не может:
    // у удара через себя после контакта ещё падение на спину и подъём (0.82 →
    // 1.90 из 2.77), а у кивка проводка кончается почти сразу.
    const CE = CONFIG.player.anim.clipEnd;
    const endFrame = CE[clip] != null ? CE[clip]
      : (as.styleName === 'header' ? SY.endHeader : SY.endKick);
    const left = Math.max(1 / 120, tLeft);

    if (fresh) {
      // У клипа может быть СВОЁ начало: силовой волей — это окно 1.88…2.45
      // внутри вратарского `gk_dropkick`, и стартовать его с нуля значит
      // показать вратарский разбег вместо замаха.
      const from = (CONFIG.player.anim.clipFrom || {})[clip] || 0;
      let rate = (hitFrame - from) / left;
      let startAt = from;
      if (rate > SY.rateMax) {
        // Мяч почти здесь: замах целиком не влезает — срезаем его начало,
        // но кадр удара всё равно приходит вовремя (резкий «выстрел» PES)
        rate = SY.rateMax;
        startAt = Math.max(from, hitFrame - left * rate);
      } else if (rate < SY.rateMin) {
        // Мячу лететь ещё долго: клип не растягиваем до «вязкости», а ждём —
        // игрок продолжает бежать и стартует замах позже
        rate = SY.rateMin;
        as.clipDelay = Math.max(0, left - (hitFrame - from) / rate);
      }
      as.clipRate = rate;
      as.clipStart = startAt;
      as.clipHit = hitFrame;
      as.clipEnd = endFrame;
      as.clipName = clip;
      if (as.clipDelay <= 0) {
        this.playOneShot(clip, rate, startAt, endFrame);
        as.clipStarted = true;
        this._leanForAerial();
      }
      return;
    }

    // Сервопривод: клип играет — правим темп под уточнённый прогноз.
    // left уже зажат снизу (иначе на последнем кадре деление уносило темп
    // в клампы и проводка уходила в слоу-мо — замечено на стенде)
    const a = this.oneShot;
    if (!a || this.currentName !== as.clipName) return;
    const rate = (hitFrame - a.time) / left;
    if (rate > 0) {
      // Пол сервопривода поднят с rateMin×0.5 = 0.45 до самого rateMin. При
      // 0.45 окно удара растягивалось вдвое-втрое: замах вязко полз, пока мяч
      // долетал, и это читалось «мяч завис». Не успеваешь замахнуться в
      // человеческом темпе — значит это не замыкание, а приём.
      a.timeScale = Math.max(SY.rateMin, Math.min(SY.rateMax * 1.4, rate));
    }
  }

  // Корпус в ЗАМЫКАНИИ. Вызывается в миг СТАРТА ЗАМАХА, а не в кадре вылета
  // мяча, и это не перестановка строк, а условие работоспособности слоя:
  // огибающая ведёт корпус ПО ФАЗЕ КЛИПА к кадру контакта, значит цель обязана
  // существовать до того, как клип до этого кадра доедет. Пока вызов стоял в
  // finishAerial, замер по живому матчу давал у волея ровно 0.00 от заказанного
  // наклона в кадре удара: корпус начинал ложиться, когда мяч уже улетел.
  //
  // Нога берётся ПО КЛИПУ, а не из lastKick: на старте замаха в lastKick лежит
  // ПРОШЛОЕ касание игрока, а клип замыкания выбирается по высоте мяча — то
  // есть от прошлой ноги не зависит вовсе. Это то же правило, по которому
  // выбирается точка удара (`_pointBone`): имя клипа про ногу говорит честно.
  _leanForAerial() {
    const as = this.aerialStrike;
    const LN = CONFIG.player.anim.strikeLean;
    if (!as || !LN || !LN.enabled) return;
    if (as.styleName==='volley' && this.steps?.balance && !as.passKind && !as.pass &&
        (!as.aiVel || as.shot)) {
      this.steps.startVolley(as,CLIP_FOOT[as.clipName]==='L' ? 1 : -1);
      return;
    }
    if (as.styleName==='header' && this.steps?.balance) {
      this.steps.startHeader(this,as);
      return;
    }
    this.setStrikeLean({
      clip: as.clipName,
      header: as.styleName === 'header',
      lift: LN.volleyLift,
      power: as.charge != null ? Math.min(1.3, as.charge) : 0.9,
      foot: CLIP_FOOT[as.clipName] || this.dominantFoot,
    });
  }

  // УДЕРЖАНИЕ КАДРА КОНТАКТА (hit-stop). Приём из файтингов и футсимов: на
  // 2–4 кадра темп клипа падает почти до нуля ровно в миг встречи с мячом.
  // Глаз успевает прочитать позу удара, и удар «весит». Держим ИГРОКА, а не
  // мяч: мяч обязан уйти сразу, иначе рассыпется физика.
  //
  // Раньше здесь было ровно наоборот: в кадре контакта темп ПОДНИМАЛСЯ до 1.7,
  // то есть самая ценная часть движения проматывалась быстрее всего.
  hitStop(power01 = 1) {
    const H = CONFIG.player.anim.hitStop;
    if (!H || !H.time || !this.oneShot) return;
    this._hitStopT = H.time * (H.minK + (1 - H.minK) * Math.min(1, power01));
    this._hitStopRate = this.oneShot.timeScale;
    this.oneShot.timeScale = this._hitStopRate * H.slow;
  }

  _updateHitStop(dt) {
    if (!(this._hitStopT > 0)) return;
    this._hitStopT -= dt;
    if (this._hitStopT <= 0 && this.oneShot) {
      // Выходим на ПРОВОДКУ: нога допрямляется своим темпом, а не тем, что был
      this.oneShot.timeScale = this._hitStopRate || 1;
    }
  }

  // Доворот корпуса в удар за время замаха: угол «доезжает» ровно к контакту.
  // Раньше корпус вставал по удару мгновенным присвоением rot (AI) или вообще
  // жил своей жизнью (человек) — кивок выглядел приклеенным к бегу.
  _turnIntoStrike(dt) {
    const as = this.aerialStrike;
    if (!as || as.aimRot == null) return;
    // АКРОБАТИКА КОРПУС НЕ ДОВОРАЧИВАЕТ. Весь её смысл в том, что развернуться
    // уже некогда: игрок бьёт из того положения, в каком стоит. Доворот здесь
    // отменял бы саму причину, по которой стиль выбран.
    if (as.styleName === 'bicycle' || as.styleName === 'scissor') return;
    let d = as.aimRot - this.rot;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    const left = Math.max(dt, as.hitAt - as.t);
    // ПОТОЛОК УГЛОВОЙ СКОРОСТИ ОБЯЗАТЕЛЕН. Без него на коротком замахе (left
    // сжимается до одного кадра) корпус проворачивался на весь остаток разом:
    // замер по двум матчам поймал 178° ЗА КАДР при собственном потолке игры
    // 10.5°/кадр. На экране это и есть «телепортируются» из фидбека.
    const step = CONFIG.player.turnMax * dt;
    this.rot += Math.max(-step, Math.min(step, d * Math.min(1, dt / left)));
  }

  // Каждый кадр (из Match, до движения игрока): ведём замах к контакту и
  // перенаправляем мяч ровно в кадре удара. Мяч всё это время ЛЕТИТ сам.
  updateAerialStrike(dt, ball) {
    const as = this.aerialStrike;
    if (!as) return;
    const A = CONFIG.player.aerial;
    const SY = A.sync;
    const bp = ball.mesh.position;
    const pos = this.group.position;
    as.t += dt;
    // Прервать, если игрок сбит/в подкате/лёг — замыкание сорвалось
    if (this.downT > 0 || this.tackleT > 0 || this.diveT > 0) {
      this.aerialStrike = null;
      return;
    }

    // ЗАРЯД КОПИТСЯ ДО ОТПУСКАНИЯ КНОПКИ, а не замирает на старте замаха
    // (правило с 29.07.2026). Просьба Олега: «чем дольше жмёшь — тем более
    // сильный и менее точный удар; тайминг сместится с момента нажатия на
    // время удержания». Раньше сила бралась в кадре создания замаха, а замах
    // создавался, когда мяч подходил на три метра, — то есть держащий кнопку
    // получал не выбранную силу, а ту, что накопилась к этому мигу (замер:
    // 1.09 из 1.3, гарантированная передержка).
    if (as.input && !as.chargeLocked) {
      const act = as.passKind === 'pass' ? as.input.pass
        : (as.passKind === 'through' ? as.input.through : as.input.shot);
      if(as.passKind && act.aim)as.passAim=act.aim;
      if (act && act.held) as.charge = Math.max(0.15, act.charge01);
      else as.chargeLocked = true;   // отпустил — сила выбрана, дальше не растёт
    }

    const dist = Math.hypot(bp.x - pos.x, bp.z - pos.z);
    const wasClosing = dist <= as.minDist + 1e-4;
    as.minDist = Math.min(as.minDist, dist);

    // Уточняем прогноз каждый кадр и сглаженно ведём к нему момент удара.
    // Стиль зафиксирован (клип уже играет) — прогноз ищет встречу именно им
    const hit = !as.passKind && this.predictAerialContact(ball, A.readHorizon, as.styleName);
    if (hit && hit.dist < A.prepareRadius) {
      const want = as.t + hit.t;
      as.hitAt += (want - as.hitAt) * Math.min(1, dt * SY.servo);
      as.point.x = hit.tx;
      as.point.z = hit.tz;
      // Высота выпрыга тоже плывёт вместе с прогнозом: мяч тормозится о воздух,
      // игрок доворачивает бег — точка контакта уходит выше или ниже расчёта
      const wantJump = this._strikeJumpNeed(as.styleName, hit.y, as.charge != null ? as.charge : 1);
      if (this.jumpT > 0 && this.jumpHeight != null) {
        this.jumpHeight += (Math.max(0, wantJump) - this.jumpHeight) *
          Math.min(1, dt * SY.servo);
      } else if (wantJump > 0.04 && this.jumpT <= 0) {
        this.startJump(Math.max(1 / 60, as.hitAt - as.t), wantJump);
      }
    }
    let left = as.hitAt - as.t;

    // Отложенный замах: мячу было лететь дольше клипа — стартуем сейчас
    if (!as.clipStarted) {
      as.clipDelay -= dt;
      // Контакт и начало заданы в секундах исходной записи. У низкого
      // волея до движения ноги в ней ещё 1,88 с вратарского разбега.
      // Считаем только выбранный отрезок, иначе замах кончится в пустоте.
      const windup = (as.clipHit-as.clipStart)/as.clipRate;
      if (as.clipDelay <= 0 || left <= windup) {
        this.playOneShot(as.clipName, as.clipRate, as.clipStart, as.clipEnd);
        as.clipStarted = true;
        this._leanForAerial();
      }
    } else {
      this._scheduleStrikeClip(left, false);
    }

    // Мяч прошёл ближайшую точку (начал удаляться) — бьём по нему сейчас;
    // ждать дальше нечего, иначе мяч уйдёт «сквозь» игрока
    const passed = !as.passKind && !wasClosing && as.minDist <= A.prepareRadius && as.t > 0.05;
    // У заявки человека потолок ожидания — её собственное окно: он держит
    // кнопку и ждёт мяч сознательно (см. beginAerialStrike). У замаха AI своё
    // окно (`aerial.ai.wait`): человеку оно и так больше, а компьютеру его
    // поднимают уровни сложности, и общий maxWait обрубал бы такой замах
    // ровно на 0.35 с — то есть правка конфига молча не работала бы
    // ПОТОЛОК ЖИЗНИ ЗАМАХА. У заявки человека это её собственное окно: он
    // держит кнопку и ждёт мяч сознательно (см. beginAerialStrike). У замаха
    // AI до 31.07.2026 стоял ФИКСИРОВАННЫЙ `ai.wait` — и это была главная
    // причина того, что компьютер не играет на втором этаже: `hitAt` ведёт
    // сервопривод по уточнённому прогнозу, а обрубал замах таймер, который об
    // этом прогнозе ничего не знал. Теперь потолок у обоих один и тот же —
    // уточнённый момент встречи, а ОЖИДАНИЕ ограничено ниже (`ai.hold`).
    const cap = (as.claimed || as.aiVel) ? as.hitAt : A.maxWait;
    const timeout = as.t >= cap + SY.lateWait;
    // Кадр удара: либо доехал прогноз, либо клип дошёл до измеренного кадра
    // контакта — по определению это один и тот же миг, вторая проверка страхует.
    // Округляем к БЛИЖАЙШЕМУ кадру (полшага вперёд): иначе на быстром клипе
    // удар всегда чуть запаздывал — целый кадр проводки до вылета мяча
    const atFrame = as.clipStarted && this.oneShot &&
      this.currentName === as.clipName &&
      this.oneShot.time + this.oneShot.timeScale * dt * 0.5 >= as.clipHit;
    const onFrame = left <= dt * 0.5 || atFrame;
    if (!(onFrame || passed || timeout)) return;

    // Мяч так и не дошёл до бутсы/лба — это ПРОМАХ, а не удар: замах доигрывает
    // вхолостую, мяч летит дальше. Иначе получался «выстрел из воздуха» —
    // мяч менял направление в метре от игрока (замер на симуляции матча).
    // Второй источник промаха — сама АКРОБАТИКА: удар через себя и ножницы
    // бьются вслепую, в падении, и не получаются всегда (просьба Олега — «игрок
    // может, как и при обычных ударах при прострелах, не попасть по мячу»).
    // Кубик брошен один раз, на входе в замах: тут только исполняем решение.
    //
    // ДОТЯНУЛСЯ ЛИ — ВОПРОС ФИЗИЧЕСКИЙ, и меряется он ПО ХОДУ КАДРА (правило с
    // 29.07.2026). Фидбек Олега: «часто удар фиксируется, когда нападающий
    // физически до него не дотягивается». Замер на 8 матчах (aerial-rig →
    // contactStats): из 83 настоящих касаний 34 (41 %) случались, когда точка
    // удара была дальше 0.40 м от мяча, медиана 0.33, максимум 0.86 — при
    // радиусе мяча 0.11 м. Порог `missRadius` = 1.1 м и правда не удар, а
    // «выстрел из воздуха» вблизи.
    //
    // Но и просто ужать порог нельзя: за кадр мяч на 20 м/с проходит 0.33 м,
    // и честное касание легко померить мимо на треть метра — ровно поэтому
    // порог и был таким щедрым. Считаем как вратарь (`sweptContact` в
    // goalkeeper.js): точку НАИБОЛЬШЕГО СБЛИЖЕНИЯ бутсы и мяча за кадр. Тогда
    // радиус становится настоящим размером тела, а не поправкой на дискретность.
    // ЦЕНА СИЛЫ (правило с 29.07.2026): полный замах труднее исполнить чисто,
    // и зона попадания по мячу сужается. Просьба Олега — «чтобы не 100 %
    // мячей замыкались». Кубика тут нет и не нужно: промахи рождаются из
    // физики подхода и из этой зоны, то есть из того, КАК игрок пришёл на мяч.
    const CL = A.claim;
    let hitZone = SY.contactRadius;
    if (CL && as.charge > CL.missFrom) {
      const cap = CONFIG.player.chargeOverCap || 1.3;
      const over = Math.min(1, (as.charge - CL.missFrom) / Math.max(0.01, cap - CL.missFrom));
      hitZone *= 1 - CL.missK * over;
    }
    const spMiss = this.strikePointWorld(as.styleName, _handA);
    const gapNow = spMiss ? this._strikeGap(spMiss, ball, dt) : Infinity;

    // ЗАЯВКА ЖДЁТ МЯЧ, А НЕ БЬЁТ ПО ПРОГНОЗУ (правило с 29.07.2026).
    // Прогноз встречи ошибается на десятую долю секунды — он симулирует бег
    // игрока на полной скорости, а тот, уже стоя на точке, никуда не бежит.
    // Замер (volley-rig → traceOne): игрок доходил до точки замаха ИДЕАЛЬНО
    // (0.72 → 0.02 м), но кадр удара назначался, когда мяч был ещё в 1.04 м, —
    // и честная проверка зазора отменяла удар. Человек при этом всё сделал
    // правильно, и отказ читается «игра меня не послушала».
    //
    // Поэтому замах по заявке, дойдя до кадра контакта и не достав мяч,
    // не умирает, а ЖДЁТ: мяч ещё сближается, ждать осталось кадры. Клип
    // при этом сам замедляется — его темп ведёт сервопривод по as.hitAt.
    // Ждать можно только пока мяч ИДЁТ К НАМ и недалеко: улетающий или
    // далёкий мяч — это промах, и он обязан остаться промахом.
    // …И ЖДАТЬ ОБЯЗАН НЕ ТОЛЬКО ЧЕЛОВЕК (правило с 31.07.2026). Фидбек Олега:
    // «ужасно играет на втором этаже в штрафной». Замер на 4 матчах
    // «Профессионала» (aerial-rig → contactStats): 244 замаха, попаданий 18,
    // то есть 93 % ЗАМАХОВ МИМО МЯЧА. И промах не случайный: из 226 промахов
    // 118 (52 %) — с мячом, который ещё СБЛИЖАЛСЯ с точкой удара и был ближе
    // 1.5 м. То есть компьютер не «не дотягивался», а бил ПО ПУСТОМУ МЕСТУ
    // за доли секунды до мяча — ровно тот дефект, который человеку починили
    // 29.07 этим самым ожиданием, а компьютеру починить забыли. Отсюда и
    // ощущение, что все верховые мячи достаются человеку: у него единственного
    // замах умеет ждать.
    const holdCap = as.claimed ? A.claim.lead : (as.aiVel ? A.ai.hold : 0);
    const holdGap = as.claimed ? A.claim.waitGap : A.ai.waitGap;
    if (holdCap > 0 && !passed && !timeout && wasClosing && !as.willMiss &&
        gapNow > hitZone && gapNow < holdGap && as.t < holdCap) {
      as.hitAt += dt;
      return;
    }

    if (as.willMiss || (spMiss && gapNow > hitZone)) {
      this.aerialStrike = null;
      this.kickCooldown = CONFIG.player.kickCooldown * 0.5; // отмашка ногой — пауза
      return;
    }

    // БОРЬБУ ВЫИГРЫВАЕТ ТОТ, КТО ПЕРВЫЙ НА МЯЧЕ (правило с 29.07.2026).
    // Фидбек Олега: «часто мой нападающий в менее выигрышной позиции забивает…
    // надо, чтобы замыкал передачу или выносил её тот, кто первый на мяче».
    // Раньше борьбы не было вовсе: замахи разных игроков живут независимо, и
    // мячом играл тот, чей кадр контакта пришёл раньше, — а порядок обхода в
    // Match идёт по командам, то есть у команды 0 было структурное преимущество.
    // Замер: 10 касаний из 83 делал игрок, к которому мяч был НЕ ближе всего;
    // в восьми из них ближе стоял соперник.
    if (this._aerialContestLost(ball, dt, spMiss)) {
      this.aerialStrike = null;
      this.kickCooldown = CONFIG.player.kickCooldown * 0.5;
      return;
    }

    this.finishAerial(as,ball);
  }

  finishAerial(as,ball) {
    const SY=CONFIG.player.aerial.sync, bp=ball.mesh.position;
    // Не передаём новому адресату команду на ещё один пас.
    const act=as.passKind && as.input?.[as.passKind];
    if(act && this._eatEdge[as.passKind]) {
      this._eatEdge[as.passKind]=false;
      const held=act.held;
      act.cancel();
      act.ordering=held;
    }
    if (this.team?.match.onDelivery?.(this, as.styleName === 'header') === false) {
      this.aerialStrike = null;
      return;
    }
    ball.seq = (ball.seq || 0) + 1;
    ball.strikeAge = 0;

    // Мяч встаёт РОВНО на бутсу/лоб: без этого он отлетал от точки в метре от
    // игрока и контакт не читался (фидбек Олега «по позициям»). Поправку делим
    // на две части: ВДОЛЬ полёта мяча (глазу не видно — мяч и так идёт по этой
    // линии, бюджет щедрый) и ПОПЕРЁК (скупой, иначе мяч заметно телепортится).
    // В паре проверен лоб в показанной позе. Мяч остаётся на траектории.
    const sp = !as.duel && !as.diving && !as.redirect && this.strikePointWorld(as.styleName, _handA);
    if (sp) {
      const dx = sp.x - bp.x;
      const dy = sp.y - bp.y;
      const dz = sp.z - bp.z;
      const vlen = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
      let ax = 0;
      let ay = 0;
      let az = 0;          // продольная часть поправки (щедрый лимит)
      let px = dx;
      let py = dy;
      let pz = dz;         // поперечная часть (скупой лимит)
      if (vlen > 0.5) {
        const ux = ball.vel.x / vlen;
        const uy = ball.vel.y / vlen;
        const uz = ball.vel.z / vlen;
        const along = dx * ux + dy * uy + dz * uz;
        const cl = Math.max(-SY.snapAlong, Math.min(SY.snapAlong, along));
        ax = ux * cl;
        ay = uy * cl;
        az = uz * cl;
        px = dx - ux * along;
        py = dy - uy * along;
        pz = dz - uz * along;
      }
      const pd = Math.hypot(px, py, pz);
      const pk = pd > 0.001 ? Math.min(1, SY.snap / pd) : 0;
      bp.x += ax + px * pk;
      bp.y = Math.max(CONFIG.ball.radius, bp.y + ay + py * pk);
      bp.z += az + pz * pk;
    }

    // Перенаправляем мяч в ворота из ТОЧКИ КОНТАКТА (одно касание). Скорость
    // приходящего мяча уже вложена в силу (oneTouchMomentum). AI использует
    // заранее посчитанный вектор, человек пересчитывает удар из текущей позиции.
    if (as.passKind) {
      // ПАС В КАСАНИЕ. Прицел берётся тем же решателем, что у обычного паса,
      // а цена платится ТОЧНОСТЬЮ, не силой: «точность паса в касание снижена,
      // несмотря на возросшую отзывчивость» (EA FC 26). Скорость мяча не режем
      // вовсе — быстрота и есть награда, ради которой в касание и играют
      const r = this.solveFirstTimePass(as, ball);
      ball.vel.copy(r.vel);
      if (r.pass) this.team.commitPass(r.pass,this,true);
      ball.spin = 0;
    } else if (as.aiVel) {
      ball.vel.copy(as.aiVel);
      if (as.pass) this.team.commitPass(as.pass,this,true);
      ball.spin = as.aiSpin || 0;
      if (as.shot) this.recordShot();
    } else {
      const r = this.shoot(as.charge, as.input, ball, as.gesture,
        {
          aerial: true,
          dive: false,
          compute: true,
          aim: as.duel?.aim,
          trick: as.styleName === 'bicycle' || as.styleName === 'scissor',
        });
      ball.aimHeld = heldAim(as.input);
      // Мяч отскочил назад, а кнопку ещё держат: второй замах ждёт нового нажатия.
      this.shotSpent = as.input.shot.held;
      ball.vel.copy(r.vel);
      ball.spin = r.spin;
      this.recordShot();
    }
    if(as.duel) {
      const {incoming,deflect}=as.duel;
      ball.vel.lerp(incoming,deflect);
    }
    if (this.steps?.volley?.strike===as) this.steps.volley.finish(ball);
    if (this.steps?.header?.strike===as) this.steps.header.finish(this,ball);
    const sound=as.styleName==='header' ? 'head' : as.passKind || as.pass ? 'pass' : 'kick';
    ballKick(ball.vel.length() / CONFIG.audio.field.kickRef,sound);
    ball.afterTouch = CONFIG.ball.afterTouchTime;
    // Проводка идёт своим резким темпом: замах мог тянуться под медленный мяч,
    // но НОГА ПОСЛЕ УДАРА всегда допрямляется быстро — иначе конец клипа
    // доигрывался в слоу-мо и съедал темп эпизода
    if (this.oneShot && this.currentName === as.clipName) {
      this.oneShot.timeScale = SY.followRate;
      this.hitStop(as.charge != null ? as.charge : 1);
    }
    // КОРПУС В ЗАМЫКАНИИ ставится не здесь, а в `_leanForAerial` на старте
    // замаха: огибающая ведёт корпус по фазе клипа К КАДРУ КОНТАКТА, а этот
    // кадр — ровно тот, в котором мы сейчас находимся. Ставить цель тут значит
    // начинать класть корпус после удара (замер: 0.00 от заказанного).
    this.lastStrikeStyle = as.styleName;
    this.kickCooldown = CONFIG.player.kickCooldown;
    this.ownEpisodeT = 0;
    this.aerialStrike = null;
    return true;
  }

  // НОГИ ПОД ЗАМЫКАНИЕ: ДОБЕГАЕМ ДО ТОЧКИ КОНТАКТА И НЕ ВКАПЫВАЕМСЯ.
  //
  // Раньше вплотную к точке движение обнулялось: `{ x: 0, z: 0 }`. Замер по
  // живой игре: скорость падала с 9.17 до 0.85 м/с за 0.117 с — торможение
  // 67 м/с², семь g. Игрок замирал столбом и ждал мяч, и глаз считывал это
  // как остановку МЯЧА («бьёт по внезапно остановившемуся мячу в воздухе»).
  //
  // Замыкание — встреча НА ХОДУ. Точка удара не столб, а линия, через которую
  // надо пробежать: подойдя вплотную, ноги переходят на ДОБОР курса (мягкое
  // подруливание вдоль прежнего разбега), а не на стоп.
  //
  // Метод общий для человека и AI (правка 29.07.2026). До неё «добор» знала
  // только человеческая ветка, а компьютер в замахе честно вставал столбом
  // (`updateFieldPlayer` обнулял движение внутри strikeHoldRadius) — то есть
  // ровно те 22 фигуры, на которые Олег и смотрит со стороны.
  // ТЕМП ПОДХОДА СЧИТАЕТСЯ ОТ ОСТАВШЕГОСЯ ВРЕМЕНИ (правило с 29.07.2026).
  // tLeft — сколько секунд до встречи с мячом; null — время неизвестно, бежим
  // как раньше, на полной.
  //
  // Без этого игрок ПРОСКАКИВАЛ точку встречи. Замер (tools/volley-rig.js →
  // traceOne): стоя в 0.68 м от точки прилёта и имея 0.77 с в запасе, он
  // разгонялся до 7.3 м/с, пролетал точку и в кадре контакта оказывался в
  // 0.78 м от неё — зазор бутса/мяч 1.45 м при пороге 0.40, то есть промах.
  // Бежать на полной, когда времени вагон, незачем: приходим ровно к мячу.
  strikeApproach(tx, tz, tLeft = null) {
    const APP = CONFIG.player.approach;
    const C = CONFIG.player.aerial.claim;
    const pos = this.group.position;
    const dax = tx - pos.x;
    const daz = tz - pos.z;
    const da = Math.hypot(dax, daz);
    // ТЕМП: сколько от максимальной скорости нужно, чтобы прийти ровно к мячу.
    // Времени в обрез (или оно неизвестно) — бежим на полной, как раньше;
    // запас есть — идём медленнее и НЕ ПРОСКАКИВАЕМ точку. Нижнего предела
    // здесь нет намеренно: игрок, уже стоящий на точке, обязан на ней и
    // остаться. Для AI это ничего не меняет — он приходит издалека, ему нужно
    // 8–9 м/с при потолке 6.8, то есть k = 1 (проверено contactStats).
    let k = 1;
    if (C && tLeft != null && tLeft > 1e-3) {
      const need = (da / tLeft) * C.paceLead;
      const cap = this._runSpeedCap() || CONFIG.player.speed;
      k = Math.min(1, need / cap);
    }
    if (da > APP.strikeHoldRadius) return { x: (dax / da) * k, z: (daz / da) * k };
    const runLen = Math.hypot(this.vel.x, this.vel.z);
    if (runLen <= 0.6) return { x: 0, z: 0 };  // и правда стояли — стоим дальше
    const keep = APP.strikeGlide;   // доля прежнего курса, которую держим
    const ux = this.vel.x / runLen;
    const uz = this.vel.z / runLen;
    const gx = ux * keep + (da > 0.01 ? (dax / da) * (1 - keep) : 0);
    const gz = uz * keep + (da > 0.01 ? (daz / da) * (1 - keep) : 0);
    const gl = Math.hypot(gx, gz) || 1;
    // Добор курса тоже подчиняется темпу: без этого игрок, дошедший до точки
    // раньше мяча, разгонялся ВНУТРИ радиуса удержания до 7 м/с и улетал.
    // Замер: до правки зазор бутса/мяч 0.70 м при пороге 0.40 — промах.
    return { x: (gx / gl) * k, z: (gz / gl) * k };
  }

  // ВСТРЕЧАЕМ МЯЧ НА ХОДУ, А НЕ ЖДЁМ ЕГО НА ТОЧКЕ (правило с 29.07.2026).
  //
  // Просьба Олега: «нападающий добегает до летящего мяча и наносит по нему
  // удар, а не стоит уже в точке и ждёт, пока он к нему прилетит». Замер на
  // 8 матчах: 43 замыкания из 83 (52 %) исполнялись на скорости ниже 3 м/с,
  // то есть по определению самой игры — «стоя» (aerial.standSpeed), и такой
  // удар вдобавок слабее и шумнее.
  //
  // Причина не в ногах, а в ПЛАНИРОВАНИИ: адресат бежал к точке прилёта на
  // полной, приезжал туда за секунду до мяча и тормозил. Лечится СТОЯНКОЙ:
  // пока времени вагон, целимся не в саму точку, а в отступ от неё по своему
  // же курсу подхода, и отступ тает вместе с оставшимся временем. К мячу
  // игрок приходит ровно вовремя и на ходу — это и есть «тайминг забега».
  //
  // Возвращает точку, в которую надо бежать (объект-однодневка не создаём —
  // пишем в переданный приёмник).
  meetPoint(out, tx, tz, tLeft) {
    const S = CONFIG.player.aerial.stage;
    const pos = this.group.position;
    out.x = tx;
    out.z = tz;
    if (!S || !S.enabled || !(tLeft > 0)) return out;
    const dx = tx - pos.x;
    const dz = tz - pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 1e-3) return out;
    const run = this._runSpeedCap();
    // Сколько метров я успею пройти за оставшееся время, с запасом на разгон
    const canDo = run * tLeft * S.lead;
    if (canDo >= d) return out;          // не успеваю — бегу прямо в точку
    const hold = Math.min(S.maxHold, d - canDo);
    out.x = tx - (dx / d) * hold;
    out.z = tz - (dz / d) * hold;
    return out;
  }

  // Насколько бутса/лоб РАЗМИНУЛИСЬ с мячом за этот кадр — расстояние в точке
  // наибольшего сближения, а не в момент опроса. За кадр мяч на 20 м/с проходит
  // 0.33 м, поэтому мгновенный замер честного касания промахивается на треть
  // метра, и порог приходится держать нереально широким. Приём тот же, что у
  // вратаря (`sweptContact`), только в трёх измерениях: точка удара летит вместе
  // с игроком, мяч — со своей скоростью, минимум ищем по относительному ходу.
  _strikeGap(sp, ball, dt) {
    const bp = ball.mesh.position;
    const rx = bp.x - sp.x;
    const ry = bp.y - sp.y;
    const rz = bp.z - sp.z;
    const vx = ball.vel.x - this.vel.x;
    const vy = ball.vel.y;
    const vz = ball.vel.z - this.vel.z;
    const vv = vx * vx + vy * vy + vz * vz;
    if (vv < 1e-6) return Math.hypot(rx, ry, rz);
    // Окно — кадр в обе стороны: контакт мог случиться и чуть раньше опроса
    let t = -(rx * vx + ry * vy + rz * vz) / vv;
    if (t > dt) t = dt;
    else if (t < -dt) t = -dt;
    return Math.hypot(rx + vx * t, ry + vy * t, rz + vz * t);
  }

  // Проиграна ли борьба за верховой мяч: чей-то замах достаёт мяч БЛИЖЕ моего.
  // Уступивший доигрывает замах вхолостую — это и есть «выпрыгнули вдвоём,
  // сыграл тот, кто успел». Порог `contest.edge` обязателен: без него два
  // одинаково близких игрока уступали бы друг другу по шуму последнего знака.
  _aerialContestLost(ball, dt, myPoint) {
    const C = CONFIG.player.aerial.contest;
    if (!C || !C.enabled || !myPoint || !this.team || !this.team.match) return false;
    const mine = this._strikeGap(myPoint, ball, dt);
    for (const o of this.team.match.allPlayers) {
      if (o === this || !o.aerialStrike || o.downT > 0) continue;
      const sp = o.strikePointWorld(o.aerialStrike.styleName, _rivalPt);
      if (!sp) continue;
      const d = o._strikeGap(sp, ball, dt);
      // Уступаем только тому, кто мяч РЕАЛЬНО достаёт: соперник, который ближе
      // меня, но всё равно мимо, борьбу не выигрывает — мяч тогда не играет
      // никто, и это уже не «первый на мяче», а дыра в эпизоде
      if (d + C.edge < mine && d <= CONFIG.player.aerial.sync.contactRadius) return true;
    }
    return false;
  }

  // Бросок корпусом к мячу (удар в падении, просьба Олега 18.07.2026):
  // рывок ~2 м + вытянутый корпус (ласточка). Контакт случится — или нет —
  // в обычном цикле замыкания; после броска игрок лежит dive.recover сек.
  // Реалистичная зона: reach + бросок, никаких «полётов на 10 метров»
  startDive(dx, dz, contactY = 1.0) {
    const DV = CONFIG.player.aerial.dive;
    const SY = CONFIG.player.aerial.sync;
    this.diveT = DV.time;
    this.diveDur = DV.time;
    this.diveSpeed = DV.lunge;
    this.diveRecover = DV.recover;
    this.diveTilt = DV.tiltMax;  // клипы kick/header стоячие — падение рисуем сами
    // Ласточка сама поднимает фигуру от газона (пивот в тазе), и дуга выпрыга
    // под замыкание сложилась бы с этим подъёмом — гасим её
    this.jumpT = 0;
    this.jumpHeight = null;
    this.group.position.y = 0;
    this._fallPhase = null;
    this._diveLiftEnd = 0;
    this.diveDir = { x: dx, z: dz };
    this.vel.x = dx * DV.lunge;
    this.vel.z = dz * DV.lunge;
    this.rot = Math.atan2(dx, dz); // корпус — в сторону броска
    // ТЕМП ПОДГОНЯЕТСЯ ПОД ДЛИНУ ПОЛЁТА — иначе ныряющий кивок не успевает
    // ФИЗИЧЕСКИ. Раньше клип запускался с 0.05 на темпе 1.0, а кадр контакта у
    // `header` стоит на 0.967 при полёте 0.38 с: к приземлению клип доходил
    // только до 0.43 с, то есть лоб встречал мяч уже лёжа. Ставим кадр
    // контакта на `clipHitAt` долю полёта — та же механика, что у замыкания и
    // у вратарского броска, только без сервопривода: ласточка мгновенна.
    const clip = contactY >= DV.headerY ? 'header' : 'kick';
    const hit = CONFIG.player.anim.contact[clip];
    const want = Math.max(1 / 60, DV.time * DV.clipHitAt);
    let from = 0.05;
    let rate = 1;
    if (hit != null) {
      rate = (hit - from) / want;
      if (rate > SY.rateMax) { rate = SY.rateMax; from = Math.max(0, hit - want * rate); }
      else if (rate < SY.rateMin) rate = SY.rateMin;
    }
    this.playOneShot(clip, rate, from, CONFIG.player.anim.clipEnd[clip] || null);
  }

  // Бросок ВРАТАРЯ (ресёрч 16). Отличается от полевой «ласточки» тем, что
  // длительность, скорость и время подъёма берутся из CONFIG.ai.keeper, а на
  // верховой мяч кипер ещё и выпрыгивает: верхняя точка дуги ставится ровно
  // на миг встречи с мячом (та же механика, что у замыкания головой).
  // dirZ — вдоль линии ворот, dirX — вперёд/назад (обычно 0).
  startKeeperDive(dx, dz, opts = {}) {
    const K = CONFIG.ai.keeper;
    const dur = opts.dur || K.diveTime;
    this.diveT = dur;
    this.diveDur = dur;
    this.diveSpeed = opts.speed || K.diveSpeed;
    this.diveRecover = opts.recover != null ? opts.recover : K.recover;
    // Клип gk_dive самодостаточен: сам кладёт вратаря и сам поднимает.
    // Наш наклон поверх него топил фигуру под газон (см. _updateAnim)
    this.diveTilt = opts.tilt != null ? opts.tilt : K.diveTilt;
    const l = Math.hypot(dx, dz) || 1;
    this.diveDir = { x: dx / l, z: dz / l };
    this.vel.x = this.diveDir.x * this.diveSpeed;
    this.vel.z = this.diveDir.z * this.diveSpeed;
    this.diveFace = opts.face ?? this.rot;
    if (opts.lift > 0.05) this.startJump(Math.max(0.06, opts.liftIn || 0.14), opts.lift);

    // КЛИП ВЫБИРАЕТСЯ ПО СТОРОНЕ БРОСКА (правило с 28.07.2026). В модели лежал
    // ровно один бросок — влево, — и он играл на оба направления: половина
    // сейвов шла телом ПРОТИВ движения. Сторону считаем не по знаку dz (он в
    // мировых осях, а команды играют в разные ворота), а честно: проекцию
    // направления броска на вектор «вправо» самого вратаря.
    //
    // Форма выражения взята ОДИН В ОДИН из updateLoco (`side = fx·vz − fz·vx`),
    // и это не косметика: там она уже проверена — по ней выбирается приставной
    // шаг влево/вправо. Свой вывод «right = (cos rot, −sin rot)» я написал
    // зеркально и получил бросок влево на клипе вправо; правильный вектор
    // right = forward × up = (−fz, 0, fx) при forward = (sin rot, 0, cos rot).
    // У бокового броска есть реальная цель. Верх и низ требуют разной
    // траектории плечевого пояса, исходный клип оставлен для блока ногами.
    if (!opts.clip && this.steps?.keeper && this.team?.match) {
      this.endOneShot(0);
      this.steps.kick = null;
      this.poseBlend?.reset();
      this.steps.keeper.beginDive(this);
      return;
    }
    let name = opts.clip || null;
    if (!name) {
      const fx = Math.sin(this.diveFace);
      const fz = Math.cos(this.diveFace);
      const toRight = fx * this.diveDir.z - fz * this.diveDir.x;
      name = toRight > 0 ? 'gk_dive_r' : 'gk_dive';
    }
    // Темп подгоняется ПОД ФИЗИКУ, а не берётся числом: клипы разной длины
    // (gk_dive 2.07 с, gk_dive_r 3.27 с), и общий множитель растянул бы один
    // из них вдвое.
    //
    // Якорь — МОМЕНТ КАСАНИЯ ГАЗОНА, а не общая длина. Замер обоих клипов:
    // таз приходит вниз ровно на половине длины у каждого. Если растягивать
    // клип на «полёт + подъём», к концу полёта фигура успевает пройти лишь 40 %
    // клипа — то есть максимум растяжки наступает уже ПОСЛЕ того, как руки
    // должны встретить мяч, и на кадре сейва вратарь ещё в подседе.
    const act = this.actions[name];
    const DV = CONFIG.player.aerial.dive;
    const clipDur = act ? act.getClip().duration : 2.067;
    const start = clipDur * DV.clipStart;
    const rate = (clipDur * DV.clipGround - start) / Math.max(0.12, dur);
    this.playOneShot(name, opts.clipRate || rate, start);
  }

  // Снос идёт через потерю опоры, перекат, отдых и подъём.
  // Сначала мяч отрывается от ноги. Одинаково для человека, ИИ и
  // отложенного свистка. Сведения о последнем касании остаются у матча.
  startFall(dur, hit={}) {
    const F=CONFIG.player.fall, m=this.team?.match;
    const side=hit.side<0 && this.actions.trip_other ? -1 : 1;
    const clip=side<0?'_other':'';
    const timing=fallTimes(dur??CONFIG.player.tackle.victimDown,hit,this.actions.getup?.getClip().duration || 1.7);
    this.fall={...timing,age:0,rot:this.rot,side,clip,rough:!!hit.rough,power:hit.power??.63};
    this.fall.stance=this._hips?.position.clone();
    this.downT=this.downDur=timing.duration;
    this.downTiltAmp=0;
    this.slideRecover=this._gotUp=false;
    this._fallPhase='drop';
    // Обещанный прыжок отменяем. Если ноги уже оторвались от газона,
    // завершаем текущую дугу без резкого обрыва высоты.
    if(this.jumpT>0 && this.jumpAge<=this.jumpDelay) {
      this.jumpT=0;
      this.jumpHeight=null;
    }
    this.tackleT=this.diveT=this.trapCushion=this._hitStopT=0;
    this._leanT=this._leanP=this._leanR=this._leanW=this._leanA=0;
    this._leanWant=null;
    this.tackleDir=this.slideFinish=this.airPose=null;
    this.feint=this.brace=this.challenge=this.gesture=null;
    this._faceLockT=0;
    this.hasBall=this.keptTouch=this.controlling=this.isToucher=false;
    this.chargeRun=this.strikeContactLock=false;
    this.pendingStrike=this.aerialStrike=null;
    this.touchCd=this.ownEpisodeT=0;
    this.dribbleDir=null;
    this.cancelBallApproach();
    if(this.ai) {
      this.ai.feint=this.ai.dribDir=this.ai.intent=null;
      this.ai.onBall=this.ai.jockey=false;
    }
    if(m?.toucher===this)m.toucher=null;
    if(this.team?.receiver===this) {
      this.team.receiver=this.team.receiveTarget=null;
      this.team.receiveTimer=0;
    }
    this.steps?.reset();
    this.playOneShot('trip'+clip,F.dropRate,0,null,F.entry);
  }

  // ПОДЪЁМ ФИГУРЫ ОТ ГАЗОНА В ЛАСТОЧКЕ.
  //
  // `group.rotation.x` вращает фигуру вокруг НАЧАЛА ГРУППЫ, а оно лежит на
  // газоне у стоп. Настоящий бросок идёт вокруг ТАЗА, и стопы при этом
  // отрываются. Разница не косметическая: замер до правки (tools/aerial-rig.js
  // → diveTrace) дал фигуру под газоном 76 кадров подряд, глубже всего на
  // 0.86 м — это и есть «закопанный в землю» из фидбека.
  //
  // Считается в лоб: чтобы таз оказался на высоте hip, группу надо поднять на
  // hip − pivot·cos(tilt) (после поворота таз сам опустился до pivot·cos).
  //
  // ЦЕЛЕВАЯ ВЫСОТА ТАЗА В ПОЛЁТЕ — НЕ ВЫСОТА ЛЁЖКИ, и это условие корректности,
  // а не вкус. Первая редакция вела таз к 0.28 м прямо за время полёта, и к
  // моменту, когда корпус доходил до горизонтали, вынесенная вперёд нога
  // оказывалась на метр НИЖЕ таза — то есть под газоном (замер: −0.98 м). В
  // полёте игрок ЛЕТИТ: таз держится почти на своей высоте, а вниз тело идёт
  // уже на приземлении, и опускает его не эта формула, а гаснущая поправка.
  _diveLift(tilt, u) {
    const DV = CONFIG.player.aerial.dive;
    const pivot = this._standHipY || DV.pivotY;
    // Таз идёт от стойки к высоте полёта, а по дороге его подбрасывает толчок
    const hip = pivot + (DV.flyY - pivot) * u + Math.sin(Math.PI * u) * DV.hop;
    return hip - pivot * Math.cos(tilt);
  }

  // Ведение цепочки падения. Вызывается из _updateAnim, пока downT > 0.
  // Возвращает остаток РУЧНОГО силуэта { tilt, lift }: у сбитого игрока он
  // нулевой (весь силуэт даёт клип), у приземляющейся ласточки — гаснущий.
  _updateFall(dt) {
    const F = CONFIG.player.fall;
    const DV = CONFIG.player.aerial.dive;
    // ПРИЗЕМЛЕНИЕ ЛАСТОЧКИ. Ручной наклон и лежачий клип меняются местами по
    // ОДНОЙ огибающей: пока наклон уходит с 80° в ноль, клип `fallen` кладёт
    // фигуру теми же 80° в костях — тело всё это время остаётся горизонтальным.
    // Разъехаться половинам нельзя: обгонит наклон — фигура встанет и снова
    // ляжет, обгонит клип — уйдёт под газон (ровно прежний брак).
    //
    // Заодно корпус доворачивается на 90°: `fallen` кладёт тело вдоль своей
    // оси X (замер по риггу: голова на −0.54 по x, носки на +0.74), а ласточка
    // летит вдоль взгляда. Доворот превращает это расхождение в естественный
    // перекат на плечо вместо «перекручивания» поперёк полёта.
    if (this._fallPhase === 'land') {
      this._landT -= dt;
      const u = 1 - Math.max(0, this._landT) / DV.land;
      const w = 1 - _smooth01(u);
      const amp = this.downTiltAmp != null ? this.downTiltAmp : DV.tiltMax;
      this.rot = this._rollFrom + DV.roll * _smooth01(u);
      // Пишем в группу СРАЗУ: слой движения выставляет rotation.y ДО вызова
      // _updateAnim, и без этой строки перекат отставал бы на кадр
      this.group.rotation.y = this.rot;
      if (this._landT <= 0) {
        this._fallPhase = 'down';
        return _fallSil;
      }
      _fallSil.tilt = amp * w;
      // Подъём НЕ пересчитывается по формуле полёта, а гаснет от последнего её
      // значения. Пересчитывать нельзя: в костях уже блендится `fallen` (таз
      // 0.22), и формула, считающая таз стоячим, вычла бы лишние полметра и
      // снова утопила фигуру (замер первой редакции: −1.08 м на приземлении).
      _fallSil.lift = this._diveLiftEnd * w;
      return _fallSil;
    }
    _fallSil.tilt = 0;
    _fallSil.lift = 0;
    if(this.fall) {
      const f=this.fall;
      const was=f.age;
      f.age=this.downDur-this.downT;
      if(was<F.dropGround && f.age>=F.dropGround) {
        shoulderSound(.39+.59*f.power,this.group.position);
        turfBrush(.38+.37*f.power,true,this.group.position);
      }
      if(this._fallPhase==='drop') {
        if(f.age>=f.roll) {
          this._fallPhase='down';
          this.playOneShot('fallen'+f.clip,1,0,null,F.blend);
        } else if(this.oneShot && f.age>=F.dropGround) this.oneShot.timeScale=f.rollRate;
      } else if(this._fallPhase==='down') {
        if(this.downT<=f.rise) {
          this._fallPhase='rise';
          this.playOneShot('getup'+f.clip,f.riseRate,0,null,blendTime('getup'));
        } else if(!this.oneShot) this.playOneShot('fallen'+f.clip,1,0,null,F.blend);
      }
      return _fallSil;
    }
    if (this._fallPhase === 'down') {
      // Здесь остался только подъём после ласточки. Клипы одноразовые,
      // чтобы смена расстановки не оставляла вечно играющую позу.
      if (!this.oneShot || this.currentName !== 'fallen') {
        this.playOneShot('fallen', 1, 0, null, blendTime('fall'));
      }
      // Встаём НЕ по таймеру, а так, чтобы подъём успел доиграть целиком
      const rise = (this.actions.getup ? this.actions.getup.getClip().duration : 1.7)
        / F.getupRate;
      if (this.downT <= rise) {
        this._fallPhase = 'rise';
        this.playOneShot('getup', F.getupRate, 0, null, blendTime('getup'));
      }
    }
    return _fallSil;
  }

  // ЗАВЕРШЕНИЕ В ПАДЕНИИ: догоняю передачу, ногой уже не достаю — иду в слайд
  // и пробую дотянуться. Возвращает true, если бросок начат.
  //
  // Условия узкие нарочно, иначе игрок будет падать по всему полю: мяч НИЗКО,
  // он в «полосе недотяга» (дальше зоны ноги, но ближе вытянутой ноги в слайде),
  // мы РЯДОМ С ЧУЖИМИ ВОРОТАМИ и бежим на мяч, а не стоим. Достанет или нет —
  // решает та же проверка ноги, что и в обычном подкате: гарантий нет.
  trySlideFinish(ball) {
    const F = CONFIG.player.slideFinish;
    const TK = CONFIG.player.tackle;
    if (!F.enabled || !this.team) return false;
    if (this.tackleCd > 0 || this.tackleT > 0 || this.downT > 0 ||
        this.diveT > 0 || this.kickCooldown > 0 || this.slideRecover) return false;
    if (this._slideCd > 0) return false;
    const pos = this.group.position;
    const bp = ball.mesh.position;
    if (bp.y > F.ballMaxY) return false;
    const d = Math.hypot(bp.x - pos.x, bp.z - pos.z);
    // Полоса недотяга: ногой стоя уже не дотянуться, а вытянутой в слайде — ещё да
    if (d < F.fromDist || d > F.toDist) return false;
    // Только у чужих ворот: падать в подкат в центре поля незачем
    const gx = this.team.attackGoalX;
    if (Math.hypot(gx - pos.x, pos.z) > F.goalRange) return false;
    // И только НА ХОДУ к мячу: стоя в падение не бросаются
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (sp < F.minSpeed) return false;
    const toB = { x: (bp.x - pos.x) / d, z: (bp.z - pos.z) / d };
    if ((this.vel.x * toB.x + this.vel.z * toB.z) / sp < F.closingCos) return false;
    // Прицел — в ворота из точки мяча
    const ax = gx - bp.x;
    const az = -bp.z;
    const al = Math.hypot(ax, az) || 1;
    this._slideCd = F.cooldown;
    this.startTackle(toB.x, toB.z, { dir: { x: ax / al, z: az / al } });
    return true;
  }

  // ===== Подкат (ресёрч 09/12/13: ○ в PES 5/6 — high risk / high reward) =====

  // Вход человека: кнопка ПОДКАТА в обороне. Срабатывает ТОЛЬКО когда мячом
  // реально владеет соперник рядом (как ○ в PES: отбор — оборонительное
  // действие, а не «падение в никуда»). Если мяч наш, летит между своими
  // (пас/навес с ходу) или отпущен на спринте — возвращаем false, и кнопка
  // остаётся навесом (фидбек Олега 21.07: подкат перебивал навес с ходу).
  // Направление — стик, без стика целим в соперника-владельца (грубый подкат
  // сзади возможен). true = подкат пошёл.
  tryTackle(ball, aimDir) {
    const m = this.team && this.team.match;
    if (this.tackleCd > 0 || this.tackleT > 0 || this.downT > 0 ||
        this.diveT > 0 || this.kickCooldown > 0) return false;
    if (!m || m.state === 'restart') return false; // мёртвый мяч — свисток бы не дал
    if (this.isToucher === true) return false;      // мяч у меня — это навес/удар
    // Владение считаем по команде, а не по мгновенному касанию: пас в полёте
    // (toucher = null) всё ещё «наш мяч», подкат тут не нужен
    if (m.possession === this.team) return false;
    const owner = m.toucher;
    if (!owner || owner.team === this.team) return false; // никто/свой владеет — не отбор
    const TK = CONFIG.player.tackle;
    const pos = this.group.position;
    const op = owner.group.position;
    // Соперник-владелец должен быть в досягаемости слайда — но дистанцию мерим
    // С УЧЁТОМ СБЛИЖЕНИЯ: прущий на меня форвард за время слайда сам приедет.
    // Раньше самый естественный подкат (шаг навстречу) движок отказывался
    // исполнять с 4.5 м, хотя сближение было 9 м/с (замер 24.07)
    const relX = op.x - pos.x;
    const relZ = op.z - pos.z;
    const d0 = Math.hypot(relX, relZ) || 1;
    const closing = Math.max(0,
      ((this.vel.x - owner.vel.x) * relX + (this.vel.z - owner.vel.z) * relZ) / d0);
    if (d0 - closing * TK.reachClosing > TK.reachOwner) return false;

    // Прицел: стик, иначе — В МЯЧ с упреждением на приход НОГИ (раньше целились
    // в корпус соперника: слайд шёл в человека — фол или мимо мяча)
    let dx;
    let dz;
    if (aimDir) {
      dx = aimDir.x;
      dz = aimDir.z;
    } else {
      const aim = this.tackleAim(ball);
      dx = aim.x;
      dz = aim.z;
    }
    if (Math.hypot(dx, dz) < 0.01) {
      dx = this.facing.x;
      dz = this.facing.z;
    }
    this.startTackle(dx, dz);
    return true;
  }

  // Достанет ли слайд мяч вообще: путь корпуса до точки прицела (минус вынос
  // ноги) против того, сколько корпус проедет за активную фазу скольжения.
  // Нужно, чтобы AI шёл в подкат, когда есть РЕАЛЬНЫЙ шанс, а не по таймеру.
  tackleReachable(ball) {
    const TK = CONFIG.player.tackle;
    const aim = this.tackleAim(ball);
    const need = Math.max(0, Math.hypot(aim.x, aim.z) - TK.legAhead - TK.legReach);
    const run = Math.hypot(this.vel.x, this.vel.z);
    const sld = Math.min(TK.speedMax, Math.max(TK.speedMin, run * TK.runBoost));
    const avg = (sld + TK.speedEnd) / 2; // слайд затухает по ходу
    return need <= avg * TK.time * TK.activeTo;
  }

  // Куда вести слайд: точка, где окажется МЯЧ к приходу вытянутой ноги.
  // Итерация из трёх шагов — время долёта зависит от дистанции, а дистанция
  // от времени. Вынос ноги (legAhead) укорачивает нужный путь корпуса.
  tackleAim(ball) {
    const TK = CONFIG.player.tackle;
    const pos = this.group.position;
    const bp = ball.mesh.position;
    const run = Math.hypot(this.vel.x, this.vel.z);
    const sld = Math.min(TK.speedMax, Math.max(TK.speedMin, run * TK.runBoost));
    let t = 0;
    for (let i = 0; i < 3; i++) {
      const tx = bp.x + ball.vel.x * t;
      const tz = bp.z + ball.vel.z * t;
      const d = Math.max(0, Math.hypot(tx - pos.x, tz - pos.z) - TK.legAhead);
      t = Math.min(TK.aimLeadMax, d / Math.max(sld, 1));
    }
    return {
      x: bp.x + ball.vel.x * t - pos.x,
      z: bp.z + ball.vel.z * t - pos.z,
      t,
    };
  }

  startTackle(dx, dz, finish=null) {
    const TK = CONFIG.player.tackle;
    const dl = Math.hypot(dx, dz) || 1;
    this.tackleT = TK.time;
    this.tackleDir = { x: dx / dl, z: dz / dl };
    this.slideFinish = finish;
    this.tackleHit = false;
    this.tacklePlay = null;
    this.tackleFoul = false;
    this.tackleCd = TK.cooldown;
    this._tackleVictim = null;
    // Инерция: слайд с разгона летит дальше, с места — короткий (дух PES)
    const run = Math.hypot(this.vel.x, this.vel.z);
    this.tackleSpeed = Math.min(TK.speedMax, Math.max(TK.speedMin, run * TK.runBoost));
    this.slideRecover = false;
    this.rot = Math.atan2(dx, dz); // корпус — по слайду
    this.vel.x = this.tackleDir.x * this.tackleSpeed;
    this.vel.z = this.tackleDir.z * this.tackleSpeed;
    this.pendingStrike = null;
    this.strikeContactLock = false;
    this.cancelBallApproach();
    // Начинаем с выпада: нога уже впереди, таз только садится. Дальше клип
    // ведёт сам слайд, поэтому к касанию подошва успевает лечь на газон.
    this.playOneShot('tackle', 1, TK.clipStart, null, blendTime('slide'));
  }

  paceTackle(dt) {
    const TK = CONFIG.player.tackle, clip = this.oneShot;
    if (!(dt > 0) || clip?.getClip().name !== 'tackle') return;
    const t = TK.time - this.tackleT, lerp = THREE.MathUtils.lerp;
    const want = t < TK.entry ? lerp(TK.clipStart, TK.sweepFrom, t / TK.entry)
      : lerp(TK.sweepFrom, TK.sweepTo, (t - TK.entry) / (TK.time - TK.entry));
    clip.timeScale = Math.max(0, (want - clip.time) / dt);
  }

  // Скольжение: контакт ноги с мячом выбивает его в 50/50 (владение НЕ
  // телепортируется — принцип PES), контакт корпусом без выбитого мяча —
  // грубый снос: жертва падает, сам потом лежишь дольше всех. Сзади мяч
  // экранирован телом — чисто сыграть можно, только если он заметно сбоку.
  // Вызывается раз в кадр (человек — из update, AI — из fieldplayer)
  updateTackle(dt, ball) {
    if (this.tackleT <= 0) return false;
    const TK = CONFIG.player.tackle;
    this.tackleT -= dt;
    this.paceTackle(dt);

    const pos = this.group.position;
    const bp = ball.mesh.position;

    // Активное окно ног (GFootball: кадры 5–28 слайда): в самом начале
    // и на затухании ни отбора, ни сноса нет — только средняя фаза
    const prog = 1 - Math.max(0, this.tackleT) / TK.time;
    const m=this.team?.match;
    // При преимуществе виновник уже не может выбить мяч тем же подкатом.
    const active = m?.state === 'play' && !this.tackleFoul && prog >= TK.activeFrom && prog <= TK.activeTo;

    // Выбивание: отскок с разбросом — подбор 50/50, владение не телепортируется
    const knock = () => {
      const spd = Math.hypot(this.vel.x, this.vel.z);
      const a = ((matchRandom.next() * 2 - 1) * TK.knockSpread * Math.PI) / 180;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      return this.sendBall(ball,
        {
          x: this.tackleDir.x * ca - this.tackleDir.z * sa,
          z: this.tackleDir.x * sa + this.tackleDir.z * ca,
        },
        TK.knockBase + spd * TK.knockRun,
        TK.knockLift * (0.5 + matchRandom.next()),
      );
    };

    const dBall = Math.hypot(bp.x - pos.x, bp.z - pos.z);

    // Достала ли МЯЧ вытянутая нога. Точка ноги — из скелета (кадр подметания),
    // фолбэк на капсуле — вынос legAhead по курсу слайда. Раньше мерили от
    // ЦЕНТРА игрока (1.35 м): мяч «выбивался», когда нога была в полуметре от
    // него, и подкат читался как удар по воздуху (замер 24.07)
    const legHit = () => {
      if (!active || bp.y >= TK.ballMaxY) return false;
      if (dBall > TK.ballReach + TK.legAhead) return false; // грубый предфильтр
      const reach=this.slideFinish ? CONFIG.player.slideFinish.reach : TK.legReach;
      const lp = this.strikePointWorld('tackle', _handB);
      if (lp) return Math.hypot(bp.x - lp.x, bp.y - lp.y, bp.z - lp.z) < reach;
      const d = this.tackleDir || { x: this.facing.x, z: this.facing.z };
      return Math.hypot(bp.x - (pos.x + d.x * TK.legAhead),
        bp.z - (pos.z + d.z * TK.legAhead)) < reach;
    };

    const atBoot=!this.tackleHit && legHit();
    const contact=active && !this._tackleVictim
      ? slideContact(pos,this.tackleDir,m.otherTeam(this.team).players,atBoot ? bp : null) : null;
    const canPlay=atBoot && !contact?.blocked;

    // Вытянутая нога достаёт мяч — выбить
    // ЗАВЕРШЕНИЕ В ПАДЕНИИ. Тот же слайд, но нога не ВЫБИВАЕТ мяч, а бьёт по
    // воротам. Фидбек Олега: «если футболист пытается догнать передачу, он мог
    // в падении попробовать завершить удар — а там уже достанет или не достанет
    // в зависимости от ситуации». Именно так: дотянулась вытянутая нога — гол
    // возможен, не дотянулась — мяч уходит, а игрок лежит. Никаких гарантий.
    //
    // Переиспользуем подкат, а не заводим новый клип: у него УЖЕ есть честное
    // падение, вымеренное окно подметания и вынос носка на 1.07 м вперёд от
    // таза — те самые лишние полтора метра, ради которых в падение и идут.
    if (canPlay) {
      const rival=m.toucher?.team===this.team ? null : m.toucher;
      if (this.slideFinish) {
        const sf = this.slideFinish;
        const spd = Math.hypot(this.vel.x, this.vel.z);
        const F = CONFIG.player.slideFinish;
        // Бьём слабее и грязнее обычного: опоры нет, и это цена риска
        const power = F.power * (0.75 + 0.25 * Math.min(1, spd / 6));
        const nz = (matchRandom.next() * 2 - 1) * F.noise;
        const d = { x: sf.dir.x + nz * -sf.dir.z, z: sf.dir.z + nz * sf.dir.x };
        const dl = Math.hypot(d.x, d.z) || 1;
        if (!this.sendBall(ball, { x: d.x / dl, z: d.z / dl }, power, F.lift,0,'kick')) return;
        this.lastStrikeStyle = 'slide';
        if (this.team) this.recordShot();
        this.slideFinish = null;
      } else if (!knock()) return;
      ball.afterTouch = 0;
      this.tackleHit = true;
      if (rival) m.steal(this);
      this.tacklePlay = {time:this.tackleT,rival,seq:ball.seq};
      this.kickCooldown = CONFIG.player.kickCooldown;
    }

    // Мяч может тут же отскочить от ноги того же соперника. Новый пас
    // или удар меняет номер касания даже при игре в одно касание.
    const o=contact?.victim;
    if (o) {
      const op=o.group.position;
      this._tackleVictim = o;
      const speedX=o.vel.x, speedZ=o.vel.z;
      const owned=m.toucher===o || o.keptTouch || m.lastTouch===o;
      o.vel.x += this.tackleDir.x * TK.victimPush;
      o.vel.z += this.tackleDir.z * TK.victimPush;
      const approach = (op.x-pos.x)*this.tackleDir.x + (op.z-pos.z)*this.tackleDir.z;
      const fromBehind = approach > 0 &&
        (this.tackleDir.x * o.facing.x + this.tackleDir.z * o.facing.z) > TK.backCos;
      const play=this.tacklePlay;
      const elapsed=play ? play.time-this.tackleT : Infinity;
      const ricochet=elapsed<=TK.ricochet && play.rival===o && m.lastTouch===o;
      const clean=elapsed<=TK.follow && ball.seq===play.seq && (!play.rival || play.rival===o) &&
        (m.lastTouch===this || ricochet);
      const hit=impact(o.facing,this.tackleDir,approach,Math.hypot(op.x-pos.x,op.z-pos.z),
        Math.hypot(this.vel.x-speedX,this.vel.z-speedZ),clean,o.number);
      if(hit.duration) o.startFall(hit.duration,hit);
      else {
        // Скользящее касание. Споткнулся, но остался на ногах.
        o.kickCooldown=Math.max(o.kickCooldown,TK.victimTrip);
        o.controlling=false;
        o.playOneShot(hit.side<0 && o.actions.trip_other?'trip_other':'trip',
          1,0,CONFIG.player.fall.brushEnd,blendTime('fall'));
      }
      if(!clean) {
        this.tackleFoul = true;
        crowdJeer();
        m.foul(this,o,{
          speedX,speedZ,owned,back:fromBehind,played:false,
          gap:Math.hypot(bp.x-op.x,bp.z-op.z),height:bp.y,speed:Math.hypot(this.vel.x,this.vel.z),
          angle:this.tackleDir.x*o.facing.x+this.tackleDir.z*o.facing.z,
          straight:approach/Math.max(.01,Math.hypot(op.x-pos.x,op.z-pos.z)),
        });
      }
    }

    // Слайд закончился: игрок ещё «выключен» на recover, пока клип `tackle`
    // доигрывает вставание (slideRecover — не путать с fallen-падением)
    if (this.tackleT <= 0) {
      const rec = this.tackleFoul
        ? TK.recoverFoul
        : this.tackleHit ? TK.recoverHit : TK.recoverMiss;
      this.downT = rec;
      this.downDur = rec;
      this.slideRecover = true;
      this.tackleDir = null;
      this.slideFinish = null;
      this.tacklePlay = null;
      this._tackleVictim = null;
      // Подъём занимает ровно то время, на которое игрок выключен. Раньше он
      // вскакивал вдвое быстрее и до конца паузы стоял столбом.
      const up = this.oneShot;
      if (up?.getClip().name === 'tackle')
        up.timeScale = Math.max(.6, (up.getClip().duration - up.time) / rec);
    }
    return true;
  }

  // Отбор носком. Если соперник прикрыл мяч, нога до него не достанет.
  poke(ball,owner) {
    const C=CONFIG.player.ground;
    if (this.challengeCd>0 || this.tackleT>0 || this.diveT>0 || this.downT>0) return false;
    const pos=this.group.position, b=ball.mesh.position, o=owner.group.position;
    const d=Math.hypot(b.x-pos.x,b.z-pos.z);
    if (d>C.poke+.7 || b.y>CONFIG.player.kickMaxBallY) return false;
    this.challengeCd=C.pokeWait/this.ability.tackle;
    const x=(b.x-pos.x)/(d||1), z=(b.z-pos.z)/(d||1);
    this.faceStrike(Math.atan2(x,z));
    this.lastKick = {foot:this.kickFoot(ball),contact:'toe'};
    this.playStrike('toe');
    // Мяч закрыт спиной соперника или нога промахнулась.
    if (d>C.poke*this.ability.tackle || (b.x-o.x)*x+(b.z-o.z)*z>.24) {
      this.vel.multiplyScalar(.48);
      return false;
    }
    if (this.team.match.contact(this) === false) return false;
    owner.kickCooldown=Math.max(owner.kickCooldown,C.takeTime);
    owner.controlling=owner.hasBall=false;
    owner.ownEpisodeT=0;
    ballTouch(Math.hypot(x*2.6-ball.vel.x,z*2.6-ball.vel.z),false);
    ball.vel.set(x*2.6,0,z*2.6);
    this.team.match.steal?.(this);
    return true;
  }

  // Шаг плечом. Контакт и возможный фол проверяем после движения обеих команд.
  tryChallenge(ball) {
    return askChallenge(this,ball);
  }

  // Учитываем рост, разворот и разный вынос каждой части тела.
  bodyContactPoint(bp) {
    return airPoint(this,bp);
  }

  // Направление задаёт первое касание. Высота, скорость сближения,
  // угол выхода, умение обращаться с мячом и опека влияют на отскок.
  // С зажатым Shift или LT мяч остаётся ближе, но теряется темп.
  trapBall(ball, contact = null, aim = null, opts = {}) {
    const T = CONFIG.player.trap;
    const TC = CONFIG.player.feint.trap;
    const tech = !!opts.technical;
    const c = contact || this.bodyContactPoint(ball.mesh.position);
    if(!c.reachable || this.team?.match.contact?.(this)===false)return false;
    const part = T.parts[c.part] || T.parts.chest;

    const insp = Math.hypot(ball.vel.x, ball.vel.z);
    const ux = insp > 0.1 ? ball.vel.x / insp : this.facing.x;
    const uz = insp > 0.1 ? ball.vel.z / insp : this.facing.z;

    // РЕЗКОСТЬ СМЕНЫ КУРСА. Не «есть стик / нет стика», а плавная шкала от угла:
    // доворот на 20° — это подработка под ногу, разворот на 90° — уже проброс
    const A = T.aim;
    let k = 0;
    let ax = 0;
    let az = 0;
    const al = aim ? Math.hypot(aim.x, aim.z) : 0;
    if (al > A.dead) {
      ax = aim.x / al;
      az = aim.z / al;
      const cosT = Math.max(-1, Math.min(1, ax * ux + az * uz));
      const deg = (Math.acos(cosT) * 180) / Math.PI;
      k = Math.max(0, Math.min(1, (deg - A.turnFrom) / (A.turnFull - A.turnFrom)));
      k = k * k * (3 - 2 * k); // smoothstep: без ступеньки на пороге
    }
    // ПРОБРОС НА ХОД. Игрок, бегущий на мяч ПО ХОДУ атаки, его не
    // останавливает — он пробрасывает вперёд и бежит дальше. Обычное гашение
    // на забеге читается поломкой: замер по трассе заброса дал бег 9.1 м/с
    // против мяча 3.8 после приёма, и через четыре кадра мяч оказывался ПОЗАДИ
    // игрока, а тот тормозил с 8.4 до 2.6 и разворачивался за ним.
    const K = T.knock;
    const runSp = Math.hypot(this.vel.x, this.vel.z);
    let knock = null;
    if (K && !tech && opts.sprint!==false && runSp >= K.fromSpeed) {
      const rx = this.vel.x / runSp;
      const rz = this.vel.z / runSp;
      // Бег должен совпадать и с ходом мяча, и с намерением игрока: проброс
      // «в сторону» — это не проброс, а потеря мяча
      const alongBall = insp > 0.5 ? rx * ux + rz * uz : 1;
      const alongAim = al > A.dead ? rx * ax + rz * az : 1;
      if (alongBall >= K.alignCos && alongAim >= K.alignCos) {
        // …и впереди должно быть СВОБОДНО: пробрасывать в защитника нельзя
        let clear = true;
        if (this.team && this.team.opponents) {
          const pos0 = this.group.position;
          const tx = pos0.x + rx * K.spaceAhead;
          const tz = pos0.z + rz * K.spaceAhead;
          for (const o of this.team.opponents) {
            if (o.isKeeper) continue;
            const op = o.group.position;
            if (Math.hypot(op.x - tx, op.z - tz) < K.spaceClear) { clear = false; break; }
          }
        }
        if (clear) knock = { rx, rz };
      }
    }

    // ОШИБКА ПЕРВОГО КАСАНИЯ — из ситуации, а не из кубика поверх всего.
    // Скорость меряется ОТНОСИТЕЛЬНАЯ: бегущему навстречу мяч приходит жёстче
    const E = T.err;
    let press = 0;
    if (this.team && this.team.opponents) {
      let dOpp = Infinity;
      const pos = this.group.position;
      for (const o of this.team.opponents) {
        if (o.isKeeper || o.downT>0) continue;
        const op = o.group.position;
        dOpp = Math.min(dOpp, Math.hypot(op.x - pos.x, op.z - pos.z));
      }
      press = Math.max(0, 1 - dOpp / E.pressRange);
    }
    const soft=cushion(this,ball,c,press,tech);
    let vx;
    let vz;
    if (knock) {
      const sp = Math.min(K.out, runSp * K.keepRun + K.push);
      vx = knock.rx * sp;
      vz = knock.rz * sp;
    } else {
      const keep = 1 - k * (1 - A.keepK);
      // Техничный приём гасит и СХОД мяча с корпуса, и направленный проброс:
      // мяч кладут под ногу, а не отпускают в сторону
      const kIn = part.keepIn * soft.spill * (tech ? TC.keepK : 1);
      const kPush = part.push * (tech ? TC.pushK : 1);
      vx = (ux * kIn + this.vel.x * T.keepRun) * keep + ax * kPush * k;
      vz = (uz * kIn + this.vel.z * T.keepRun) * keep + az * kPush * k;
    }

    let err=(soft.error+E.turnAdd*k)*part.err*(knock ? K.errK : 1)*execution(this);
    if(tech)err*=TC.errK;
    err=Math.min(E.maxOut,err);
    // ОШИБКА — ЭТО УВОД ВБОК, А НЕ РАЗВОРОТ НАЗАД. Первая редакция бросала её
    // равномерно по кругу, и замер сразу это поймал: мяч сходит с корпуса на
    // 0.7–1.1 м/с (keepIn), а разброс доходил до 1.6–2.3 м/с — то есть ошибка
    // была БОЛЬШЕ самого схода и разворачивала мяч НА 180°, обратно в
    // пасующего. Ровно этот дефект проект уже чинил 24.07.2026 («мяч
    // буквально отлетал назад в пасующего из пустоты»), и вернуть его через
    // чёрный ход было бы обидно. Поперечная составляющая полная, продольная —
    // половинная, и итог не имеет права пойти назад: плохой приём отпускает
    // мяч в сторону и вперёд, а не отбивает его обратно
    const bl = Math.hypot(vx, vz);
    const bx = bl > 0.01 ? vx / bl : ux;
    const bz = bl > 0.01 ? vz / bl : uz;
    const lat = (matchRandom.next() * 2 - 1) * err;
    const lon = (matchRandom.next() * 2 - 1) * err * 0.5;
    vx += -bz * lat + bx * lon;
    vz += bx * lat + bz * lon;
    const along = vx * bx + vz * bz;
    if (along < 0) { vx -= bx * along; vz -= bz * along; } // назад — не приём, а отскок

    // Стопа освобождается раньше, чем мяч успеет опуститься с груди.
    const release=Math.min(1,.32+.49*c.y);
    // При выходе в сторону оставляем просвет от корпуса до падающего
    // мяча. С бедра доступно больше места. Поперечную скорость сохраняем.
    if(!knock && (al<=A.dead || c.part!=='foot')) {
      const nx=Math.sin(this.rot),nz=Math.cos(this.rot);
      const free=Math.max(0,c.along-T.clearance*(this.tall || 1));
      const normal=al<=A.dead ? (tech ? .17 : .45)*soft.spill : -free/(T.settle*release);
      const add=Math.max(0,normal-(nx*vx+nz*vz));
      vx+=nx*add;vz+=nz*add;
    }
    const cap = knock ? K.out : part.out * (tech ? TC.outK : 1);
    const sp = Math.hypot(vx, vz);
    if (sp > cap) {
      vx = (vx / sp) * cap;
      vz = (vz / sp) * cap;
    }
    // Вниз — тем сильнее, чем выше приняли: мяч у самой земли не вколачиваем
    const drop = T.dropSpeed * part.drop *
      Math.max(0.2, Math.min(1, (c.y - T.bodyLowY) / (T.dropRefY - T.bodyLowY)));
    ballTouch(Math.hypot(vx-ball.vel.x,drop+ball.vel.y,vz-ball.vel.z),true,c.part);
    ball.vel.set(vx, -drop, vz);
    ball.spin = 0;
    ball.afterTouch = 0;
    this.kickCooldown=knock ? K.settle : T.settle*release*soft.settle*(tech?TC.settleK:1);
    this.trapCushion=0;
    this.lastTrapPart=c.part;
    this.team?.bump?.('air'+c.part[0].toUpperCase()+c.part.slice(1));
    this.ownEpisodeT=CONFIG.player.approach.episodeGrace;
    this.cancelBallApproach();
    shapeReceive(this,c,true,aim,soft.give);
    this.airPose.run=!!knock;
    if (k>.25 && !knock)this.faceStrike(Math.atan2(ax,az));
    if(this.team?.receiver===this) {
      this.team.receiver=this.team.receiveTarget=null;
      this.team.receiveSpace=false;
    }
    return true;
  }

  // Верховой мяч у AI: сыграть в ОДНО КАСАНИЕ — вынос, скидка или кивок в
  // створ. Синхрон тот же, что у человека (кадр удара клипа = миг контакта,
  // верхняя точка прыжка = миг контакта, корпус доворачивается к тому же мигу).
  aiAerial(ball, dir, power, lift, action = null) {
    const A = CONFIG.player.aerial;
    const SY = A.sync;
    const d = Math.hypot(dir.x, dir.z) || 1;
    const ndir = { x: dir.x / d, z: dir.z / d };
    if(this.diveT>0) {
      // В «ласточке» тело и удар уже движутся. Новый замах прервал бы
      // клип и прибавил к подъёму таза ещё полметра обычного прыжка.
      const styleName=this.currentName==='header' ? 'header' : 'volley';
      const point=this.strikePointWorld(styleName,_handA);
      if(point && point.distanceTo(ball.mesh.position)<=CONFIG.ball.closeRadius+A.contest.radius) {
        const aiVel=new THREE.Vector3(ndir.x*power,lift,ndir.z*power);
        this.finishAerial({styleName,aiVel,shot:action?.shot,diving:true},ball);
      }
      return;
    }
    const hit = this.predictAerialContact(ball, A.ai.horizon);
    // Момент удара планируется по ПРОГНОЗУ, а потолок ему ставит окно входа
    // (`ai.lead`), а не прежний фиксированный `ai.wait`: замах, начатый за
    // секунду до мяча, обязан и целиться на секунду вперёд, иначе клип
    // отыграется вхолостую задолго до встречи
    const tHit = Math.max(SY.leadMin, Math.min(A.ai.lead, hit.t));
    // Стиль общий с человеческой веткой. «Спиной» здесь считается к тому, куда
    // игрок собрался бить: верховое касание AI бывает и выносом от своих ворот,
    // и скидкой в центре поля — чужие ворота там ни при чём.
    const styleName = this.aerialStyle(hit, ndir.x, ndir.z);
    const trick = styleName === 'bicycle' || styleName === 'scissor';
    const T = CONFIG.player.trick;
    let vel = new THREE.Vector3(ndir.x * power, lift, ndir.z * power);
    if (trick) {
      // Цена акробатики: слабее и заметно менее точно — бьёшь вслепую, в
      // падении, через себя. Разброс кладём в ГОРИЗОНТАЛЬ: по высоте удар
      // через себя и так капризен, а увод в сторону читается в кадре
      const k = styleName === 'bicycle' ? T.scissorPower * 0.95 : T.scissorPower;
      const a = ((matchRandom.next() - 0.5) * 2 * T.scissorSpread * Math.PI) / 180;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      vel = new THREE.Vector3(
        (ndir.x * ca - ndir.z * sa) * power * k,
        lift,
        (ndir.x * sa + ndir.z * ca) * power * k,
      );
    }
    this.aerialStrike = {
      styleName,
      aiVel: vel,
      pass: action?.pass,
      shot: action?.shot,
      aiSpin: 0,
      aimRot: Math.atan2(ndir.x, ndir.z), // корпус доворачивается К УДАРУ, не рывком
      point: { x: hit.tx, z: hit.tz },
      t: 0,
      hitAt: tHit,
      hitY: hit.y,
      minDist: Infinity,
      clipDelay: 0,
      clipStarted: false,
      willMiss: this.trickWillMiss(styleName, hit, ball),
    };
    this._scheduleStrikeClip(tHit, true);
    this._scheduleStrikeJump(styleName, tHit, hit.y, 1); // AI — полноценный выпрыг
  }
}
