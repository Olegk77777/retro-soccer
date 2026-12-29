// Серия пользуется ударом, руками вратаря и воротами самого матча.
// В очереди до удара живут только исполнитель, вратарь и судьи. Пока
// не закончен отскок, исхода нет. Добивать в серии нельзя.
import { CONFIG } from './config.js';
import { Series } from './penalties.js';
import { PenaltyView } from './shootout-view.js';
import { updateKeeper } from './ai/goalkeeper.js';
import { playWhistle, crowdCheer, crowdGasp, crowdApplause, setCrowdIntensity } from './sfx.js';

const K=CONFIG.match.penalties;

export class Shootout {
  constructor(m,practice,first) {
    this.m=m;
    this.practice=practice;
    this.series=new Series(first);
    this.directions=m.teams.map(t=>t.side);
    this.view=new PenaltyView(this);
  }

  begin() {
    const m=this.m;
    m.hud.statsCard.classList.remove('show');
    m.hud.lineups.classList.remove('show');
    m.hud.matchcard.classList.remove('show');
    m.hud.flash.classList.remove('show');
    m.hud.card.classList.remove('show');
    m.introCam=null;
    m.fixture.current=null;
    m.controlledMarker.visible=false;
    this.prepare();
  }

  prepare() {
    const m=this.m,i=this.series.next;
    const t=m.teams[i],opp=m.teams[1-i];
    t.side=1;
    opp.side=-1;
    this.taker=this.series.taker(t.players);
    this.keeper=opp.keeper;
    this.team=i;
    this.result=null;
    this.flight=this.after=0;
    this.hitFrame=m.ball.frameImpact;
    this.deciding=this.series.deciding;
    m._releaseKeeperHolds();
    m.goals.reset();
    m.officials.clear();
    m.input.clear();
    m.toucher=m.lastTouch=m.shotBy=m.kickedBy=m.offside=m.advantage=null;
    m.touchLog.length=0;
    m.possession=t;
    m.state='restart';
    m.stateTimer=m._penaltyFlight=0;
    // Держим один и тот же ракурс даже на 11-м ударе, когда выходит кипер.
    m.controlled=m.watching ? null : m.humanTeam===t ? this.taker : this.keeper;
    m.restart={
      x:CONFIG.field.length*.5-CONFIG.restart.free.spot,z:0,
      type:'penalty',team:t,taker:this.taker,direct:true,series:true,
      phase:'dead',t:CONFIG.restart.outDelay,
    };
    m.updateFreeKick(m.restart);
    m.updateHUD();
    this.view.prepare();
    setCrowdIntensity(this.deciding ? .68 : .42);
    playWhistle('kickoff');
  }

  update(dt) {
    const m=this.m,b=m.ball,k=this.keeper,step=m.restart;
    if (this.result) {
      this.after+=dt;
      if (this.after>=(this.series.winner==null ? K.after : K.deciding)) {
        if(this.series.winner==null) this.prepare();
        else this.end();
        return;
      }
    }
    if(step) {
      step.t+=dt;
      this.view.step(dt);
      m.updateFreeKick(step);
      if(!m.restart) setCrowdIntensity(.86);
    }
    for(const p of m.allPlayers) {
      if(m.restart) m.updateFreePlayer(p,dt);
      else if(p===k && !this.result) updateKeeper(p,dt,b);
      else {
        const win=this.result==='goal' ? p===this.taker : this.result==='saved' && p===k;
        if(p===k && k.ai?.holding) k.ai.holdAge+=dt;
        const cheer=win && !k.ai?.holding && p.downT<=0 && p.diveT<=0;
        const waveSide=p===k || this.series.winner!=null ? 0 : p.number%2 ? 1 : -1;
        p.aiUpdate(dt,{x:0,z:0},cheer ? {celebrateAt:this.after,waveSide} : {});
        if(p===k && k.ai?.holding) k.holdBallInHands(b,CONFIG.ai.keeper.holdY);
      }
    }
    if(m.restart) {
      // Кисти и стопы при подготовке никогда не сдвигают мяч на точке.
      b.mesh.position.set(step.x,CONFIG.ball.radius,step.z);
      b.vel.set(0,0,0);
    } else if (!this.result) {
      this.flight+=dt;
      const q=b.mesh.position;
      const across=q.x>CONFIG.field.length*.5+CONFIG.ball.radius;
      const retreat=b.vel.x<0 && q.x<CONFIG.field.length*.5-K.rebound;
      if(b.goalScored || (across && b.inGoalNet===1)) this.resolve('goal');
      else if(across || retreat || k.ai?.holding || this.flight>K.flightMax ||
              (b.vel.length()<K.slow && q.y<CONFIG.ball.radius*2)) {
        this.resolve(k.gk?.last ? 'saved' : b.frameImpact!==this.hitFrame ? 'frame' : 'wide');
      }
    }
    m.officials.update(dt,b,m.teams);
    m.replay.record(dt,this.team,!!step && !m.restart);
    m.updateHUD();
  }

  resolve(result) {
    if(this.result || this.m.restart) return;
    const m=this.m;
    this.result=result;
    this.series.record(result,this.taker.number,this.taker.name);
    const win=result==='goal' ? this.team : 1-this.team;
    if(result==='goal') {
      if(this.series.winner==null) crowdCheer(.73);
      playWhistle('goal');
    } else if(result==='saved') {
      crowdGasp(1,'save');
      crowdApplause(.78,'catch');
    } else crowdGasp(.85,'miss');
    if(this.series.winner!=null || result==='goal')
      m.scene.userData.supporters?.cheer(win,m.replay.elapsed);
    if(this.series.winner!=null) {
      crowdCheer(1);
      m.litFlares('goal',win);
    }
    for(const p of m.allPlayers) {
      const happy=m.teams[win]===p.team;
      if(this.series.winner!=null || p===this.taker || p===this.keeper)
        p.goalReaction=happy ? .96 : -.9;
    }
    if(result!=='goal')
      this.taker.gesture={kind:'regret',start:m.replay.elapsed,side:1,strength:.9};
    this.view.result();
  }

  end() {
    const m=this.m;
    for(const [i,t] of m.teams.entries()) t.side=this.directions[i];
    m.fixture.series=this.series;
    m.fixture.practice=this.practice;
    m.shootout=null;
    m.shotBy=m.kickedBy=m.offside=null;
    m._penaltyFlight=0;
    this.view.close();
    m.endPeriod(false);
  }
}
