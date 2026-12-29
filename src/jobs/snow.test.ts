import { describe, expect, it, vi } from 'vitest';
import type { ActionId, GameServices, JobContext, JobSnapshot } from '../contracts';
import { createSnowJob, SNOW_ZONE_COUNT, type SnowJobSession, type SnowStripState } from './snow';

function makeContext(onComplete=vi.fn<(snapshot:JobSnapshot)=>void>()):{context:JobContext;onComplete:typeof onComplete}{
  const services:GameServices={
    input:{readActions:()=>new Set(),subscribe:()=>()=>undefined,dispose:()=>undefined},
    render:{canvas:document.createElement('canvas'),attach:()=>undefined,detach:()=>undefined,render:()=>undefined,dispose:()=>undefined},
    saves:{currentProfileId:()=> 'snow-test',markComplete:async()=>undefined,isComplete:()=>false},now:()=>new Date(0),
  };
  return {context:{siteId:'snow',profileId:'snow-test',generation:1,root:document.createElement('div'),services,onComplete},onComplete};
}
function step(session:SnowJobSession,actions:ActionId[],n=1):void{for(let i=0;i<n;i++)session.step(.05,new Set(actions));}
function driveTo(session:SnowJobSession,x:number,z:number,blade:boolean):void{
  for(let i=0;i<500;i++){
    const t=session.getState().truck,dx=x-t.x,dz=z-t.z,dist=Math.hypot(dx,dz);
    if(dist<1.0)return;
    const desired=Math.atan2(dx,dz);let diff=desired-t.heading;while(diff>Math.PI)diff-=Math.PI*2;while(diff< -Math.PI)diff+=Math.PI*2;
    const a:ActionId[]=[];if(blade)a.push('action');if(diff>.08)a.push('left');else if(diff<-.08)a.push('right');if(Math.abs(diff)<.75)a.push('forward');
    session.step(.05,new Set(a));
  }
  throw new Error(`Could not drive to ${x}, ${z}`);
}
function sweep(session:SnowJobSession,s:SnowStripState):void{
  driveTo(session,s.x,s.z,true);
  // A stationary blade pass clears the strip when the blade is aligned over it.
  const t=session.getState().truck;const desired=Math.atan2(s.x-t.x,s.z-t.z);let diff=desired-t.heading;while(diff>Math.PI)diff-=Math.PI*2;while(diff< -Math.PI)diff+=Math.PI*2;
  for(let i=0;i<30&&Math.abs(diff)>.06;i++){const a:ActionId[]=['action'];if(diff>0)a.push('left');else a.push('right');session.step(.05,new Set(a));const v=session.getState().truck;diff=desired-v.heading;while(diff>Math.PI)diff-=Math.PI*2;while(diff< -Math.PI)diff+=Math.PI*2;}
  step(session,['action'],2);
}

describe('Snow Ridge rescue',()=>{
  it('keeps snow with the blade up and does not award a checkpoint by driving through it',()=>{
    const {context,onComplete}=makeContext(),session=createSnowJob(context),initial=session.getState().strips.filter(s=>s.group==='zone1').length;
    driveTo(session,-11,16,false);
    expect(session.getState().strips.filter(s=>s.group==='zone1'&&s.cleared)).toHaveLength(0);
    expect(session.getState().zonesCleared).toBe(0);
    driveTo(session,0,-20,false);
    expect(session.snapshot().complete).toBe(false);expect(onComplete).not.toHaveBeenCalled();
    expect(initial).toBe(6);session.dispose();
  });

  it('requires all strips in all three zones and the truck approach before summit contact wins',()=>{
    const {context,onComplete}=makeContext(),session=createSnowJob(context);
    // Visiting the summit early is not enough, even with no clock running.
    driveTo(session,0,-20,false);expect(session.snapshot().complete).toBe(false);
    const strips=session.getState().strips;
    for(const s of strips.filter(s=>s.group!=='truckApproach'))sweep(session,s);
    expect(session.getState().zonesCleared).toBe(SNOW_ZONE_COUNT);
    expect(session.getState().clearedApproach).toBe(0);
    driveTo(session,0,-20,false);expect(session.snapshot().complete).toBe(false);
    for(const s of strips.filter(s=>s.group==='truckApproach'))sweep(session,s);
    expect(session.getState().clearedApproach).toBe(6);
    // The truck approach also requires reaching the stranded truck after clearing.
    driveTo(session,0,-20,false);
    expect(session.snapshot().complete).toBe(true);expect(onComplete).toHaveBeenCalledTimes(1);
    step(session,['forward','action'],8);expect(onComplete).toHaveBeenCalledTimes(1);session.dispose();
  });

  it('allows backtracking and produces snow puffs while sweeping',()=>{
    const {context}=makeContext(),session=createSnowJob(context),strip=session.getState().strips[0];
    sweep(session,strip);expect(strip.cleared).toBe(true);expect(session.getActivePuffCount()).toBeGreaterThan(0);
    const x=session.getState().truck.x,z=session.getState().truck.z;
    driveTo(session,-11,20,false);driveTo(session,x,z,false);
    const remaining=session.getState().strips.find(s=>!s.cleared);expect(remaining).toBeDefined();
    if(remaining)sweep(session,remaining);
    expect(remaining?.cleared).toBe(true);session.dispose();
  });
});
