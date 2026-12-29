import * as THREE from 'three';
import type { ActionId, JobContext, JobCounter, JobSession, JobSnapshot } from '../contracts';

export const SNOW_ZONE_COUNT = 3;
export const SNOW_SWITCHBACK_BOUNDS = { minX: -19, maxX: 19, minZ: -23, maxZ: 23 } as const;
export type SnowStripGroup = 'zone1' | 'zone2' | 'zone3' | 'truckApproach';

export interface SnowStripState { readonly id: number; readonly x: number; readonly z: number; readonly group: SnowStripGroup; cleared: boolean }
export interface SnowVehicleState { x: number; z: number; y: number; heading: number; speed: number }
export interface SnowPuff { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; mesh: THREE.Mesh }
export interface SnowState {
  truck: SnowVehicleState;
  bladeDown: boolean;
  strips: SnowStripState[];
  zonesCleared: number;
  clearedApproach: number;
  complete: boolean;
}
export interface SnowJobSession extends JobSession {
  readonly sceneGroup: THREE.Group;
  getState(): Readonly<SnowState>;
  getActivePuffCount(): number;
}

const ACTIONS: readonly ActionId[] = ['forward','reverse','left','right','action','modifier','cameraLeft','cameraRight','cameraUp','cameraDown'];
const GROUPS: readonly SnowStripGroup[] = ['zone1','zone2','zone3','truckApproach'];
const TARGETS: Readonly<Record<SnowStripGroup, number>> = { zone1: 6, zone2: 6, zone3: 6, truckApproach: 6 };
const SPEED = 8.2, BOOST = 1.35, TURN = 2.45, BLADE_OFFSET = 1.6, SWEEP_RADIUS = 1.55;
const ROAD: readonly Readonly<{x:number;z:number}>[] = [
  {x:-11,z:19},{x:-11,z:13},{x:10,z:13},{x:10,z:7},{x:-10,z:7},
  {x:-10,z:1},{x:10,z:1},{x:10,z:-5},{x:-10,z:-5},{x:-10,z:-11},
  {x:9,z:-11},{x:9,z:-17},{x:0,z:-20},
];

function roadPoint(a: number, b: number, t: number): {x:number;z:number} {
  const start = ROAD[a], end = ROAD[b];
  return { x: start.x + (end.x-start.x)*t, z: start.z + (end.z-start.z)*t };
}
function makeStrips(): SnowStripState[] {
  const strips: SnowStripState[] = [];
  // Six full-width strips per checkpoint, following the serpentine centerline.
  const segments: readonly [number, number, SnowStripGroup][] = [
    [0,1,'zone1'],[1,2,'zone1'],[2,3,'zone1'],
    [3,4,'zone2'],[4,5,'zone2'],[5,6,'zone2'],
    [6,7,'zone3'],[7,8,'zone3'],[8,9,'zone3'],
    [9,10,'truckApproach'],[10,11,'truckApproach'],[11,12,'truckApproach'],
  ];
  for (const [a,b,group] of segments) {
    // Two individually sweepable strips on each of the three legs in each region.
    for (let n=1;n<=2;n++) {
      const p=roadPoint(a,b,n/3);
      strips.push({id:strips.length,x:p.x,z:p.z,group,cleared:false});
    }
  }
  return strips;
}

function heightAt(_x:number,z:number):number { return 0.12 + Math.max(0, -z-10)*0.08; }
function distance(ax:number,az:number,bx:number,bz:number):number { return Math.hypot(ax-bx,az-bz); }
function disposeGroup(group:THREE.Object3D):void {
  group.traverse(o=>{ if (o instanceof THREE.Mesh) { o.geometry.dispose(); const m=o.material; if (Array.isArray(m)) m.forEach(x=>x.dispose()); else m.dispose(); } });
}

