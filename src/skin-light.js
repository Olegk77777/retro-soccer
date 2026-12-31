// Свет на живой коже: лицо, шея, руки, колени.
//
// От ткани кожу отличают две вещи. Часть света входит внутрь и выходит рядом,
// красный проходит дальше синего, поэтому граница тени мягкая и тёплая, а
// тень от носа розовеет по краю. Сверху лежит плёнка жира и пота, она
// отражает лампу двумя слоями: широким матовым и узким влажным. Функция одна
// для солнца, четырёх мачт и студии альбома. Она подменяет прямой свет
// материала, отдельных бликов поверх неё нет, и двоиться им не с чем.
//
// Нос, брови и подбородок закрывают лампу от щеки и шеи. Карты теней в матче
// нет, поэтому при загрузке для каждой точки головы запоминается высота
// рельефа вокруг неё в восьми сторонах. Лампа ниже этого порога не видна.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { skinMap } from './jawline.js';

export const skinRig={
  uSkinSoft:{value:new THREE.Vector4()},   // полутень красного, зелёного, синего; доля на ровном месте
  uSkinGloss:{value:new THREE.Vector4()},  // широкий и узкий лепестки, доля широкого, F0
  uSkinBalance:{value:0},                  // насколько гасится оттенок лампы на коже
  uSkinAir:{value:new THREE.Vector4()},    // запас рассеянного света днём, бледность до телевизора на свету и в тени, доля синего в тени
  uSkinRise:{value:null},                  // пороги рельефа головы
  uSkinGrid:{value:new THREE.Vector3()},   // ось головы, низ и шаг строк развёртки
};

export function initSkin() {
  const S=CONFIG.player.skinLight;
  skinRig.uSkinSoft.value.set(...S.soft,S.flat);
  skinRig.uSkinGloss.value.set(S.rough**4,S.oil**4,S.matte,S.mirror);
  skinRig.uSkinBalance.value=S.balance;
  skinRig.uSkinAir.value.set(S.sky,...S.pale);
}

// Шаги в метрах. Ближе 4 мм рельеф уже есть в самой нормали.
const REACH=[.004,.0065,.010,.0145,.020,.027,.036,.047,.061,.080], SIDES=8;

/** Высота рельефа вокруг каждой точки головы, синус угла в восьми сторонах. */
export function faceHorizon({map,cols,rows,step}) {
  const w=cols+1, out=new Float32Array(w*rows*SIDES).fill(-1);
  const row=j=>Math.max(0,Math.min(rows-1,j))*w;
  for(let side=0;side<SIDES;side++) {
    const c=Math.cos(side*Math.PI/4), s=Math.sin(side*Math.PI/4);
    for(const d of REACH) {
      const up=s*d, shift=Math.floor(up/step), t=up/step-shift;
      for(let j=0;j<rows;j++) {
        const a=row(j+shift), b=row(j+shift+1);
        for(let i=0;i<w;i++) {
          const r=map[j*w+i], turn=c*d/r;
          // За лицом и затылком развёртка продолжается зеркально.
          let u=Math.abs(i+turn*cols/Math.PI);
          if(u>cols)u=2*cols-u;
          const n=Math.min(cols-1,Math.floor(u)), f=u-n;
          const q=(map[a+n]*(1-f)+map[a+n+1]*f)*(1-t)+(map[b+n]*(1-f)+map[b+n+1]*f)*t;
          const x=q*Math.sin(turn), rise=q*Math.cos(turn)-r, at=(j*w+i)*SIDES+side;
          const sine=rise/Math.sqrt(x*x+up*up+rise*rise);
          if(sine>out[at])out[at]=sine;
        }
      }
    }
  }
  return out;
}

/**
 * Готовит голову к свету: рельеф для собственных теней и кривизна кожи.
 * Кривизна ложится в свободный канал цвета вершин. На носу, губах и ушах
 * полутень широкая, на лбу и щеке почти нет.
 */
