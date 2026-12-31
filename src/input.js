// Единый слой ввода: клавиатура + геймпад + тач (виртуальный стик и кнопки).
// Классическая раскладка (решение Олега, 17.07.2026), у кнопок два смысла —
// в атаке и в обороне. Раскладка планшета в touch-pad.js.
//   стрелки — движение (и прицел по створу во время удара)
//   S — пас            / в защите: сопровождение владеющего мячом
//   D — удар (держать) / в защите: отбор
//   A — навес          / в защите: подкат
//   W — пас на ход     / в защите: ВРАТАРЬ НА ВЫХОД (держать)
//   Shift — ФИНТ (нажать; какой — решает направление стрелок относительно
//           курса) / удержание: техничный приём и близкий контроль
//   Q — смена игрока. Q+S — стеночка, Q+W — заброс, Q+D — подсечка.
// ВСЕ действия — с замахом: держишь кнопку — сила растёт, отпустил — исполнение.

import { CONFIG } from './config.js';
import { MoveInput } from './moves.js';
import { TouchPad } from './touch-pad.js';

// Боевые кнопки: нажатие любой из них при зажатом Q/LB означает, что модификатор
// использован как КОМБО, и смены игрока на отпускании быть не должно
const COMBO_KEYS = new Set(['KeyS', 'KeyW', 'KeyA', 'KeyD']);

// Кнопка с замахом: копит силу, пока держится; на отпускании отдаёт силу 0..overCap.
// Значение выше 1.0 = ПЕРЕДЕРЖКА: исполнение сильнее задуманного (мяч за поле).
class ChargeAction {
  constructor(chargeTime, overCap = 1.3) {
    this.chargeTime = chargeTime;
    this.overCap = overCap;
    this.aim = null;
    this.ordering = this.spent = false;
    this.held = false;
    this.t = 0;
    this._edge = null;
    this.role = this._edgeRole = null;
    // Для УДАРА: финт во время замаха и повторное нажатие сразу за первым.
    this.bend = this._edgeBend = this.again = false;
    this.gap = Infinity;
  }

  // Смысл кнопки решает нажатие. Пас с мячом у ноги остаётся пасом, даже если
  // соперник на такт задел мяч, а начатый отбор не превращается в удар.
  // Пока мяч ничей, смысла нет: его даст первый, кто возьмёт мяч.
  settle(role) {
    if (this.held) this.role ??= role;
    else if (this._edge !== null) this._edgeRole ??= role;
  }

  // Команда сгорела под пальцем. До отпускания кнопка молчит.
  drop() {
    this.cancel();
    this.spent = true;
  }

  get meaning() { return this.held ? this.role : this._edgeRole; }
  get defending() { return this.meaning === 'defend'; }

  // МОДИФИКАТОР ЗАЩЁЛКИВАЕТСЯ В МОМЕНТ НАЖАТИЯ, а не читается при отпускании.
  // Замер на живом матче: Q+W давал заброс НОЛЬ раз из 25 попыток, потому что
  // событие кнопки выходит только на отпускании, а к этому кадру Q успевала
  // подняться. Приказ отдаётся нажатием — его и запоминаем.
  feed(dt, heldNow, mod = false) {
    // Вызов вратаря действует до физического отпускания кнопки,
    // даже если посреди нажатия мяч уже у нашей команды.
    if(this.ordering) { this.ordering=heldNow; return; }
    if(this.spent) { this.spent=heldNow; return; }
    if (heldNow) {
      if (!this.held) {
        this.mod = mod;
        this.aim = null;
        this.role = null;
        this.bend = false;
        this.again = this.gap <= CONFIG.shot.low.window;
      }   // фронт нажатия — фиксируем модификатор
      this.held = true;
      this.t = Math.min(this.t + dt, this.chargeTime * this.overCap);
    } else if (this.held) {
      this._edge = Math.max(0.15, this.t / this.chargeTime); // короткий тап = слабое, но не нулевое
      this._edgeMod = this.mod;
      this._edgeRole = this.role;
      this._edgeBend = this.bend;
      this.held = false;
      this.t = this.gap = 0;
    } else this.gap += dt;
  }

