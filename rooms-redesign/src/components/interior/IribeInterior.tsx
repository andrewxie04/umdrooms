import { SOUTH_STAIR_OPENING, SOUTH_STAIR_RUNS } from './iribe/lobby-south-stair-layout';
import { CANOPY_APRON } from './iribe/lobby-canopy-layout';
import { SOUTH_APRON } from './iribe/lobby-south-layout';
import { westStairForFloor } from './iribe/west-stair-layout';
import { ANTONOV_EXTERIOR_PIECES } from './iribe/antonov-exterior-layout';
import { COURTYARD_APRON } from './iribe/lobby-entrance-layout';
import { communicatingStairForFloor } from './iribe/communicating-layout';
import { memo, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUp, ArrowDown, ArrowRight, BookOpen, ChevronLeft, Footprints, X } from 'lucide-react';
import { useInteriorStore } from './store';
import { createIribeScene, type LiftUIState } from './iribe/scene';
import { LIFT_FLOORS } from './iribe/lift-layout';
import { FLOOR_LABEL, FAMILY_TERRACE, footprintForFloor, ROOMS, roomTitle, pointInPolygon, type FloorId, type InteriorRoom } from './iribe/layout';
import { FAMILY_BEDS } from './iribe/family-garden-layout';
import { ROOF_BEDS, ROOF_LAWN, ROOF_POOL } from './iribe/roof-layout';
import { IRIBE_REFERENCES, INTERIOR_FIDELITY } from './iribe/reference';

const InteriorFloorPlan=memo(function InteriorFloorPlan({floor}:{floor:FloorId}){
 const footprint=footprintForFloor(floor),communicating=communicatingStairForFloor(floor),westStair=westStairForFloor(floor);
 return <>
  {floor==='1'&&<><polygon points={FAMILY_TERRACE.map(p=>p.join(',')).join(' ')} fill="#d7cbb7" stroke="#858982" strokeWidth=".4"/>{FAMILY_BEDS.map((bed,i)=><polygon key={i} points={bed.map(p=>p.join(',')).join(' ')} fill="#77935c"/>)}</>}
  {floor==='G'&&ANTONOV_EXTERIOR_PIECES.map((p,i)=><polygon key={`exterior-${i}`} points={p.polygon.map(v=>v.join(',')).join(' ')} fill="#d7cbb7" stroke="#858982" strokeWidth=".2"/>)}
  {floor==='G'&&<polygon points={CANOPY_APRON.map(p=>p.join(',')).join(' ')} fill="#d7cbb7" stroke="#858982" strokeWidth=".2"/>}
  {floor==='G'&&<polygon points={SOUTH_APRON.map(p=>p.join(',')).join(' ')} fill="#d7cbb7" stroke="#858982" strokeWidth=".2"/>}
  {floor==='G'&&<polygon points={COURTYARD_APRON.map(p=>p.join(',')).join(' ')} fill="#d7cbb7" stroke="#858982" strokeWidth=".2"/>}
  <polygon points={footprint.map(p=>p.join(',')).join(' ')} fill="#e2ded2" stroke="#858982" strokeWidth=".4"/>
  {floor==='R'&&<>{[ROOF_LAWN,...ROOF_BEDS].map((p,i)=><polygon key={i} points={p.map(p=>p.join(',')).join(' ')} fill="#77935c"/>)}<polygon points={ROOF_POOL.map(p=>p.join(',')).join(' ')} fill="#587b87"/></>}
  {ROOMS.filter(r=>r.floor===floor&&r.kind!=='garden').map(r=><polygon key={r.id} points={r.polygon.map(p=>p.join(',')).join(' ')} fill="#b9bfb6" stroke="#faf7ee" strokeWidth=".35"/>)}
  {communicating&&<><polygon points={communicating.void.map(p=>p.join(',')).join(' ')} fill="#faf7ee" stroke="#858982" strokeWidth=".3"/><polygon points={communicating.core.map(p=>p.join(',')).join(' ')} fill="#b9bfb6"/><polyline points={communicating.path.map(p=>p.join(',')).join(' ')} fill="none" stroke="#858982" strokeWidth=".6"/></>}
  {westStair&&<><polygon points={westStair.shaft.map(p=>p.join(',')).join(' ')} fill="#faf7ee" stroke="#858982" strokeWidth=".3"/><polyline points={[westStair.flights[0].from,...westStair.flights.map(f=>f.to)].map(p=>`${p[0]},${p[2]}`).join(' ')} fill="none" stroke="#858982" strokeWidth=".5"/></>}
  {(floor==='G'||floor==='1')&&<><polygon points={SOUTH_STAIR_OPENING.map(p=>p.join(',')).join(' ')} fill="#faf7ee" stroke="#858982" strokeWidth=".3"/>{SOUTH_STAIR_RUNS.map((run,i)=><polyline key={i} points={`${run.from[0]},${run.from[2]} ${run.to[0]},${run.to[2]}`} fill="none" stroke="#858982" strokeWidth=".5"/>)}</>}
 </>;
});