export function prepareSkin(geo) {
  const grid=skinMap(geo), {rows,cols,low,step,axis}=grid, w=cols+1;
  const rise=faceHorizon(grid), data=new Uint8Array(w*rows*SIDES);
  // Четыре стороны в нижней половине картинки, четыре в верхней.
  for(let i=0;i<w*rows;i++) for(let k=0;k<SIDES;k++)
    data[((k>>2)*w*rows+i)*4+(k&3)]=Math.round((rise[i*SIDES+k]*.5+.5)*255);
  const map=new THREE.DataTexture(data,w,rows*2);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  skinRig.uSkinRise.value=map;
  skinRig.uSkinGrid.value.set(axis,low,step);

  const {position:p,normal:n,color}=geo.attributes, index=geo.index.array;
  if(color?.itemSize!==4) return;
  const sum=new Float32Array(p.count), all=new Float32Array(p.count);
  for(let k=0;k<index.length;k++) {
    const a=index[k], b=index[k%3===2 ? k-2 : k+1];
    const x=p.getX(b)-p.getX(a), y=p.getY(b)-p.getY(a), z=p.getZ(b)-p.getZ(a), l=x*x+y*y+z*z;
    if(l<1e-10) continue;
    // Вес растёт с длиной ребра: на частых рядах шум округления нормалей
    // иначе рисует поперёк шеи тонкие розовые нити.
    const bend=Math.abs((n.getX(b)-n.getX(a))*x+(n.getY(b)-n.getY(a))*y+(n.getZ(b)-n.getZ(a))*z);
    sum[a]+=bend; all[a]+=l; sum[b]+=bend; all[b]+=l;
  }
  // На шве развёртки у точки две копии, соседи у каждой только со своей
  // стороны. Без общей суммы посреди подбородка видна светлая нить.
  const twins=new Map();
  for(let i=0;i<p.count;i++) {
    const key=p.getX(i)+'/'+p.getY(i)+'/'+p.getZ(i), first=twins.get(key);
    if(first===undefined) twins.set(key,i);
    else { sum[first]+=sum[i]; all[first]+=all[i]; sum[i]=-first-1; }
  }
  // Радиус 14 мм и меньше считаем полной кривизной.
  for(let i=0;i<p.count;i++) {
    const k=sum[i]<0 ? -sum[i]-1 : i;
    color.setW(i,Math.min(1,.014*sum[k]/(all[k]||1)));
  }
}

