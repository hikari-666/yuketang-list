// Build-time only; nothing here is imported into the host site.
import { Euler, Matrix4, Quaternion } from 'three';
import { formatHex, interpolate } from 'culori';
import { spring } from 'motion';
export const buildTokens = () => {
  const poses = { petal: [], helix: [], star: [] };
  const round = value => Number(value.toFixed(4));
  for (let i = 0; i < 18; i++) {
    const a = i * Math.PI / 9, b = i * Math.PI / 4.3, r = i % 2 ? 35 : 56;
    // CSS and Three.js Matrix4 both serialize column-major 4x4 matrices.
    const add = (shape, x, y, z, rx, ry, rz) => {
      const q = new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'ZXY'));
      const m = new Matrix4().makeRotationFromQuaternion(q).elements.map(round);
      poses[shape].push([round(x), round(y), round(z), 'matrix3d(' + m.join(',') + ')']);
    };
    add('petal', 38*Math.sin(a), -38*Math.cos(a), 9*Math.cos(a*3),
      .36+.36*Math.cos(a*3), .35+.32*Math.sin(a*2), a);
    add('helix', 45*Math.cos(b), 5.7*(i-8.5), 45*Math.sin(b),
      .12, -b, .35);
    add('star', r*Math.sin(a), -r*Math.cos(a), 8*Math.cos(2*a),
      i % 2 ? .68 : .32, i % 2 ? -.31 : .41, a+(i % 2 ? .77 : -.22));
  }
  const palettes = {};
  for(const [name,base,accent] of [['glacier','#51a7ea','#5153c8'],['mint','#45c6a2','#08756c'],['dusk','#ad8bf1','#8247ac']]){
    const mix=(a,b,t)=>formatHex(interpolate([a,b],'oklab')(t));
    palettes[name]={accent, edge:mix(base,'#ffffff',.71), soft:mix(base,'#e9f3ff',.54),
      shadow:mix(base,'#101827',.83), haze:mix(base,accent,.38), bright:mix(base,'#ffffff',.42)};
  }
  const s = spring({keyframes:[0,1],stiffness:220,damping:19,mass:.85});
  const values=Array.from({length:19},(_,i)=>round(s.next(30*i).value));
  values[0]=0;values[values.length-1]=1;
  return {poses,palettes,ease:'linear('+values.join(',')+')'};
};