export default function IribeInterior(){
 const host=useRef<HTMLDivElement>(null),scene=useRef<ReturnType<typeof createIribeScene>|null>(null);
 const sourcesDialog=useRef<HTMLDialogElement>(null);
 const exit=useInteriorStore(s=>s.exit);
 const [surroundings,setSurroundings]=useState<'loading'|'ready'|'unavailable'>('loading');
 const [startup,setStartup]=useState<number|null>(0);
 const [lift,setLift]=useState<LiftUIState|null>(null);
 const selectedSpace=useRef<InteriorRoom|null>(null);
 const [spaceName,setSpaceName]=useState<string|null>(null);
 const [run,setRun]=useState(false);
 useEffect(()=>{scene.current?.setSprint(run);},[run]);
 const [floor,setFloor]=useState<FloorId>('G');const [location,setLocation]=useState([0,0]);const [sources,setSources]=useState(false);const [error,setError]=useState<string|null>(null);
 useEffect(()=>{if(!host.current)return;try{scene.current=createIribeScene(host.current,(x,z,f)=>{setLocation([x,z]);setFloor(f);const room=selectedSpace.current;if(room&&(room.floor!==f||!pointInPolygon([x,z],room.polygon))){selectedSpace.current=null;setSpaceName(null);}},setSurroundings,setStartup,setError,setLift);}catch(e){queueMicrotask(()=>setError(e instanceof Error?e.message:'Unable to start the interior.'));}return()=>{scene.current?.dispose();scene.current=null;};},[]);
 useEffect(()=>{
  if(!sources)return;
  const dialog=sourcesDialog.current;if(!dialog)return;
  scene.current?.setPaused(true);dialog.showModal();
  return ()=>{if(dialog.open)dialog.close();scene.current?.setPaused(false);};
 },[sources]);
 const changeFloor=(value:FloorId)=>{selectedSpace.current=null;setSpaceName(null);scene.current?.setFloor(value);setFloor(value);};
 const visitSpace=(value:string)=>{
  selectedSpace.current=null;setSpaceName(null);
  if(value==='central-lifts')scene.current?.visitLift();
  else if(value==='antonov-exterior')scene.current?.visitAntonovExterior();
  else if(value==='antonov-rear')scene.current?.visitAntonovRear();
  else if(value==='west-offices')scene.current?.visitWestOffices();
  else if(value==='north-offices')scene.current?.visitNorthOffices();
  else if(value==='west-stair')scene.current?.visitWestStair();
  else if(value==='communicating-stair')scene.current?.visitStair();
  else if(value==='atrium-stair')scene.current?.visitAtriumStair();
  else if(value==='canopy-entrance')scene.current?.visitCanopyEntrance();
  else if(value==='south-stair')scene.current?.visitSouthStair();
  else if(value==='south-entrance')scene.current?.visitSouthEntrance();
  else if(value==='courtyard-entrance')scene.current?.visitCourtyardEntrance();
  else if(scene.current?.visitRoom(floor,value)){
   const room=ROOMS.find(r=>r.floor===floor&&r.id===value);
   if(room){selectedSpace.current=room;setSpaceName(roomTitle(room));}
  }
 };
 const communicating=communicatingStairForFloor(floor),westStair=westStairForFloor(floor);
 return <div className="fixed inset-0 z-50 bg-[#e8edf2] text-[#1d1d1f] dark:bg-[#141416] dark:text-[#ededed]">
  <div ref={host} className="absolute inset-0" />
  {startup!==null&&!error&&<div role="status" className="apple-glass-panel absolute inset-0 flex items-center justify-center px-8">
   <div className="w-full max-w-xs"><p className="mac-title1 text-[#1d1d1f] dark:text-[#ededed]">Opening Iribe…</p><p className="mac-subhead mb-4 mt-1.5 text-black/60 dark:text-white/60">{startup<1?'Preparing the floors':'Finishing the view'}</p><div role="progressbar" aria-label="Opening Iribe" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(startup*100)} className="h-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/15"><div className="h-full rounded-full bg-gradient-to-r from-[#2CA0FF] to-[#0088FF] transition-[width]" style={{width:`${Math.round(startup*100)}%`}}/></div></div>
  </div>}
  <header className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 sm:p-5">
   <div className="apple-glass-hud pointer-events-auto rounded-[20px] p-3.5 text-[#1d1d1f] dark:text-[#ededed]">
    <button type="button" onClick={exit} className="mac-callout -ml-1 flex min-h-7 items-center gap-1 rounded-[8px] px-1 font-semibold text-[#0088FF] transition-opacity hover:opacity-80 dark:text-[#0091FF]"><ChevronLeft className="size-4" strokeWidth={1.85} aria-hidden/>Campus map</button>
    <h1 className="mac-title1 mt-1">Inside Iribe</h1><p className="mac-subhead mt-0.5 text-black/60 dark:text-white/60">{FLOOR_LABEL[floor]} · Walk-through preview</p>
    {spaceName&&<p className="mac-headline mt-2 max-w-64" aria-label="Current space">{spaceName}</p>}
    {surroundings!=='ready'&&<p role="status" className="mac-subhead mt-1 text-black/55 dark:text-white/55">{surroundings==='loading'?'Loading campus surroundings…':'Campus surroundings unavailable'}</p>}
   </div>
   <button type="button" onClick={()=>setSources(true)} className="apple-glass-hud pointer-events-auto flex size-10 items-center justify-center rounded-full text-[#1d1d1f] transition-colors hover:bg-white/80 dark:text-[#ededed] dark:hover:bg-white/15" aria-label="Interior references"><BookOpen className="size-4" strokeWidth={1.75} aria-hidden/></button>
  </header>
  {lift&&startup===null&&<section aria-label="Lift controls" className="apple-glass-hud absolute right-3 top-32 w-52 rounded-[20px] p-3.5 text-[#1d1d1f] dark:text-[#ededed] sm:right-5 sm:top-36 sm:w-60 sm:p-4">
   <div className="flex items-baseline justify-between gap-2"><h2 className="mac-title2">Central lifts</h2><span className="mac-subhead tabular-nums text-black/55 dark:text-white/55">Lift {lift.car+1}</span></div>
   <p className="mac-subhead mt-1 text-black/60 dark:text-white/60">{FLOOR_LABEL[lift.floor]}</p>
   <p role="status" className="mac-body mt-3">{lift.phase==='closed'?'Call a lift to enter':lift.phase==='opening'?'Opening doors…':lift.phase==='closing'?'Closing doors…':lift.phase==='moving'?`Travelling to ${FLOOR_LABEL[lift.destination!]}`:lift.inside?(lift.doorway?'Step fully inside':'Choose a floor'):'Doors open · walk inside'}</p>
   {lift.phase==='closed'&&<button type="button" onClick={()=>scene.current?.callLift()} className="mt-3 min-h-9 w-full rounded-[10px] bg-gradient-to-b from-[#2CA0FF] to-[#0088FF] px-3 text-[13px] font-semibold text-white shadow-[inset_0_0.5px_0_rgba(255,255,255,0.35),0_1px_3px_rgba(0,136,255,0.30)] transition-[filter,transform] hover:brightness-105 active:scale-[0.98]">Call lift</button>}
   {lift.inside&&lift.phase==='open'&&!lift.riding&&<div aria-label="Lift floors" className="mt-3 grid grid-cols-3 gap-2">{LIFT_FLOORS.map(f=><button type="button" key={f} disabled={f===lift.floor||lift.doorway} aria-label={`Go to ${FLOOR_LABEL[f]}`} onClick={()=>scene.current?.rideLift(f)} className="min-h-9 rounded-[10px] border border-black/10 bg-white/60 text-sm font-medium tabular-nums transition-colors hover:bg-white disabled:bg-black/5 disabled:text-black/35 dark:border-white/15 dark:bg-white/10 dark:hover:bg-white/20 dark:disabled:bg-white/5 dark:disabled:text-white/30">{f}</button>)}</div>}
   <p className="mac-caption mt-3 leading-relaxed text-black/45 dark:text-white/45">Cab dimensions and finishes are estimated.</p>
  </section>}
  <div className="apple-glass-hud absolute bottom-3 left-3 rounded-[20px] p-2.5 text-[#1d1d1f] dark:text-[#ededed] sm:bottom-5 sm:left-5 sm:p-3.5">
   <label className="mac-subhead font-medium text-black/70 dark:text-white/75">Explore a floor<select disabled={startup!==null||lift?.riding} value={floor} onChange={e=>changeFloor(e.target.value as FloorId)} className="mt-1.5 block min-h-9 w-full rounded-[10px] border border-black/10 bg-white/65 px-2.5 text-sm font-medium text-[#1d1d1f] disabled:opacity-40 dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#ededed] dark:[color-scheme:dark] sm:px-3">{Object.entries(FLOOR_LABEL).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></label>
   {(westStair||communicating||ROOMS.some(r=>r.floor===floor&&r.listed!==false))&&<label className="mac-subhead mt-2.5 block font-medium text-black/70 dark:text-white/75 sm:mt-3">Visit a space<select disabled={startup!==null||lift?.riding} value="" onChange={e=>visitSpace(e.target.value)} className="mt-1.5 block min-h-9 w-32 rounded-[10px] border border-black/10 bg-white/65 px-2 text-sm font-medium text-[#1d1d1f] dark:border-white/15 dark:bg-[#2c2c2e] dark:text-[#ededed] dark:[color-scheme:dark] sm:w-44"><option value="" disabled>Choose a space</option>{LIFT_FLOORS.includes(floor)&&<option value="central-lifts">Central lifts</option>}{(floor==='G'||floor==='1')&&<><option value="atrium-stair">Atrium stair</option><option value="south-stair">South stair</option></>}{floor==='G'&&<><option value="canopy-entrance">Canopy entrance</option><option value="south-entrance">South entrance</option><option value="courtyard-entrance">Courtyard entrance</option><option value="antonov-rear">Antonov · rear aisle</option><option value="antonov-exterior">Antonov · outdoor stair</option></>}{communicating&&<option value="communicating-stair">Stairs to Level {floor===communicating.lower?communicating.upper:communicating.lower}</option>}{floor==='1'&&<option value="west-offices">West office corridor</option>}{floor==='5'&&<option value="north-offices">North office corridor</option>}{westStair&&<option value="west-stair">West stair</option>}{ROOMS.filter(r=>r.floor===floor&&r.listed!==false).map(r=><option key={r.id} value={r.id}>{roomTitle(r)}</option>)}</select></label>}
   <svg viewBox="-50 -75 105 145" className="mt-2 hidden h-36 w-32 sm:block" aria-label="Interior position">
    <InteriorFloorPlan floor={floor} />
    <circle cx={location[0]} cy={location[1]} r="1.8" fill="#0088FF" stroke="white" strokeWidth=".5"/>
   </svg>
  </div>
  <p className="apple-glass-hud mac-subhead pointer-events-none absolute bottom-5 left-1/2 hidden -translate-x-1/2 rounded-full px-4 py-2 font-medium text-[#1d1d1f] dark:text-[#ededed] md:block">Drag to look · WASD or arrow keys to walk · hold Shift to run</p>
  <div className="apple-glass-hud absolute bottom-3 right-3 grid grid-cols-3 gap-1 rounded-[20px] p-2 text-[#1d1d1f] dark:text-[#ededed] sm:bottom-5 sm:right-5" aria-label="Walking controls">
   {([[0,-1,ArrowUp,'Walk forward'],[-1,0,ArrowLeft,'Step left'],[0,1,ArrowDown,'Walk backward'],[1,0,ArrowRight,'Step right']] as const).map(([x,z,Icon,label],i)=><button type="button" key={label} disabled={startup!==null||lift?.riding} aria-label={label} className={`flex size-9 touch-none items-center justify-center rounded-[10px] bg-black/[0.06] transition-colors active:bg-black/[0.14] dark:bg-white/10 dark:active:bg-white/20 sm:size-10 ${i===0?'col-start-2':''} ${i===1?'col-start-1':''}`} onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);scene.current?.setMove(x,z);}} onPointerUp={()=>scene.current?.setMove(0,0)} onPointerCancel={()=>scene.current?.setMove(0,0)} onLostPointerCapture={()=>scene.current?.setMove(0,0)}><Icon className="size-4" strokeWidth={1.75} aria-hidden/></button>)}
   <button type="button" disabled={startup!==null||lift?.riding} aria-label="Run" aria-pressed={run} title="Run (or hold Shift)" onClick={()=>setRun(v=>!v)} className={`col-start-3 row-start-1 flex size-9 items-center justify-center rounded-[10px] transition-colors disabled:opacity-40 sm:size-10 ${run?'bg-gradient-to-b from-[#2CA0FF] to-[#0088FF] text-white shadow-[inset_0_0.5px_0_rgba(255,255,255,0.35)]':'bg-black/[0.06] hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15'}`}><Footprints className="size-4" strokeWidth={1.75} aria-hidden/></button>
  </div>
  {sources&&<dialog ref={sourcesDialog} onCancel={()=>setSources(false)} onClose={()=>setSources(false)} aria-label="Interior references" className="m-auto rounded-[24px] border-0 bg-transparent p-0 text-[#1d1d1f] shadow-xl backdrop:bg-black/40 dark:text-[#ededed]" style={{width:"min(32rem, calc(100vw - 2.5rem))"}}>
   <div className="apple-glass-panel flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-[24px]">
    <div className="rooms-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
     <button type="button" onClick={()=>setSources(false)} className="float-right flex size-7 items-center justify-center rounded-full bg-black/[0.06] transition-colors hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/15" aria-label="Close references"><X className="size-3.5" strokeWidth={1.85} aria-hidden/></button>
     <h2 className="mac-title1">Built from references</h2>
     <p className="mac-body my-3 leading-relaxed text-black/65 dark:text-white/65">A recreation in progress from public UMD plans and HDR photographs. Dimensions and unphotographed details are estimates.</p>
     <h3 className="mac-section-header mt-6 uppercase tracking-wider text-black/55 dark:text-white/55">Accuracy and coverage</h3>
     {([
      ['Verified features',INTERIOR_FIDELITY.verified],
      ['Estimated details',INTERIOR_FIDELITY.estimated],
      ['Still incomplete',INTERIOR_FIDELITY.incomplete],
     ] as const).map(([title,items])=><details key={title} className="apple-hairline border-b py-3">
      <summary className="mac-headline cursor-pointer">{title}</summary>
      <ul className="mac-body mt-3 list-disc space-y-2 pl-5 leading-relaxed text-black/65 dark:text-white/65">{items.map(item=><li key={item}>{item}</li>)}</ul>
     </details>)}
     <h3 className="mac-section-header mb-1 mt-6 uppercase tracking-wider text-black/55 dark:text-white/55">Source record</h3>
     {IRIBE_REFERENCES.map(s=><details key={s.title} className="apple-hairline border-b py-3">
      <summary className="mac-headline cursor-pointer">{s.title}</summary>
      <p className="mac-body mb-3 mt-2 leading-relaxed text-black/65 dark:text-white/65">{s.evidence}</p>
      <a href={s.url} target="_blank" rel="noreferrer" className="mac-callout font-medium text-[#0088FF] hover:underline dark:text-[#0091FF]">View source ↗</a>
     </details>)}
    </div>
   </div>
  </dialog>}
  {error&&<div role="alert" className="apple-glass-panel absolute inset-0 flex items-center justify-center p-8"><div className="max-w-sm text-center"><p className="mac-body text-foreground">The interior could not load: {error}</p><button type="button" onClick={exit} className="mac-callout mt-4 font-semibold text-[#0088FF] hover:underline dark:text-[#0091FF]">Return to campus</button></div></div>}
 </div>;
}
