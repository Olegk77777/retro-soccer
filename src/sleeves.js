// В исходной Т-позе рука направлена вдоль X. Радиус рукава и складки
// строятся до привязки к костям, поэтому локоть сгибается вместе с тканью.
// Цвет рубашки и манжеты берём с карты формы того же футболиста.
import { CONFIG } from './config.js';

export function dressPlayers(players,style) {
  for(const p of players) {
    p.sleeve.value=p.isKeeper ? 1 : style==='winter' ? 2 : style==='long' ? 1 : 0;
  }
}

export function sleeveShader(shader,mat) {
  shader.uniforms.uSleeve=mat.userData.sleeve;
  shader.uniforms.uSleeveMap={value:mat.userData.kit};
  shader.uniforms.uKnitLight={value:CONFIG.player.emissive.kit};
  const common='uniform float uSleeve; varying vec3 vArm;\n';
  shader.vertexShader=common+shader.vertexShader.replace('#include <begin_vertex>',/* glsl */`
    #include <begin_vertex>
    float xArm=abs(position.x);
    vArm=vec3(0.);
    if (uSleeve>.5 && xArm>.3 && position.y>1.2) {
      float center=1.451-(xArm-.391)*.047;
      vec2 radius=position.yz-vec2(center,0.);
      vArm=vec3(xArm,radius);
      if(xArm<.78) {
        float taper=smoothstep(.46,.76,xArm);
        float pleat=sin(139.*xArm+27.*position.z)+.63*sin(211.*xArm-42.*position.y);
        float slack=(.014-.005*taper)+.0035*pleat;
        slack+=.008*exp(-abs(xArm-.679)*35.);
        transformed.yz+=normalize(radius)*mix(slack,.006,smoothstep(.70,.737,xArm));
      } else if(uSleeve>1.5) {
        transformed+=normal*.0026;
      }
    }`);
  shader.fragmentShader=common+'#define LONG_SLEEVES\nuniform sampler2D uSleeveMap; uniform float uKnitLight;\n'+
    shader.fragmentShader.replace('#include <color_fragment>',/* glsl */`
      #include <color_fragment>
      bool covered=vArm.x>.30 && (vArm.x<.77 || uSleeve>1.5);
      if(covered) {
        float x=vArm.x;
        float rib=atan(vArm.y,vArm.z);
        float weave=cos(x*380.+rib*.6)*cos(rib*32.);
        vec3 fabric;
        if(x<.77) {
          float cuff=smoothstep(.721,.725,x);
          vec2 clothUV=vec2(mix(.038+.13*smoothstep(.39,.74,x),.224,cuff),.625+rib*.036);
          fabric=textureLod(uSleeveMap,clothUV,1.).rgb;
          float fold=x+.21*vArm.z;
          fabric*=1.+.117*sin(142.*fold)+.073*sin(213.*x-34.*vArm.y);
          fabric*=1.-.22*exp(-123.*abs(x-.721))-.31*exp(-82.*abs(x-.405));
          fabric*=1.+.069*cuff*cos(rib*42.);
        } else {
          // Тонкие шерстяные перчатки полевого. У вратаря отдельная
          // объёмная перчатка с собственной ладонью и защитой запястья.
          fabric=vec3(.022,.039,.094)*(1.+.23*cos(330.*x)*(1.-smoothstep(.79,.81,x)));
          fabric+=vec3(.036,.040,.048)*exp(-450.*abs(x-.79));
        }
        #if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
          fabric*=vColor.rgb;
        #endif
        diffuseColor.rgb=fabric*(1.+.042*weave);
        totalEmissiveRadiance=diffuseColor.rgb*uKnitLight;
      }`);
}
