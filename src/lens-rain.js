// Защитное стекло эфирной камеры. Как в glass-bead и Sunshower у Krugliak
// Engine, вода задерживается на стекле, вытягивается при срыве и оставляет
// часть объёма по пути. Движение задаётся временем матча, без интеграции по кадрам.
import { sequence } from './match-random.js';

const unit=x=>Math.max(0,Math.min(1,x));

export class LensRain {
  constructor(seed=Math.floor(Math.random()*4294967296)) {
    this.seed=seed;
    this.head=new Float32Array(4);  // колонка, высота от верха, радиус, видимость
    this.track=new Float32Array(4); // начало следа, изгиб, наклон, вытяжение
  }

  update(seconds,aspect) {
    const h=this.head, p=this.track;
    h[3]=0;
    if(seconds<0)return;
    // Между попаданиями от 22 до 46 с. Первый раз стекло намокает
    // вскоре после розыгрыша. Свой поток случайных чисел у каждой капли.
    const n=Math.floor(seconds/34);
    if(this.index!==n) {
      const rand=sequence(this.seed+Math.imul(n,0x9e3779b9));
      this.index=n;
      this.start=34*n+4.2+rand()*(n?12:1.7);
      this.duration=3.7+rand()*1.05;
      h[0]=.5+(rand()<.5?-1:1)*(.255+.128*rand());
      this.radius=.0135+.005*rand();
      p[0]=.082+.165*rand();
      p[1]=6.28*rand();
      p[2]=.05*(rand()-.5);
      this.pin=.28+.09*rand();
      this.release=.58+.075*rand();
      this.run=.15+.12*rand();
    }
    const t=(seconds-this.start)/this.duration;
    if(t<=0 || t>=1)return;
    // Прилипание, разгон и торможение. Дистанцию получаем из площади
    // под графиком скорости, поэтому на границах нет скачка положения.
    let distance=0, speed=0;
    const slip=(start,end,length)=>{
      const k=unit((t-start)/(end-start));
      const ramp=.22, pace=length/(1-ramp);
      const ease=u=>u*u/(2*ramp);
      distance+=k<ramp ? pace*ease(k) : k>1-ramp ? length-pace*ease(1-k) : pace*(k-ramp/2);
      speed+=pace*Math.min(k/ramp,1,(1-k)/ramp)/((end-start)*this.duration);
    };
    slip(.085,this.pin,this.run);
    slip(this.pin+.058,this.release-.036,.29);
    slip(this.release,1,1.25-p[0]-this.run-.29);
    const age=t*this.duration;
    const settle=Math.sin(36*age)*Math.exp(-age*12);
    h[1]=p[0]+distance;
    h[2]=this.radius*Math.min(1,aspect)*(.84+.16*unit(age/.18))*(1-.105*distance);
    h[3]=unit(age/.065)*unit((1-t)/.1);
    p[3]=1.04+.53*unit(speed/.52)-.24*settle;
  }
}