  // Стрелку и кнопку обычно отпускают вместе. Прицел живёт до исполнения
  // именно этой команды, даже если обе клавиши нажали между двумя кадрами.
  remember(x, z) {
    if (!this.held) return;
    const length = Math.hypot(x, z);
    if (length > 0.3) this.aim = { x: x / length, z: z / length };
  }

  consume() {
    const v = this._edge;
    this._edge = null;
    this.modWas = !!this._edgeMod; // модификатор, зажатый в момент НАЖАТИЯ
    this._edgeMod = false;
    this.roleWas = this._edgeRole;
    this._edgeRole = null;
    this.bendWas = this._edgeBend;
    this._edgeBend = false;
    return v; // null, если не было; иначе сила 0..1
  }

  consumePeek() {
    return this._edge; // посмотреть, не забирая
  }

  cancel() {
    this.aim = null;
    this.ordering=this.spent=false;
    this.held = false;
    this.t = 0;
    this._edge = null;
    this.role = this._edgeRole = null;
    this.bend = this._edgeBend = this.again = false;
    this.gap = Infinity;
  }

  get charge01() {
    return this.t / this.chargeTime;
  }
}

export class Input {
  constructor() {
    this.keys = new Set();
    this.move = { x: 0, z: 0 };
    this.turn=new MoveInput();
    this.stickMoves=true;
    this.autoMoves=true;

    const cap = CONFIG.player.chargeOverCap;
    // Пас и пас на ход — своя БЫСТРАЯ шкала (passChargeTime): тап = резкая
    // передача, держать долго не нужно. Навес остаётся на медленной полоске
    this.pass = new ChargeAction(CONFIG.player.passChargeTime, cap);    // S / геймпад A
    this.through = new ChargeAction(CONFIG.player.passChargeTime, cap); // W / геймпад Y
    this.shot = new ChargeAction(CONFIG.shot.chargeTime, cap);          // D / геймпад B

    // Навес (A / геймпад X) — своя стейт-машина, как в PES: полоска, затем
    // окно «замаха ноги», где доп. тапы меняют тип навеса (×1 / ×2 / ×3)
    this._cross = { state:'idle', charge:0, timer:0, prevHeld:false, aim:null, order:null };
    this._crossEvent = null;
    this._crossPressEdge = false; // фронт нажатия: в обороне это ПОДКАТ

    this.sprint = false; // E / РЫВОК на таче / RT на геймпаде — мяч хуже контролируется
    // Второе быстрое нажатие РЫВКА заказывает длинный проброс. Заявка ждёт
    // ближайшего касания, одиночное нажатие работает без задержки.
    this._sprintGap = Infinity;
    this._knock = 0;

    // ФИНТ (Shift на клавиатуре / LT-L2 на геймпаде, правило с 31.07.2026).
    // У модификатора два смысла, как у Q: ФРОНТ НАЖАТИЯ — заказ финта (какого
    // именно, решает направление стика относительно курса), УДЕРЖАНИЕ — приём
    // мяча «техничнее» и близкий контроль в ведении.
    //
    // Курок выбран ЛЕВЫЙ ДАЛЬНИЙ, потому что правый дальний уже занят спринтом,
    // и это не компромисс, а та же раскладка, что в EA FC: R2 — проброс на ход
    // (у нас он и так живёт на спринте, см. trap.knock), L2 — контролируемое
    // касание и обводка. Две противоположные ручки на двух разных курках.
    //
    // ФИНТ СРАБАТЫВАЕТ НА ОТПУСКАНИИ, И ЭТО НЕ ПРИДИРКА — та же развилка и
    // то же решение, что у Q (см. комментарий к смене игрока). Shift
    // одновременно и кнопка финта, и модификатор: Shift + УДАР — ложный удар.
    // Пока финт висел на нажатии, замер стенда (feint-rig → feintGrid,
    // 31.07.2026) показал ровно то, что и должен: заказ «ложный удар» выдавал
    // СТЕПОВЕР — Shift выстреливал раньше, чем игрок успевал нажать D, а
    // потом из того же нажатия вылетал настоящий удар, и мяч уезжал на 7.3 м.
    // Теперь Shift, использованный модификатором, финта не даёт вовсе, а
    // задержка на длительность нажатия (60–120 мс) не ощущается.
    this.feintHeld = false;
    this._feintQueued = null;
    this._fakeRelease = false;
    this._feintPrev = false;
    this._feintUsed = false;

    this._padMove = { x: 0, z: 0 };
    this._pad = { pass: false, shot: false, cross: false, through: false, sprint: false };
    this._swipeEvent = null; // свайп-удар с тача: {dir, power, curl}

    // Смена управляемого игрока (Фаза 2): Q / LB — событие-«фронт», не удержание.
    // Та же кнопка УДЕРЖАНИЕМ работает модификатором СТЕНОЧКИ (Q+ПАС)
    this._switchQueued = false;
    this._padSwitchPrev = false;
    this._padSwitchHeld = false;
    this._switchAim=null;
    this._rightHeld=false;
    this._request=this._call=null;
    this._rb=false;

    // СМЕНА ИГРОКА СРАБАТЫВАЕТ НА ОТПУСКАНИИ, а не на нажатии — и это не
    // придирка. Q одновременно и кнопка смены, и модификатор комбо (Q+S —
    // стеночка, Q+W — заброс на ход): пока смена висела на keydown, каждое
    // комбо СНАЧАЛА переключало управляемого игрока, а уже потом исполняло
    // комбо — то есть заказ уходил не тому футболисту. С мячом от этого
    // спасал гейт в updateSwitching («с мячом Q курсор не трогает»), но
    // адресат летящего паса мяча ещё не держит, и там всё разваливалось.
    // Теперь Q, использованная как модификатор, смену не даёт вовсе, а
    // задержка на длительность нажатия (60–120 мс) не ощущается.
    window.addEventListener('keydown', (e) => {
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      if (this.suspended) return;
      if(e.code==='KeyR' && (e.ctrlKey || e.metaKey || e.altKey))return;
      this.keys.add(e.code);
      this.hand = 'keys';
      if(e.code==='KeyR')this.startCall('key');
      if(e.code.startsWith('Arrow') && this._call?.source==='key')this._call.aim=this.callAim();
      // Shift может успеть нажаться и отпуститься между шагами. Запоминаем
      // начало, но решение о финте по-прежнему принимаем на отпускании.
      if (this.shiftHeld && !this._feintPrev) {
        this._feintPrev = true;
        this._feintUsed = this.strikeCommitted;
        if (this.shot.held) this.shot.bend = true;
      }
      if (this.shiftHeld && COMBO_KEYS.has(e.code)) this._feintUsed = true;
      // Тап может целиком поместиться между двумя кадрами.
      const action=({KeyS:this.pass,KeyW:this.through,KeyD:this.shot})[e.code];
      if (action) action.feed(0,true,this.comboHeld);
      if (e.code==='KeyA') this._feedCross(0,true);
      if (action || e.code==='KeyA' || e.code.startsWith('Arrow')) {
        this._rememberAim(
          this.keys.has('ArrowRight') - this.keys.has('ArrowLeft'),
          this.keys.has('ArrowDown') - this.keys.has('ArrowUp')
        );
      }
      if (e.code === 'KeyQ') {
        // Заброс и стенку можно заказать в середине замаха, даже коротким Q
        // между двумя тактами. На отпускании не переключаем игрока.
        const lob=this.keys.has('KeyW') && this.through.held;
        const wall=this.keys.has('KeyS') && this.pass.held && !this.pass.defending;
        this._comboUsed=lob || wall;
        if(lob)this.through.mod=true;
        if(wall)this.pass.mod=true;
        this._switchAim=null;
      } else if(this.keys.has('KeyQ') && e.code.startsWith('Arrow')) {
        // Стрелка, зажатая ещё до Q для бега, не меняет обычную смену.
        const x=this.keys.has('ArrowRight')-this.keys.has('ArrowLeft');
        const z=this.keys.has('ArrowDown')-this.keys.has('ArrowUp');
        this._switchAim=x||z ? {x,z} : null;
      }
      else if (this.comboHeld && COMBO_KEYS.has(e.code)) this._comboUsed = true;
    });
    window.addEventListener('keyup', (e) => {
      if (this.suspended) return;
      if(e.code==='KeyR')this.endCall('key');
      if(e.code==='KeyQ' && this.keys.has(e.code)) {
        if(!this._comboUsed) this._switchQueued=this._switchAim || true;
        this._switchAim=null;
      }
      if (e.code==='KeyD' && this.keys.has(e.code) && this.shiftHeld) this._fakeRelease=true;
      // Закрываем прицел до следующей стрелки, даже если между двумя
      // событиями не было шага матча. Быстрые двойные нажатия тоже видны.
      if(e.code==='KeyA' && !this._pad.cross)this._feedCross(0,false);
      // Успевший закончиться между тактами короткий перевод стрелок.
      if (e.code.startsWith('Arrow') && this.keys.has(e.code) && !this.turn.end) {
        const x=this.keys.has('ArrowRight')-this.keys.has('ArrowLeft');
        const z=this.keys.has('ArrowDown')-this.keys.has('ArrowUp');
        if (Math.abs(x-this.move.x)+Math.abs(z-this.move.z)>.58) this.turn.end={x,z};
      }
      this.keys.delete(e.code);
    });

    this.touch = new TouchPad(this);
    this.hand = null; // чем играют сейчас: keys, pad или touch. Туда идёт отдача
    window.addEventListener('blur',()=>this.clear());
  }

