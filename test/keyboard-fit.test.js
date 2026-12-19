import test from 'node:test';
import assert from 'node:assert/strict';
import { fitKeyboard } from '../keyboard-fit.js';

const width=360,height=180;
const corners=(pitch,dy)=>[[0,0],[9,0],[9.75,2],[.75,2]].map(([x,y])=>({
  x:(55+(x-4.875)*pitch+117)/width, y:(60+y*24+dy)/height
}));

test('refine approximate key pitch and position for light and dark keyboards',()=>{
  for(const bg of [20,230]){
    const data=new Uint8ClampedArray(width*height*4).fill(bg);
    for(const [row,offset] of [0,.25,.75].entries()){
      for(let col=0;col<10;col++){
        const center=55+(offset+col)*24;
        for(let y=50+24*row;y<=70+24*row;y++){
          data.fill(250-bg,(y*width+center-10)*4,(y*width+center+11)*4);
        }
      }
    }
    const fit=fitKeyboard({width,height,data},corners(22,4));
    assert.ok(fit);
    corners(24,0).forEach((p,i)=>{
      assert.ok(Math.abs(p.x-fit[i].x)*width<3);
      assert.ok(Math.abs(p.y-fit[i].y)*height<3);
    });
  }
});

test('reject blank images without changing the grid',()=>{
  const c=corners(24,0);
  assert.equal(fitKeyboard({width,height,data:new Uint8Array(width*height*4)},c),null);
  assert.deepEqual(c,corners(24,0));
});
