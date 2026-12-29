// На футболке и шортах остаётся грунт с конкретных шагов и падений.
// Ключ — массив на материале игрока. Состояние матча храним отдельно
// от показанной позы, чтобы повтор не влиял на следующие касания.
import { CONFIG } from './config.js';

const stride=13,capacity=512; // время и три vec4 на контакт
const sat=v=>Math.min(1,Math.max(0,v));

function coat(data,k,amount) {
  data[k]+=(1-data[k])*sat(amount);
}

function offset(row,i) {
  const n=row.data.length/stride;
  return ((row.next+n-1-i)%n)*stride;
}

export class KitDirt {
  constructor() {
    this.rows=new Map();
    this.shown=new Set();
  }

  reset() {
    for(const target of this.shown)target.fill(0);
    this.shown.clear();
    this.rows.clear();
  }

  record(target,t) {
    let row=this.rows.get(target);
    if(!row) {
      row={data:new Float32Array(stride*capacity),next:0,count:0};
      this.rows.set(target,row);
    }
    const k=row.next*stride;
    if(row.count) {
      const prev=offset(row,0);
      row.data.copyWithin(k,prev,prev+stride);
    }
    row.data[k]=t;
    row.next=(row.next+1)%capacity;
    row.count=Math.min(capacity,row.count+1);
    return row;
  }

  step(target,t,side,speed,soil) {
    if(!target || speed<.14)return;
    const row=this.record(target,t),k=offset(row,0)+1;
    const i=side>0?0:1;
    // Брызги от пятки в основном долетают до той же штанины.
    // Выбитый грунт и рывки добавляют больше, чем ходьба по мокрой траве.
    const run=sat(speed), earth=sat(soil);
    const load=(.00155+.018*earth)*run*(.65+.75*run)*6/CONFIG.match.realMinutes;
    coat(row.data,k+i,load);
    coat(row.data,k+1-i,load*.16);
    coat(row.data,k+2+i,load*(.11+.39*run+.16*earth));
    coat(row.data,k+3-i,load*.075);
  }

  slide(target,t,hipSide,hipFront,chestSide,chestFront,soil,hip,chest) {
    if(!target || !(hip>0 || chest>0))return;
    const row=this.record(target,t),k=offset(row,0)+5;
    // Знак вертикальной проекции локальной оси задаёт сторону контакта.
    // Левый и правый край, перед и спинка хранятся раздельно.
    const earth=.52+.48*sat(soil);
    coat(row.data,k,hip*earth*hipSide);
    coat(row.data,k+1,-hip*earth*hipSide);
    coat(row.data,k+2,hip*earth*hipFront);
    coat(row.data,k+3,-hip*earth*hipFront);
    coat(row.data,k+4,chest*earth*chestSide);
    coat(row.data,k+5,-chest*earth*chestSide);
    coat(row.data,k+6,chest*earth*chestFront);
    coat(row.data,k+7,-chest*earth*chestFront);
  }

  show(clock,source=this) {
    for(const target of this.shown)target.fill(0);
    this.shown.clear();
    if(!source)return;
    for(const [target,row] of source.rows) {
      for(let i=0;i<row.count;i++) {
        const k=offset(row,i);
        if(row.data[k]>clock+.0001)continue;
        for(let j=0;j<12;j++)target[j]=row.data[k+j+1];
        this.shown.add(target);
        break;
      }
    }
  }

  // Архиву нужна ещё и последняя запись перед началом эпизода.
  // Даже если за весь отрезок игрок простоял у штанги.
  excerpt(first,last) {
    const rows=new Map();
    let bytes=0;
    for(const [target,row] of this.rows) {
      let n=0,start=0;
      for(let i=0;i<row.count;i++) {
        const k=offset(row,i);
        if(row.data[k]>last+.0001)continue;
        start=i;
        n++;
        if(row.data[k]<=first)break;
      }
      if(!n)continue;
      const data=new Float32Array(n*stride);
      for(let j=0;j<n;j++) {
        const k=offset(row,start-j);
        data.set(row.data.subarray(k,k+stride),j*stride);
      }
      rows.set(target,{data,count:n,next:0});
      bytes+=data.byteLength;
    }
    if(rows.size)return {rows,bytes};
  }
}
