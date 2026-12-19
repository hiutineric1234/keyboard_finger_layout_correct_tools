import { applyHomography, computeHomography } from './homography.js';

const anchors = [[0,0],[9,0],[9.75,2],[.75,2]].map(([x,y]) => ({x,y}));

// Look for regularly spaced keycap gaps in the rectified keyboard plane.
// Search locally: repeating keys make absolute row/column identity ambiguous.
export function fitKeyboard(image, corners) {
  const {width:w,height:h,data} = image;
  const H = computeHomography(anchors, corners);
  if (!H || w < 100 || h < 60) return null;
  const gray = new Uint8Array(w*h);
  for (let i=0; i<gray.length; i++) gray[i]=(data[4*i]+2*data[4*i+1]+data[4*i+2])>>2;
  function sample(x,y) {
    const p=applyHomography(H,{x,y});
    if (!p || p.x<0 || p.y<0 || p.x>=1 || p.y>=1) return NaN;
    return gray[Math.floor(p.y*h)*w+Math.floor(p.x*w)];
  }
  function solve(vertical) {
    const profiles=[];
    for(let r=0;r<(vertical?3:4);r++) {
      for(let k=0;k<(vertical?9:10);k++) {
        const x=vertical?k+.5+[0,.25,.75][r]:k+.35;
        const y=vertical?r:r-.5;
        const scores=[];
        for(let i=-24;i<=24;i++) {
          let total=0;
          for(let j=-3;j<=3;j++) {
            const read=d=>vertical?sample(x+i/40+d,y+j*.087):sample(x+j*.087,y+i/40+d);
            const gap=read(0), a=read(-.19)-gap, b=read(.19)-gap;
            // Both sides should contrast with the gap. Cap outliers from legends.
            if(a*b>0) total+=Math.min(80,Math.abs(a),Math.abs(b));
          }
          scores.push(total/7);
        }
        profiles.push({x:x-4.875,y:y-1,scores});
      }
    }
    let best={score:0};
    for(let shift=-14;shift<=14;shift++)
      for(let sx=-6;sx<=6;sx++)
        for(let sy=-5;sy<=5;sy++) {
          const dx=sx*(vertical?.02:.01),dy=sy*(vertical?.03:.04);
          let sum=0,hits=0;
          for(const p of profiles) {
            const i=24+Math.round(shift+40*(p.x*dx+p.y*dy));
            const value=(p.scores[i]||0)*.5+((p.scores[i-1]||0)+(p.scores[i+1]||0))*.25;
            sum+=value;
            if(value>=12) hits++;
          }
          const score=sum/profiles.length-.07*(Math.abs(shift)+Math.abs(sx)+Math.abs(sy));
          if(score>best.score && hits>=profiles.length*.48) best={score,dx,dy,shift:shift/40};
        }
    return best.score>=10?best:null;
  }
  const X=solve(true),Y=solve(false);
  if(!X || !Y) return null;
  const result=anchors.map(({x,y})=>{
    const delta=p=>p.shift+p.dx*(x-4.875)+p.dy*(y-1);
    return applyHomography(H,{x:x+delta(X),y:y+delta(Y)});
  });
  return result.every(p=>p && p.x>0 && p.x<1 && p.y>0 && p.y<1)?result:null;
}