  // Чьи кнопки называть на экране. Подключённый, но лежащий рядом геймпад
  // не отменяет клавиатуру. До первого нажатия судим по меню и по экрану.
  get device() {
    return this.hand || (document.body.classList.contains('menu-pad') ? 'pad' : this.touch.enabled ? 'touch' : 'keys');
  }

  _rememberAim(x, z) {
    this.pass.remember(x, z);
    this.through.remember(x, z);
    this.shot.remember(x, z);
    // За время окна дополнительных нажатий игрок уже может отпустить
    // стик или указать направление первого касания партнёра.
    if(this._cross.state==='charging') {
      const d=Math.hypot(x,z);
      if(d>.3)this._cross.aim={x:x/d,z:z/d};
    }
  }

  releasedAim(pass, through, shot) {
    if (pass !== null) return this.pass.aim;
    if (through !== null) return this.through.aim;
    if (shot !== null) return this.shot.aim;
    return null;
  }

  clear() {
    this.turn.reset();
    this.keys.clear();
    this.move.x=this.move.z=0;
    for (const a of [this.pass,this.shot,this.through]) a.cancel();
    this.touch.clear();
    this._swipeEvent=null;
    this._feintQueued=null;
    this._switchQueued=this._fakeRelease=this._feintPrev=this._crossPressEdge=false;
    this._cross.prevHeld=false;
    this._padSwitchPrev=this._padSwitchHeld=false;
    this._switchAim=null;
    // После меню или повтора правый стик должен побывать в центре.
    this._rightHeld=this._rb=true;
    this._request=this._call=null;
    this.cancelCross();
    this.feintHeld=this.sprint=false;
    this._sprintGap=Infinity;
    this._knock=0;
  }