const pars=/* glsl */`
  uniform vec4 uSkinSoft,uSkinGloss;
  uniform float uSkinBalance;
  uniform vec4 uSkinAir;
  vec3 skinWidth=vec3(1.e-3);   // полуширина полутени по каналам
  mat3 skinNormal=mat3(0.);     // нормаль для красного, зелёного и синего
  vec2 skinLobe=vec2(1.);       // квадраты шероховатости двух лепестков
  float skinOil=0., skinThin=0., skinSky=1., skinAir=1.;
  #ifdef FACE_DETAIL
    uniform sampler2D uSkinRise;
    uniform vec3 uSkinGrid;
    vec4 skinRiseA=vec4(-1.), skinRiseB=vec4(-1.);
    vec3 skinOut=vec3(0.), skinTurn=vec3(0.), skinUp=vec3(0.);
    float skinShade=0., skinHair=0.;
    // Край тени у красного шире: свет подходит под кожей с освещённой стороны.
    vec3 skinOpen(vec3 L) {
      if(skinShade<=0.) return vec3(1.);
      vec3 l=vec3(dot(L,skinTurn),dot(L,skinUp),dot(L,skinOut));
      vec4 c=vec4(l.x,(l.x+l.y)*.70711,l.y,(l.y-l.x)*.70711)/(length(l.xy)+1.e-4);
      vec4 a=max(vec4(0.),c-.70711), b=max(vec4(0.),-c-.70711);
      float rise=(dot(a,skinRiseA)+dot(b,skinRiseB))/(dot(a+b,vec4(1.))+1.e-5);
      vec3 soft=vec3(.135,.095,.08);
      return mix(vec3(1.),smoothstep(rise-soft,rise+soft*.7,vec3(l.z)),skinShade);
    }
  #endif
  // Оператор держит тон кожи: тёплая и холодная мачты окрашивают лицо слабее,
  // чем форму. Иначе у тёплых ворот оно становится апельсиновым.
  vec3 skinTone(vec3 light) {
    return mix(light,vec3(dot(light,vec3(.27,.63,.10))),uSkinBalance);
  }
  vec3 skinFade(vec3 c,float share) { return mix(c,vec3(dot(c,vec3(.2126,.7152,.0722))),share); }
  void RE_Indirect_Skin(const in vec3 irradiance,const in vec3 geometryPosition,const in vec3 geometryNormal,
      const in vec3 geometryViewDir,const in vec3 geometryClearcoatNormal,const in LambertMaterial material,inout ReflectedLight reflectedLight) {
    reflectedLight.indirectDiffuse+=skinAir*skinSky*skinTone(irradiance)*BRDF_Lambert(material.diffuseColor);
  }
  void RE_Direct_Skin(const in IncidentLight directLight,const in vec3 geometryPosition,const in vec3 geometryNormal,
      const in vec3 geometryViewDir,const in vec3 geometryClearcoatNormal,const in LambertMaterial material,inout ReflectedLight reflectedLight) {
    vec3 L=directLight.direction, open=vec3(1.), lamp=skinTone(directLight.color);
    #ifdef FACE_DETAIL
      open=skinOpen(L);
    #endif
    // Косинус, размытый узким колоколом: на свету и в тени прежний Ламберт,
    // между ними плавный переход своей ширины у каждого цвета. За краем
    // перехода света нет совсем, иначе вся теневая щека уходит в рыжий.
    vec3 nl=L*skinNormal, edge3=clamp(.5+.5*nl/skinWidth,0.,1.);
    vec3 lit=edge3*(nl+skinWidth*(1.-edge3))*open;
    // Ухо и крыло носа просвечивают, когда лампа за ними.
    float behind=max(0.,.34-nl.x);
    lit+=skinThin*behind*behind*vec3(.21,.075,.045);
    reflectedLight.directDiffuse+=lamp*lit*BRDF_Lambert(material.diffuseColor);
    float facing=dot(geometryNormal,L);
    #ifdef FACE_DETAIL
      if(skinHair>0.) {
        // Короткие волосы лежат вдоль головы. Полоса блика у них та же, что
        // у стрижки над ними.
        float along=dot(skinUp,normalize(L+geometryViewDir));
        reflectedLight.directSpecular+=lamp*skinHair*smoothstep(-.26,.89,facing)*exp2(-46.*along*along);
      }
    #endif
    if(facing>0. && skinOil>0.) {
      vec3 H=normalize(L+geometryViewDir);
      float nh=saturate(dot(geometryNormal,H)), lh=max(.42,dot(L,H));
      vec2 k=nh*nh*(skinLobe-1.)+1.;
      float gloss=dot(vec2(uSkinGloss.z,1.-uSkinGloss.z),skinLobe/(k*k));
      float edge=1.-lh, fresnel=uSkinGloss.w+(1.-uSkinGloss.w)*edge*edge*edge*edge*edge;
      reflectedLight.directSpecular+=lamp*open.g*
        (facing*skinOil*gloss*fresnel*RECIPROCAL_PI/(4.*lh*lh));
    }
  }
  #undef RE_Direct
  #define RE_Direct RE_Direct_Skin
  #undef RE_IndirectDiffuse
  #define RE_IndirectDiffuse RE_Indirect_Skin
`;

// Общая часть: ширина полутени и сглаживание блика. На мелком рельефе и на
// краю силуэта нормаль меняется быстрее пикселя, узкий лепесток там искрит.
// Поры мельче пикселя рассеивают его так же, поэтому издали блик шире и тише.
const begin=studio=>/* glsl */`
  {
    ${studio ? '' : `// Телевизор сильнее всего разгоняет тёплые тона: на экране отношение
    // красного к синему у кожи вдвое выше, чем на снимке. До него она бледнее.
    // Светлую кожу ночью и так остужают холодные мачты.
    float faded=uSkinAir.y*skinPale*(1.-.75*uFlood*smoothstep(.15,.28,dot(diffuseColor.rgb,vec3(.2126,.7152,.0722))));
    diffuseColor.rgb=skinFade(diffuseColor.rgb,faded);
    totalEmissiveRadiance=skinFade(totalEmissiveRadiance,faded);
    material.diffuseColor=diffuseColor.rgb;
    // Форма рядом ловит небо и скользящим отблеском ткани, и ворсом. Коже
    // в тени нужен тот же уровень, иначе лицо проваливается под воротник.
    skinAir=mix(uSkinAir.x,1.,max(uFlood,skinRoot));`}
    skinWidth=max(vec3(1.e-3),1.6*uSkinSoft.rgb*skinCurve);
    vec3 N=normalize(nonPerturbedNormal);
    skinNormal=mat3(normalize(mix(normal,N,.86)),normalize(mix(normal,N,.56)),normalize(mix(normal,N,.28)));
    vec3 nx=dFdx(normal), ny=dFdy(normal);
    float spread=min(.17,.42*(dot(nx,nx)+dot(ny,ny)));
    skinLobe=min(vec2(1.),mix(uSkinGloss.xy,vec2(.18,.12),skinDry)*mix(vec2(1.),vec2(.72,.26),skinWet)+vec2(0.,.034)*skinBlur+spread);
    // В глубине складок глухую тень подкрашивает свет, прошедший сквозь кожу.
    vec3 shade=max(vColor.rgb,vec3(.05));
    totalEmissiveRadiance*=shade;
    material.diffuseColor*=pow(shade,vec3(-.26,-.13,-.08));
  }
`;

