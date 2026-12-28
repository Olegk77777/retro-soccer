// Кольцевой буфер коротких звуков поля. Вместо аудиоданных храним
// время контакта, силу и параметры тембра. Для каждого ракурса свой старт.
export class FieldTrack {
  constructor(capacity) {
    this.events=new Array(capacity);
    this.end=0;
    this.next=0;
  }

  write(time,play,level,detail=false) {
    this.events[this.end++ % this.events.length]={time,play,level,detail};
  }

  seek(time) {
    this.next=Math.max(0,this.end-this.events.length);
    while(this.next<this.end && this.events[this.next%this.events.length].time<time-1e-6) {
      this.next++;
    }
  }

  through(time) {
    while(this.next<this.end) {
      const event=this.events[this.next%this.events.length];
      if(event.time>time+1e-6) break;
      this.next++;
      event.play(event.level,event.detail);
    }
  }
}