  // Матч раз в такт сообщает, чей сейчас мяч. Если его отняли по-настоящему,
  // удержанные ПАС и УДАР начинают работать на отбор. Передача на ход сгорает:
  // выход вратаря заказывают только новым нажатием.
  settle(role, lost) {
    if (lost) {
      for (const a of [this.pass, this.shot]) if (a.held && a.role) a.role = 'defend';
      if (this.through.held && this.through.role === 'attack') this.through.drop();
    }
    for (const a of [this.pass, this.through, this.shot]) a.settle(role);
  }

  markControl() {
    this._feintUsed=true;
    if(this.touch.hand && this.touch.action==='feint')this.touch.hand.control=true;
  }

  get hasSwipe() { return !!this._swipeEvent; }

  consumeSwipe() {
    const v = this._swipeEvent;
    this._swipeEvent = null;
    return v;
  }

  // Весь жест даёт ровно одно распоряжение. Быстрый тап может
  // целиком пройти между двумя шагами симуляции.
  callAim() {
    const x=this.keys.has('ArrowRight')-this.keys.has('ArrowLeft')+this._padMove.x;
    const z=this.keys.has('ArrowDown')-this.keys.has('ArrowUp')+this._padMove.z;
    return Math.hypot(x,z)>CONFIG.ai.combo.request.dead ? {x,z} : null;
  }