const face=/* glsl */`
  float flesh=(1.-max(eye,inner))*step(-.5,vFace.w);
  float skinNear=flesh*close;
  // Губы и полость рта телевизор уводит в малиновый, а светлую радужку в
  // кислотную зелень. Их бледним сильнее.
  float skinPale=flesh*(1.-rooted)*(1.+.9*vermilion)+1.9*inner+1.9*eye, skinRoot=rooted;
  // В тени рыжеют и тёмные корни волос, русые остаются в цвет прядей.
  float skinDusk=min(1.,skinPale+rooted*(1.-smoothstep(.02,.06,uHairRoot.g)));
  float skinCurve=flesh*mix(uSkinSoft.w,1.,vColor.a);
  float skinWet=clamp(max(uWet,.55*uAct.w)+.8*wetLip,0.,1.);
  float skinDry=clamp(.85*stubble+.6*ear,0.,1.), skinBlur=smoothstep(.06,.6,mm);
  // Лоб, спинка носа и скулы жирнее щёк. Веки, ухо и бока головы почти матовые.
  skinOil=flesh*mix(.62,1.5,smoothstep(.16,.74,faceTexel.a))*(1.-.55*socket)*(1.-.5*stubble)*(1.-.62*ear)
    *(1.-.5*fuzz)*sweat*(1.+.45*skinWet)*smoothstep(.30,.85,vColor.g)*(1.-.94*rooted)*(1.-.5*uGrowth.z*grow)
    *(1.-.5*smoothstep(.95,1.4,xx)*smoothstep(-75.,-50.,h));
  if(skinNear>.004) {
    vec3 R=normalize(vRight), U=normalize(vUp), F=cross(R,U);
    float side=vRest.x<0. ? -1. : 1.;
    float turn=atan(abs(vRest.x),vRest.z-uSkinGrid.x), row=(vRest.y-uSkinGrid.y)/uSkinGrid.z;
    vec2 size=vec2(textureSize(uSkinRise,0));
    vec2 cell=vec2(turn*RECIPROCAL_PI*(size.x-1.)+.5,clamp(row,0.,.5*size.y-1.)+.5)/size;
    skinRiseA=texture2D(uSkinRise,cell)*2.-1.;
    skinRiseB=texture2D(uSkinRise,cell+vec2(0.,.5))*2.-1.;
    skinOut=side*sin(turn)*R+cos(turn)*F;
    skinTurn=side*cos(turn)*R-sin(turn)*F;
    skinUp=U;
    skinHair=skinNear*sheen*.012;
    skinShade=skinNear*(1.-smoothstep(1.735,1.765,vRest.y));
    // Небо светит сверху. Под бровью, носом, губой и челюстью его закрывает
    // само лицо, и в тени трибуны у головы остаётся объём.
    skinSky=1.-.42*skinShade*smoothstep(-.12,.80,.5*skinRiseA.z+.25*(skinRiseA.y+skinRiseA.w));
    // Край ушной раковины и крыло носа тоньше полусантиметра.
    float rim=smoothstep(.0775,.086,abs(vRest.x))*step(1.645,vRest.y);
    skinThin=skinNear*(.45*rim*(1.-.6*ear)+.4*bell((h+34.)/8.)*bell((xx-.17)/.09));
  }
`;

const limb=/* glsl */`
  float skinNear=covered ? 0. : skinClose, skinPale=covered ? 0. : 1., skinRoot=0., skinDusk=skinPale;
  float skinCurve=covered ? 0. : (vDigit.x>.1 ? .95 : .52);
  float skinWet=uWet, skinDry=.22*(1.-nailLight), skinBlur=1.-.7*skinFine;
  skinOil=covered ? 0. : (.74+.9*nailLight)*(1.+.45*skinWet)*smoothstep(.30,.85,vColor.g);
`;

