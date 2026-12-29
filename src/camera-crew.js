// Тренога стоит на месте. Корпус оператора следует за головкой,
// носок монопода остаётся в траве. Одно значение на человека для
// вращения и ещё одно для оси наклона передаём сразу всей бровке.
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));

export class CameraCrew {
  constructor(people) {
    this.people=people;
    this.pan=new Float32Array(people.length*4);
    this.axes=new Float32Array(people.length*4);
    this.cameras=people.filter(p=>p.tv)
      .sort((a,b)=>Math.atan2(a.cx,a.cz)-Math.atan2(b.cx,b.cz));
    this.update({x:0,y:0,z:0},0);
  }

  // Никакого накопления по кадрам. Наводимся на уже показанный мяч,
  // поэтому при поиске назад и в том же моменте повтора позы совпадут.
  update(ball,time) {
    const {axes,pan}=this;
    for(const p of this.people) {
      const k=p.id*4;
      const dx=ball.x-p.cx,dz=ball.z-p.cz;
      const range=Math.max(1,Math.hypot(dx,dz));
      const phase=time*(.87+.27*Math.sin(p.id*1.6))+p.id*8.7;
      const sweep=p.tv ? 0 : Math.sin(phase)*(p.staff ? .19 : .042);
      const turn=Math.atan2(dx*p.cos-dz*p.sin,dz*p.cos+dx*p.sin);
      const a=p.staff ? clamp(turn*.6+sweep,-.87,.87) : turn+sweep;
      const wanted=p.staff ? 1.2 : Math.max(ball.y,p.tv ? .91 : .55+.35*Math.sin(phase));
      const rise=clamp(Math.atan2(wanted-p.cy,range),-.32,.54);
      const c=pan[k]=Math.cos(a),s=pan[k+1]=Math.sin(a);
      pan[k+2]=Math.cos(rise);
      pan[k+3]=Math.sin(rise);
      const fx=axes[k]=p.sin*c+p.cos*s;
      const fz=axes[k+1]=p.cos*c-p.sin*s;
      axes[k+2]=p.cy;
      axes[k+3]=p.tv ? 1 : 0;
      p.headX=p.cx-fz*p.u+fx*(.115-p.v);
      p.headZ=p.cz+fx*p.u+fz*(.115-p.v);
    }
  }

  // Выбираем точку у боковой линии, с которой хорошо виден решающий
  // эпизод. Оператор не перескакивает на другой штатив вслед за мячом.
  select(tape) {
    const peak=tape.goalFrame>=0?tape.goalFrame:tape.count-1;
    const at=tape._at(peak),x=tape.data[at],z=tape.data[at+2];
    let best=Infinity,index=0;
    for(let i=0;i<this.cameras.length;i++) {
      const p=this.cameras[i];
      const r=Math.hypot(x-p.cx,z-p.cz);
      const line=Math.abs(p.cz)>Math.abs(p.cx)*.86;
      const cost=Math.abs(r-36)+Math.max(0,17-r)*2+(line?0:14)+tape.screening(p,peak);
      if(cost<best){best=cost;index=i;}
    }
    return index;
  }

  bind(shader) {
    shader.uniforms.uPan={value:this.pan};
    shader.uniforms.uAxes={value:this.axes};
    const n=this.people.length;
    shader.vertexShader='uniform vec4 uPan['+n+'],uAxes['+n+'];\n'+shader.vertexShader;
  }
}

// У положительного flag.w остаются флаги. Отрицательный кодирует
// номер человека. Высота определяет долю поворота таза, груди и рук.
export const crewVertex=/* glsl */`
  if(flag.w<0.) {
    int i=int(-flag.w)-1;
    vec4 rot=uPan[i], axis=uAxes[i];
    vec2 q=transformed.xz-flag.xy;
    vec2 v=vec2(q.x*rot.x+q.y*rot.y,q.y*rot.x-q.x*rot.y);
    vec2 plane=vec2(dot(v,axis.xy),transformed.y-axis.z);
    vec2 offset=vec2(plane.x*rot.z-plane.y*rot.w,plane.y*rot.z+plane.x*rot.w)-plane;
    offset*=clamp(flag.z-1.,0.,1.);
    transformed.xz=flag.xy+mix(q,v,min(flag.z,1.))+axis.xy*offset.x;
    transformed.y+=offset.y;
    if(flag.z>2.5) {
      vec3 dir=normalize(cameraPosition-transformed);
      float gleam=max(0.,dot(dir.xz,axis.xy)*rot.z+dir.y*rot.w);
      vColor.rgb+=vec3(.05,.15,.24)*pow(gleam,38.);
    }
  }`;