  startCall(source) {
    this._call={source,aim:this.callAim(),time:0};
  }

  endCall(source) {
    if(this._call?.source!==source)return;
    this._request={kind:'run',aim:this.callAim() || this._call.aim};
    this._call=null;
  }

  consumeRequest(live=true) {
    const r=this._request;
    this._request=null;
    if(!live)this._call=null;
    return live ? r : null;
  }

  _pollGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const p = Array.from(pads).find((g) => g && g.connected);
    this.padConnected = !!p;
    this._padMove.x = 0;
    this._padMove.z = 0;
    this._pad.pass = this._pad.shot = this._pad.cross = this._pad.through = false;
    const {sprint: ran, feint: held} = this._pad;
    this._pad.feint = this._pad.sprint = false;
    this._padSwitchHeld = false;
    if (!p) {
      if(this._call?.source==='pad')this._call=null;
      this._padSwitchPrev = this._rightHeld = this._rb = false;
      return;
    }
    const ax = p.axes[0] || 0;
    const ay = p.axes[1] || 0;
    if (Math.hypot(ax, ay) > 0.22) { this._padMove.x = ax; this._padMove.z = ay; }
    if (this._padMove.x || this._padMove.z || p.buttons.some(b => b.pressed)) this.hand = 'pad';
    // A и B, которыми закрыли окно, не начинают новый пас или удар.
    if (this.menuButton!=null && !p.buttons[this.menuButton]?.pressed) this.menuButton=null;
    const btn = (i) => i!==this.menuButton && !!(p.buttons[i] && p.buttons[i].pressed);
    // Правый триггер RT/R2 (7) — аналоговый: считаем нажатым и по value,
    // чтобы спринт ловился от лёгкого выжима, а не только «до упора».
    // Отпущенным он становится почти у нуля: дрожь пальца на пороге не должна
    // читаться вторым нажатием РЫВКА, по нему уходит длинный проброс.
    const trig = (i, was) => { const b = p.buttons[i]; return !!b && (b.pressed || b.value > (was ? .05 : .35)); };
    this._pad.pass = btn(0);    // A / крест — пас
    this._pad.shot = btn(1);    // B / круг — удар (по просьбе Олега поменян местами с навесом)
    this._pad.cross = btn(2);   // X / квадрат — навес (поменян местами с ударом)
    this._pad.through = btn(3); // Y / треугольник — пас на ход
    this._pad.sprint = trig(7, ran); // RT / R2 (дальний правый курок) — спринт, перенесён с бампера RB
    this._pad.feint = trig(6, held); // LT / L2 (дальний ЛЕВЫЙ курок) — финт / техничный приём
    // LB / L1 — смена управляемого игрока (на ОТПУСКАНИИ, как Q на клавиатуре);
    // удержание LB — модификатор комбо: LB+A стеночка, LB+Y заброс на ход
    const rb=btn(5);
    if(rb && !this._rb)this.startCall('pad');
    if(!rb && this._rb)this.endCall('pad');
    this._rb=rb;
    const sw = btn(4);
    if (sw && !this._padSwitchPrev) this._comboUsed = false;
    if (sw && (this._pad.pass || this._pad.shot || this._pad.cross || this._pad.through)) {
      this._comboUsed = true;
    }
    if (!sw && this._padSwitchPrev && !this._comboUsed) this._switchQueued = true;
    this._padSwitchPrev = sw;
    this._padSwitchHeld = sw;
    const x=p.axes[2]||0,z=p.axes[3]||0, tilt=Math.hypot(x,z);
    if(tilt<CONFIG.ai.switch.reset) this._rightHeld=false;
    if(!this._rightHeld && tilt>=CONFIG.ai.switch.flick) {
      this._rightHeld=true;
      if(!this._comboUsed || !sw) {
        this._switchQueued={x,z};
        if(sw) this._comboUsed=true;
      }
    }
  }

  // Модификатор комбо: Q (клавиатура) или LB/L1 (геймпад) удерживается.
  // С мячом Q+ПАС / LB+ПАС = СТЕНОЧКА: отдал — и рванул вперёд
  get shiftHeld() {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  get comboHeld() {
    return this.keys.has('KeyQ') || this._padSwitchHeld;
  }

  get switchPreview() {
    if(this.touch.action==='switch') return this.touch.hand?.aim || true;
    if(!this.comboHeld || this._comboUsed) return null;
    return this._switchAim || true;
  }

  // Смена игрока: одноразовое событие (Q / LB / СМЕНА).
  consumeSwitch() {
    const v = this._switchQueued;
    this._switchQueued = false;
    return v;
  }

  get knock() { return this._knock > 0; }
  consumeKnock() { this._knock = 0; }

  // Направление зафиксировано на отпускании, событие расходуется один раз.
  consumeFeint() {
    const request = this.touch.feint || this._feintQueued;
    this.touch.feint = this._feintQueued = null;
    return request;
  }

  update(dt) {
    this._pollGamepad();
    if(this._call) {
      this._call.time+=dt;
      this._call.aim=this.callAim() || this._call.aim;
      if(this._call.time>=CONFIG.ai.combo.request.hold) {
        this._request={kind:'short',aim:this._call.aim};
        this._call=null;
      }
    }

    // Движение: стрелки + геймпад + стик (вверх экрана = -Z)
    let x = 0;
    let z = 0;
    if (this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('ArrowUp')) z -= 1;
    if (this.keys.has('ArrowDown')) z += 1;
    this.touch.update(dt);
    if (this.touch.hand || this.touch.stick.id !== null) this.hand = 'touch';
    const action = this.touch.action;
    x += this._padMove.x + this.touch.stick.x;
    z += this._padMove.z + this.touch.stick.y;
    const len = Math.hypot(x, z);
    if (len > 1) { x /= len; z /= len; }
    if (len>.25) this.turn.end=null;
    const prevX=this.move.x, prevZ=this.move.z;
    this.move.x = x;
    this.move.z = z;

    // Замахи паса, паса на ход и удара. Третий аргумент — состояние
    // модификатора Q/LB В МОМЕНТ НАЖАТИЯ: у паса это заявка на стеночку,
    // у паса на ход — на ЗАБРОС
    const mod = this.comboHeld;
    this.pass.feed(dt, this.keys.has('KeyS') || this._pad.pass || action==='pass' || action==='wall', mod || action==='wall');
    this.through.feed(dt, this.keys.has('KeyW') || this._pad.through || action === 'through', mod);
    if(mod && this.pass.held && !this.pass.defending) {
      this.pass.mod=true;
      this._comboUsed=true;
    }
    if(mod && this.through.held) {
      this.through.mod=true;
      this._comboUsed=true;
    }
    this.shot.feed(dt, this.keys.has('KeyD') || this._pad.shot || action === 'shot', mod);

    // Навес: полоска → окно тапов → событие {charge, taps}
    this._feedCross(dt, this.keys.has('KeyA') || this._pad.cross);

    // Спринт — простое удержание
    const sprint = this.keys.has('KeyE') || this._pad.sprint || action === 'sprint';
    const K = CONFIG.player.knock;
    this._knock = !sprint ? 0 : !this.sprint && this._sprintGap <= K.window ? K.wait : Math.max(0, this._knock - dt);
    this._sprintGap = sprint ? 0 : this._sprintGap + dt;
    this.sprint = sprint;

    // ФИНТ. Фронт нажатия ставится в очередь и живёт до тех пор, пока его не
    // заберут: заказ финта, как и заказ удара, не имеет права сгореть в том же
    // кадре — иначе на 120-герцовом планшете он терялся бы чаще, чем на 60 Гц.
    // Забирает его Player.update один раз (consumeFeint).
    const feintNow = this.shiftHeld || this._pad.feint;
    if (feintNow && !this._feintPrev) {
      this._feintUsed = false;
      if (this.shot.held) this.shot.bend = true;
    }
    // Боевая кнопка, нажатая при зажатом Shift, — это КОМБО (ложный удар),
    // и финта на отпускании быть не должно
    if (feintNow && (this.pass.held || this.through.held || this.shot.held ||
        this._cross.state === 'charging')) {
      this._feintUsed = true;
    }
    if (!feintNow && this._feintPrev && !this._feintUsed) {
      // Стик и курок или стрелки и Shift могут вернуться одновременно.
      const aim = len>.01 ? {x,z} : {x:prevX,z:prevZ};
      this._feintQueued = {aim, fake:false};
    }
    this._feintPrev = feintNow;
    this.feintHeld = feintNow || action === 'feint' || (this._fakeRelease && this.shot.consumePeek()!==null);
    this._fakeRelease = false;

    this._rememberAim(x, z);
  }

  // Стейт-машина навеса (PES): удержание A копит полоску; после отпускания —
  // окно tapWindow («замах ноги»), каждый новый тап A повышает тип: ×1 высокий,
  // ×2 настильный, ×3 низовой прострел. По истечении окна — событие.
  _feedCross(dt, heldNow) {
    const c = this._cross;
    const justPressed = heldNow && !c.prevHeld;
    c.prevHeld = heldNow;
    if (justPressed) this._crossPressEdge = true; // мгновенный смысл кнопки (подкат)

    const CT = CONFIG.player.chargeTime;
    const cap = CONFIG.player.chargeOverCap;

    switch (c.state) {
      case 'idle':
        if (justPressed) {
          c.state = 'charging';
          c.aim = null;
          c.charge = 0;
        }
        break;
      case 'charging':
        if (heldNow) {
          c.charge = Math.min(c.charge + dt / CT, cap);
        } else {
          c.state = 'window';
          c.timer = CONFIG.cross.tapWindow;
          c.order = {charge:Math.max(.15,c.charge),taps:1,aim:c.aim || {x:0,z:0}};
        }
        break;
      case 'window':
        if (justPressed) c.order.taps = Math.min(c.order.taps + 1, 3);
        c.timer -= dt;
        if (c.timer <= 0) {
          this._crossEvent = c.order;
          c.order = null;
          c.state = heldNow ? 'blocked' : 'idle'; // дожатую A не считаем новой полоской
        }
        break;
      case 'blocked':
        if (!heldNow) c.state = 'idle';
        break;
    }
  }

  get releasedCross() {return this._cross.order || this._crossEvent;}

  get crossPreview() {
    const c=this._cross;
    if(this.touch.action==='cross')return this.touch.crossOrder;
    if(c.state==='charging')return {charge:Math.max(.15,c.charge),aim:c.aim,taps:1};
    return this.releasedCross;
  }

  consumeCross() {
    const v = this._crossEvent;
    this._crossEvent = null;
    return v; // null или {charge: 0.15..1.3, taps: 1..3}
  }

  // Фронт нажатия кнопки навеса: в обороне это ПОДКАТ (исполняется по
  // нажатию, как ○ в PES, — ждать отпускания полоски нельзя)
  consumeCrossPress() {
    const v = this._crossPressEdge;
    this._crossPressEdge = false;
    return v;
  }

  // Нажатие ушло в подкат — полоску навеса гасим, чтобы на отпускании
  // не вылетел невольный навес из положения лёжа
  cancelCross() {
    const c = this._cross;
    c.state = c.prevHeld ? 'blocked' : 'idle';
    c.charge = 0;
    c.order = null;
    c.aim = null;
    this._crossEvent = null;
  }

  // Кнопка действия уже обещает удар по мячу, даже если событие ещё не
  // выпущено. Для навеса сюда входит и 0,3-секундное окно второго/третьего
  // тапа: ноги не должны принять стрелки прицела за новый курс бега.
  get strikeCommitted() {
    return this.pass.held || this.pass.consumePeek() !== null ||
      this.through.held || this.through.consumePeek() !== null ||
      this.shot.held || this.shot.consumePeek() !== null ||
      this._cross.state === 'charging' || this._cross.state === 'window' ||
      this._crossEvent !== null || this.touch.action === 'cross';
  }

  // Для шкалы силы в UI
  get charging() {
    return (this.pass.held && !this.pass.defending) || this.through.held ||
      (this.shot.held && !this.shot.defending) || this._cross.state === 'charging' ||
      this.touch.action === 'cross';
  }

  get chargeLevel() {
    let m = this.touch.crossPower;
    for (const a of [this.pass, this.through, this.shot]) {
      if (a.held && !a.defending) m = Math.max(m, a.charge01);
    }
    if (this._cross.state === 'charging') m = Math.max(m, this._cross.charge);
    return m;
  }
}