// Контур от солнца или мачты за спиной.
const contour=/* glsl */`
    float body=smoothstep(0.,.05,skinOil);
    float back=uRimSun.w*solarKey*max(0.,dot(geometryNormal,uRimSun.xyz))*pow(saturate(-dot(uRimSun.xyz,geometryViewDir)),uRim.z);
    if(uFlood>0.) for(int i=0;i<4;i++) {
      vec3 L=normalize(uRimMast[i]+vViewPosition);
      back+=uRimW[i]*uFlood*pools[i]*max(0.,dot(geometryNormal,L))*pow(saturate(-dot(L,geometryViewDir)),uRim.z);
    }
    back=min(uRimMax,back*pow(1.-nv,uRim.y)*uRim.x*uRimScale);
    #ifdef FACE_DETAIL
      back*=body*(1.-.87*ear);
    #endif
    gleam+=back*uRimColor*mix(vec3(1.),diffuseColor.rgb,uRim.w);
`;

// После всех ламп: сам блик, контур и отражение того, что вокруг.
const end=studio=>/* glsl */`
  {
    float nv=saturate(dot(geometryNormal,geometryViewDir));
    vec3 gleam=min(reflectedLight.directSpecular,vec3(1.25));
    ${studio ? '' : `// В густой тени телевизор срезает синий до нуля и прижимает зелёный,
    // смуглая кожа там рыжеет. Чем темнее место, тем спокойнее его цвет.
    // Ночью у эфира контраст выше: поправка сильнее, но только в самой темноте,
    // иначе светлое лицо рядом с яркой формой становится пепельным.
    vec3 seen=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse+totalEmissiveRadiance;
    float level=dot(seen,vec3(.2126,.7152,.0722)), dusk=skinDusk*(1.-smoothstep(.02,.20-.07*uFlood,level));
    vec3 calm=mix(seen,vec3(level),uSkinAir.z*(1.+uFlood)*dusk);
    calm.b+=max(0.,calm.g-calm.b)*uSkinAir.w*(1.-.45*uFlood)*dusk;
    reflectedLight.indirectDiffuse+=calm-seen;`}
    ${studio ? '' : contour}
    if(skinNear>.004) {
      vec3 ray=inverseTransformDirection(reflect(-geometryViewDir,geometryNormal),viewMatrix);
      #if NUM_POINT_LIGHTS > 0
        // Кожа отражает размыто, градусов на двадцать вокруг луча. С одним
        // лучом край крыши ложился на щёку и шею чёткой линией.
        vec3 around=vec3(0.);
        for(int k=-1;k<2;k++) around+=stadiumRadiance(vStadium,normalize(ray+vec3(0.,.42*float(k),0.)),1.2);
        around=skinTone(around/3.);
      #else
        // В студии вместо чаши стадиона мягкий белый потолок. Ниже него темно,
        // иначе по нижнему краю подбородка идёт светлая нить.
        vec3 around=mix(vec3(.05,.06,.08),vec3(.46,.50,.56),uDay)*smoothstep(0.,.8,ray.y);
      #endif
      float grazing=1.-nv; grazing*=grazing; grazing*=grazing*(1.-nv);
      reflectedLight.indirectDiffuse+=skinNear*skinOil*skinSky*around*(.048+.34*grazing);
    }
    reflectedLight.directDiffuse+=gleam;
  }
`;

/**
 * Врезает кожу в материал Ламберта. Переменные лица и рук готовят gaze.js и
 * sleeves.js. В студии альбома и афиши стадиона нет: ни дождя, ни мачт.
 */
export function skinLight(shader,head,studio=false) {
  Object.assign(shader.uniforms,skinRig);
  shader.fragmentShader=(studio ? 'const float uWet=0., uDay=1.;\n' : '')+shader.fragmentShader
    .replace('#include <lights_lambert_pars_fragment>','#include <lights_lambert_pars_fragment>\n'+pars)
    .replace('#include <lights_lambert_fragment>','#include <lights_lambert_fragment>\n'+(head?face:limb)+begin(studio))
    .replace('#include <lights_fragment_end>','#include <lights_fragment_end>\n'+end(studio));
}