export function createSnowJob(context: JobContext): SnowJobSession {
  const sceneGroup=new THREE.Group(); sceneGroup.name='snow-ridge-job-scene';
  const groundMat=new THREE.MeshStandardMaterial({color:0xe6f2f7,roughness:0.94});
  const roadMat=new THREE.MeshStandardMaterial({color:0x9caeb6,roughness:0.96});
  const snowMat=new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.9});
  const yellow=new THREE.MeshStandardMaterial({color:0xf4b41a,roughness:0.48});
  const dark=new THREE.MeshStandardMaterial({color:0x303b45,roughness:0.78});
  const ground=new THREE.Mesh(new THREE.BoxGeometry(44,0.5,52),groundMat); ground.position.set(0,-0.5,0); sceneGroup.add(ground);
  // Road pieces join the switchback path and make the route readable from above.
  for(let i=0;i<ROAD.length-1;i++) {
    const a=ROAD[i],b=ROAD[i+1],dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
    const road=new THREE.Mesh(new THREE.BoxGeometry(5,0.12,len+1.5),roadMat);
    road.position.set((a.x+b.x)/2,heightAt((a.x+b.x)/2,(a.z+b.z)/2), (a.z+b.z)/2);
    road.rotation.y=Math.atan2(dx,dz); sceneGroup.add(road);
    for(const side of [-1,1]) {
      const berm=new THREE.Mesh(new THREE.BoxGeometry(0.35,0.6,len+1),snowMat);
      berm.position.set((a.x+b.x)/2+side*2.7,0.16,(a.z+b.z)/2); berm.rotation.y=Math.atan2(dx,dz); sceneGroup.add(berm);
    }
  }
  const truck=new THREE.Group(); truck.name='snow-plow-truck';
  const body=new THREE.Mesh(new THREE.BoxGeometry(2.1,1.05,3),yellow); body.position.y=0.85;
  const cab=new THREE.Mesh(new THREE.BoxGeometry(1.7,0.9,1.2),yellow); cab.position.set(0,1.7,-0.3);
  const blade=new THREE.Mesh(new THREE.BoxGeometry(2.8,0.65,0.28),dark); blade.position.set(0,0.55,BLADE_OFFSET);
  truck.add(body,cab,blade); sceneGroup.add(truck);
  const delivery=new THREE.Group(); delivery.name='stranded-delivery-truck';
  const deliveryBody=new THREE.Mesh(new THREE.BoxGeometry(2.2,1.1,3.2),new THREE.MeshStandardMaterial({color:0x4c9bd6,roughness:0.52})); deliveryBody.position.y=0.8;
  const deliveryCab=new THREE.Mesh(new THREE.BoxGeometry(1.7,0.9,1.2),new THREE.MeshStandardMaterial({color:0x4c9bd6,roughness:0.52})); deliveryCab.position.set(0,1.55,0.9);
  delivery.add(deliveryBody,deliveryCab); delivery.position.set(0,heightAt(0,-20),-20); sceneGroup.add(delivery);
  const checkpointMeshes:THREE.Mesh[]=[];
  const checkpointPositions=[{x:-11,z:16},{x:-10,z:4},{x:10,z:-2}];
  checkpointPositions.forEach((p,i)=>{ const m=new THREE.Mesh(new THREE.CylinderGeometry(1.5,1.5,0.22,20),new THREE.MeshStandardMaterial({color:[0x47b881,0x47b881,0x47b881][i],emissive:0x173b2b})); m.position.set(p.x,0.02,p.z); sceneGroup.add(m); checkpointMeshes.push(m); });
  let strips=makeStrips(); const stripMeshes:THREE.Mesh[]=[];
  const stripGeo=new THREE.BoxGeometry(2.6,0.12,1.05);
  const groupColors:Record<SnowStripGroup,number>={zone1:0xbfe5f6,zone2:0xbfe5f6,zone3:0xbfe5f6,truckApproach:0xbfe5f6};
  for(const s of strips){const mesh=new THREE.Mesh(stripGeo,new THREE.MeshStandardMaterial({color:groupColors[s.group],roughness:0.9}));mesh.position.set(s.x,0.11,s.z);sceneGroup.add(mesh);stripMeshes.push(mesh);}
  const puffGroup=new THREE.Group();sceneGroup.add(puffGroup);
  const puffGeo=new THREE.SphereGeometry(0.25,7,6), puffMat=new THREE.MeshStandardMaterial({color:0xffffff,transparent:true,opacity:0.8,roughness:1});
  const puffs:SnowPuff[]=[];
  const state:SnowState={truck:{x:-11,z:20,y:heightAt(-11,20),heading:Math.PI,speed:0},bladeDown:false,strips,zonesCleared:0,clearedApproach:0,complete:false};
  let disposed=false,completionNotified=false,puffClock=0;
  const getState=()=>state;
  function groupCount(group:SnowStripGroup):number {return strips.filter(s=>s.group===group&&s.cleared).length;}
  function sync():void {
    truck.position.set(state.truck.x,state.truck.y,state.truck.z);truck.rotation.y=state.truck.heading;blade.position.y=state.bladeDown?0.25:0.58;
    strips.forEach((s,i)=>{stripMeshes[i].visible=!s.cleared;});
    checkpointMeshes.forEach((m,i)=>{const material=m.material as THREE.MeshStandardMaterial;material.color.setHex(i<state.zonesCleared?0x63d89b:0x47b881);material.emissive.setHex(i<state.zonesCleared?0x28583b:0x173b2b);});
    delivery.visible=state.complete;
  }
  function spawnPuffs(x:number,y:number,z:number):void {for(let i=0;i<3;i++){const mesh=new THREE.Mesh(puffGeo,puffMat);puffGroup.add(mesh);puffs.push({x:x+(Math.random()-.5)*0.7,y:y+0.2,z:z+(Math.random()-.5)*0.7,vx:(Math.random()-.5)*1.5,vy:1+Math.random(),vz:(Math.random()-.5)*1.5,life:0,mesh});}}
  function updatePuffs(dt:number):void {for(let i=puffs.length-1;i>=0;i--){const p=puffs[i];p.life+=dt;if(p.life>0.75){puffGroup.remove(p.mesh);puffs.splice(i,1);continue;}p.x+=p.vx*dt;p.y+=p.vy*dt;p.z+=p.vz*dt;p.mesh.position.set(p.x,p.y,p.z);p.mesh.scale.setScalar(Math.max(.1,1-p.life/.75));}}
  function snapshot():JobSnapshot {const counters:readonly JobCounter[]=[
    {id:'checkpoints',label:'Checkpoints Cleared',value:state.zonesCleared,target:SNOW_ZONE_COUNT},
    {id:'truckApproach',label:'Truck Approach Cleared',value:state.clearedApproach,target:TARGETS.truckApproach},
  ]; const hint=state.complete?'Rescue complete! The delivery truck is free.':state.zonesCleared<SNOW_ZONE_COUNT?'Lower the blade with Space and sweep every snow strip in the three checkpoint zones.':state.clearedApproach<TARGETS.truckApproach?'All checkpoints are clear. Sweep the snow strips at the summit truck.':'The road is clear! Drive up to the delivery truck to finish the rescue.';
    return {siteId:'snow',counters,machine:'Snow Plow',availableActions:ACTIONS,hint,checkpoint:{zonesCleared:state.zonesCleared,truckApproachCleared:state.clearedApproach,bladeDown:state.bladeDown,complete:state.complete},complete:state.complete};}
  function completeIfReady():void {state.zonesCleared=GROUPS.slice(0,3).filter(g=>groupCount(g)>=TARGETS[g]).length;state.clearedApproach=groupCount('truckApproach');if(state.zonesCleared===SNOW_ZONE_COUNT&&state.clearedApproach>=TARGETS.truckApproach&&distance(state.truck.x,state.truck.z,0,-20)<=3.2){state.complete=true;if(!completionNotified){completionNotified=true;context.onComplete(snapshot());}}}
  function step(dt:number,actions:ReadonlySet<ActionId>):void {
    if(disposed||state.complete)return;const d=Math.max(0,Math.min(dt,0.1));
    state.bladeDown=actions.has('action');
    const t=state.truck,turn=(actions.has('left')?1:0)-(actions.has('right')?1:0);t.heading+=turn*TURN*d;
    const move=(actions.has('forward')?1:0)-(actions.has('reverse')?1:0);t.speed=move*SPEED*(actions.has('modifier')?BOOST:1);
    t.x=Math.max(SNOW_SWITCHBACK_BOUNDS.minX,Math.min(SNOW_SWITCHBACK_BOUNDS.maxX,t.x+Math.sin(t.heading)*t.speed*d));
    t.z=Math.max(SNOW_SWITCHBACK_BOUNDS.minZ,Math.min(SNOW_SWITCHBACK_BOUNDS.maxZ,t.z+Math.cos(t.heading)*t.speed*d));t.y=heightAt(t.x,t.z);
    if(state.bladeDown){const bx=t.x+Math.sin(t.heading)*BLADE_OFFSET,bz=t.z+Math.cos(t.heading)*BLADE_OFFSET;let swept=false;for(const s of strips){if(!s.cleared&&distance(bx,bz,s.x,s.z)<=SWEEP_RADIUS){s.cleared=true;swept=true;}}if(swept){puffClock-=d;if(puffClock<=0){spawnPuffs(bx,t.y+0.3,bz);puffClock=0.08;}}}
    updatePuffs(d);completeIfReady();sync();
  }
  function reset():void {state.truck={x:-11,z:20,y:heightAt(-11,20),heading:Math.PI,speed:0};state.bladeDown=false;strips=makeStrips();state.strips=strips;state.zonesCleared=0;state.clearedApproach=0;state.complete=false;completionNotified=false;puffs.forEach(p=>puffGroup.remove(p.mesh));puffs.length=0;sync();}
  sync();
  return {siteId:'snow',sceneGroup,getState,getActivePuffCount:()=>puffs.length,step,snapshot,reset,dispose(){if(disposed)return;disposed=true;disposeGroup(sceneGroup);}};
}