// Преломляем текущую линейную картинку до экспозиции и зерна. Ось Y
// у дорожки направлена вниз, у кадра и оптической нормали — вверх.
export const lensRainGLSL=/* glsl */`
  uniform vec4 uBead, uTrack;
  uniform vec3 uSky[4];

  vec3 wetLens(vec3 picture,vec2 uv) {
    vec2 at=vec2(uv.x,1.-uv.y);
    float r=uBead.z, y=at.y-uBead.y;
    if(abs(at.x-uBead.x)>.058 || y>2.*r || y< -14.*r) return picture;
    float s=at.y-uTrack.x, seed=uTrack.y;
    float bend=s*uTrack.z+.0046*sin(s*25.+seed)+.0017*sin(s*58.-seed)+.00049*sin(s*117.+seed);
    float x=(at.x-uBead.x-bend/min(1.6,max(1.,uAspect)))*uAspect/r;
    if(abs(x)>1.55) return picture;
    float stretch=uTrack.w;
    float v=y/(r*stretch);
    float width=(1.+(.115+.20*(stretch-1.))*clamp(v,-1.,1.))/sqrt(stretch);
    vec2 q=vec2(x/width,v);
    float edge=length(q);
    // Объектив наведён на поле, стекло от него в ладони. Край капли
    // расплывается, внутри остаётся размытое пятно света.
    float feather=.52+.48*uTexel.y/r;
    float alpha=1.-smoothstep(1.-feather,1.+.35*feather,edge);
    vec2 metric=vec2(1./uAspect,1.);
    vec3 outColor=picture;

    // По пройденной линии остаётся тонкая плёнка. Вода стягивается в
    // мелкие бусины на неровностях стекла. Они неподвижны относительно кадра.
    if(y<0. && s>0.) {
      float back=-y/r;
      float life=(1.-smoothstep(2.,13.,back))*smoothstep(0.,.6,s/r);
      float lane=s*28.+seed;
      float cell=floor(lane);
      float bead=.135+.10*sin(cell*13.+seed);
      float offset=.28*sin(cell*4.7+seed);
      vec2 beadPos=vec2(x-.14*sin(cell*17.),(fract(lane)-.5+offset)/(28.*r));
      float pearl=1.-smoothstep(0.,bead+.2,length(beadPos));
      float band=.112+.16*exp(-back*.66)+.033*sin(lane*5.);
      float slope=x/band;
      float film=exp(-slope*slope);
      float shift=r*(.59*slope*film+pearl*beadPos.x*4.);
      vec3 trail=texture2D(tDiffuse,uv-metric*vec2(shift,-r*pearl*beadPos.y*4.)).rgb;
      trail*=1.-.26*film-.37*pearl;
      trail+=vec3(.21,.25,.28)*(max(0.,-slope)*film+.24*pearl);
      outColor=mix(picture,trail,life*(.52*film+.47*pearl));
    }
    if(alpha>0.) {
      // У шарового сегмента крутой край и почти плоское дно. Для воды
      // показатель преломления 1,333. Пучок лучей собирает перевёрнутый
      // фрагмент поля, слегка размытый близостью стекла к объективу.
      vec2 slope=vec2(q.x/width,(-q.y+.18*q.x*q.x)/stretch);
      vec3 N=normalize(vec3(slope,sqrt(max(.12,1.19-dot(q,q)))));
      vec3 ray=refract(vec3(0.,0.,-1.),N,.75);
      vec2 center=mix(uv,vec2(.5,.55),.49)+ray.xy*metric*1.53;
      vec2 blur=metric*(.017+.013*edge);
      vec3 field=texture2D(tDiffuse,center).rgb*2.;
      field+=texture2D(tDiffuse,center+blur).rgb;
      field+=texture2D(tDiffuse,center-blur).rgb;
      field+=texture2D(tDiffuse,center+vec2(blur.x,-blur.y)).rgb;
      field+=texture2D(tDiffuse,center+vec2(-blur.x,blur.y)).rgb;
      field=field/6.+.24*texture2D(tBloom,center).rgb;
      float rim=smoothstep(.69,1.03,edge);
      float fresnel=.02+.98*pow(1.-N.z,5.);
      field=mix(field,picture,.5);
      vec3 water=field*(1.-fresnel)*(1.-.36*rim);

      // Светлое небо даёт мягкий серп у основания. Отражения мачт
      // следуют за поворотом камеры, пока сама вода остаётся на стекле.
      float arc=exp(-85.*(edge-.78)*(edge-.78))*smoothstep(.26,.88,q.y);
      float sky=exp(-26.*(N.x+.32)*(N.x+.32)-78.*(N.y-.53)*(N.y-.53));
      float lip=exp(-141.*(edge-.91)*(edge-.91))*smoothstep(.03,.9,q.x-.26*q.y);
      water+=uSky[2]*(.67*sky+1.35*sky*sky+.37*arc+.35*fresnel+.25*lip);
      water+=vec3(.055,.075,.096)*arc;
      if(uFlood>.01) {
        vec3 right=normalize(uToWorld[0].xyz), up=normalize(uToWorld[1].xyz);
        vec3 view=cross(right,up);
        vec3 refl=reflect(-view,N.x*right+N.y*up+N.z*view);
        for(int i=0;i<4;i++) {
          float h=max(0.,dot(refl,normalize(uFloods[i]-uEye)));
          vec3 lamp=i==0 || i==2 ? vec3(1.,.87,.65) : vec3(.72,.84,1.);
          water+=lamp*uFlood*(.22*pow(h,24.)+1.64*pow(h,138.));
        }
      }
      outColor=mix(outColor,water,.66*alpha);
    }
    return mix(picture,outColor,uBead.w);
  }
`;
