// Versioned TEST session storage, create-only with verified restart.
// All file operations are injected; this module cannot call Monday/Graph itself.
import {pilotAssert as ok,pilotStable as stable,pilotHex,pilotFileSha,pilotUuid,pilotFingerprint}
 from './v1-pilot-contract.js';
import {isVersionedPlan,predecessorEvidenceSha256} from './versioned-cycle-version.js';
import {versionFilePath,draftFileName,lifecycleFileName} from './version-workspace-layout.js';
import {inspectPredecessor,successorNames,makeSuccessorClaim,makeSuccessorManifest,
 makeSuccessorBaseline,inspectSuccessorArtifacts,makeNextSuccessorDraft}
 from './version-successor-contract.js';

const clone=x=>structuredClone(x);
const namespaced=(model,kind,name)=>versionFilePath({
 boardId:model.boardId,version:model.version,kind,name});
const wrap=(file,path)=>{
 if(!file)return null;
 ok(file.id&&file.name&&file.eTag&&pilotHex(file.sha256)&&
  path.endsWith('/'+file.name),'Hibas SharePoint fajlmetadata.');
 return {document:clone(file.value),receipt:{id:file.id,name:file.name,eTag:file.eTag,
  sha256:file.sha256,path,verification:'content-sha256-and-etag'}};
};
const catalog=files=>stable(files.map(f=>({id:f.id,name:f.name,eTag:f.eTag}))
 .sort((a,b)=>a.name.localeCompare(b.name)));

// The selected plan version is supplied by the verified project state; this
// store never chooses a version or falls back to a fixed default.
export function createVersionedDraftStore({version,inspectSource,read,list,create,
 ensureFolders,readBoard,sourceVerifier=inspectPredecessor,
 now=()=>new Date(),randomUUID=()=>crypto.randomUUID(),
 check=()=>{},checkPinned=()=>{}}={}){
 for(const fn of [inspectSource,read,list,create,ensureFolders,readBoard,sourceVerifier,now,
  randomUUID,check,checkPinned])ok(typeof fn==='function','Hibas verzios tarolo fuggoseg.');
 ok(isVersionedPlan(version),'Invalid versioned DRAFT store.');
 let busy=false,blocked=false;
 const guard=()=>{check();ok(!blocked,'Bizonytalan mentes; uj kapcsolaton ujra kell ellenorizni.');};
 const entered=()=>{guard();ok(!busy,'Mar fut egy verzios munkamenet-muvelet.');busy=true;};
 const done=()=>{busy=false;};
 async function source(args){
  guard();const evidence=await inspectSource(args);guard();
  const model=await sourceVerifier({predecessor:evidence,version,
   editorId:args.editorId,createdBy:args.createdBy,now:now().getTime()});
  guard();ok(model?.version===version&&typeof model?.boardId==='string'&&/^\d{5,20}$/.test(model.boardId)&&
   model.source?.planVersion===version-1&&model.editorId===args.editorId&&model.createdBy===args.createdBy,
   'A verzios DRAFT forrasa masik ciklushoz tartozik.');
  return {evidence,model};
 }
 async function readInventory(layout){
  guard();
  const files=await Promise.all([
   list(layout.session),list(layout.drafts),list(layout.approved),list(layout.sync)]);
  guard();
  ok(files.every(Array.isArray),
   'Hibas verzios SharePoint fajllista.');
  return files;
 }
 async function checkInventory(layout,expected,message){
  const observed=await readInventory(layout);
  ok(expected.every((files,i)=>catalog(files)===catalog(observed[i])),message);
 }
 async function scan(model,inventory){
  guard();const n=successorNames(model.boardId,version);
  const first=inventory??await readInventory(n.layout);
  const [sessionFiles,draftFiles,approvedFiles,syncFiles]=first;
  ok(approvedFiles.length===0&&syncFiles.length===0,
   'verzios Approved/Sync fajl letezik: a DRAFT motor nem ellenorizheti, tovabblepes tiltva.');
  for(const group of [sessionFiles,draftFiles]){
   ok(new Set(group.map(f=>f.name)).size===group.length&&
    new Set(group.map(f=>f.id)).size===group.length,
    'Duplikalt verzios fajl.');
  }
  // Unknown entries fail closed. A synchronized source cannot silently ignore
  // competing claims, unknown files, or an approval freeze.
  const expectedSession=new Set([n.manifest,n.claim,
   lifecycleFileName(version,'freeze'),lifecycleFileName(version,'approval-receipt'),
   lifecycleFileName(version,'closure')]);
  const allowedDraft=name=>name===n.baseline||
   new RegExp('^draft-v'+version+'-r[0-9]{6}\\.json$').test(name);
  ok(sessionFiles.every(f=>expectedSession.has(f.name))&&
    draftFiles.every(f=>allowedDraft(f.name)),
    'Ismeretlen verzios fajl; manualis ellenorzes szukseges.');
  const listed={session:new Map(sessionFiles.map(f=>[f.name,f])),
   drafts:new Map(draftFiles.map(f=>[f.name,f]))};
  const pair=async(kind,name)=>{
   const path=namespaced(model,kind,name);
   const file=await read(path);
   const entry=listed[kind].get(name);
   ok(!entry&&!file||entry&&file&&entry.id===file.id&&
     entry.eTag===file.eTag&&entry.name===file.name,
    'A verzios fajl elter a SharePoint listatol: '+name);
   return wrap(file,path);
  };
  const [manifest,claim,baseline,freeze,approval,closure]=await Promise.all([
   pair('session',n.manifest),pair('session',n.claim),pair('drafts',n.baseline),
   pair('session',lifecycleFileName(version,'freeze')),
   pair('session',lifecycleFileName(version,'approval-receipt')),
   pair('session',lifecycleFileName(version,'closure'))]);
  const sorted=draftFiles.filter(f=>f.name!==n.baseline)
    .sort((a,b)=>a.name.localeCompare(b.name));
  ok(sorted.every((f,i)=>f.name===draftFileName(version,i+1)),
    'Hianyzo vagy valtozo verzios DRAFT-revizio.');
  const revisions=[];
  for(let i=0;i<sorted.length;i+=4){
   const group=sorted.slice(i,i+4);
   revisions.push(...await Promise.all(group.map(f=>pair('drafts',f.name))));
  }
  await checkInventory(n.layout,first,'verzios fajllista visszaolvasas kozben megvaltozott.');
  const data={model,manifest,claim,baseline,revisions};
  const state=await inspectSuccessorArtifacts(data,now().getTime());
  // Finalization artifacts freeze draft editing.
  return {...data,...state,
   status:(freeze||approval||closure)?'APPROVAL_FROZEN':state.status,
   hasFreeze:!!freeze,hasApproval:!!approval,
   hasClosure:!!closure,boardId:model.boardId,planVersion:version,taskCount:model.taskCount,
   mondayWrites:0};
 }
 async function inspect(args){
  entered();
  try{
   const {model}=await source(args),s=await scan(model);
   return clone({...s,model:undefined,readOnly:true});
  }finally{done();}
 }
 async function checkBoard(args,m){
  const at=Date.parse(args.boardVerifiedAt),t=now().getTime();
  ok(args.editorId===m.editorId&&args.createdBy===m.createdBy&&
   args.expectedPredecessorSha256===predecessorEvidenceSha256(m.source)&&
   args.boardFingerprint===m.fingerprint&&Number.isFinite(at)&&at<=t+5000&&
   t-at<=120000,'Nincs friss, egyezo board- es elozmenynyugta.');
  const board=await readBoard(args);guard();
  ok(pilotFingerprint(board)===m.fingerprint,
   'Az aktualis TEST board elter az elozo terv vegallapottol.');
 }
 async function write(model,kind,name,document){
  guard();const path=namespaced(model,kind,name);
  const receipt=await create(path,clone(document));
  ok(receipt?.name===name&&receipt?.path===path&&
   receipt.sha256===await pilotFileSha(document)&&receipt.id&&receipt.eTag,
   'Az uj verzios fajl visszaellenorzese sikertelen.');
  return {document:clone(document),receipt:clone(receipt)};
 }
 async function begin(args){
  entered();
  try{
   ok(args.userConfirmed===true&&pilotUuid(args.executionId),
    'verzios inditas nincs kifejezetten megerositve.');
   let {model}=await source(args);
   await checkBoard(args,model);
   await checkPinned(args,model);
   let report=await scan(model);
   ok(!report.hasFreeze&&!report.hasApproval&&!report.hasClosure,
    'verzios jovahagyas vagy lezaras alatt; DRAFT inditas tiltva.');
   if(report.status==='ACTIVE')return clone({...report,model:undefined,readOnly:false});
   const n=successorNames(model.boardId,version);
   // Folders can already exist, but a folder alone never allocates a session.
   await ensureFolders(model.boardId,version);guard();
   const fresh=await source(args);
   ok(stable(fresh.model.source)===stable(model.source)&&
     fresh.model.fingerprint===model.fingerprint,
     'Az igazolt elozmeny megvaltozott.');
   model=fresh.model;await checkBoard(args,model);
   await checkPinned(args,model);
   report=await scan(model);
   let claim=report.claim,manifest=report.manifest;
   const createdAt=manifest?.document.createdAt||now().toISOString();
   const sessionId=manifest?.document.sessionId||randomUUID();
   if(!manifest){
    const doc=makeSuccessorClaim(model,{sessionId,createdAt});
    manifest=await write(model,'session',n.manifest,makeSuccessorManifest(model,doc));
   }else{
    ok(manifest.document.planVersion===version&&
      manifest.document.sourceCompletionSha256===model.source.completionSha256&&
      manifest.document.approvedPredecessorSha256===model.source.approvedSha256&&
      manifest.document.predecessorBoardSha256===model.source.completionBoardSha256&&
      manifest.document.createdBy===model.createdBy&&
      manifest.document.editorId===model.editorId,
      'A verzio manifestje nem az igazolt elozmenybol szarmazik.');
   }
   if(!claim){
    await checkPinned(args,model);await checkBoard(args,model);
    const doc=makeSuccessorClaim(model,{sessionId,createdAt});
    ok(stable(manifest.document)===stable(makeSuccessorManifest(model,doc)),
      'Eltero vagy megszakadt verzios session.');
    claim=await write(model,'session',n.claim,doc);
   }else{
    ok(claim.document.sessionId===sessionId,
      'verzios session ID megvaltozott.');
   }
   if(!report.baseline){
    await checkPinned(args,model);await checkBoard(args,model);
    await write(model,'drafts',n.baseline,makeSuccessorBaseline(model,claim.document));
   }
   const verified=await scan(model);
   ok(verified.status==='ACTIVE'&&verified.claim.document.sessionId===sessionId,
    'A verzios munkamenet letrehozasa nem igazolt.');
   return clone({...verified,model:undefined,readOnly:false});
  }catch(error){blocked=true;throw error;}
  finally{done();}
 }
 async function append(args){
  entered();
  try{
   const {model}=await source(args);
   const {layout}=successorNames(model.boardId,version);
   const inventory=await readInventory(layout);
   const state=await scan(model,inventory);
   ok(state.status==='ACTIVE'&&!state.hasFreeze&&!state.hasApproval&&!state.hasClosure,
    'verzios DRAFT mar zarolt vagy nem letezik.');
   const latest=state.latest,claim=state.claim.document;
   ok(claim.sessionId===args.expectedSessionId&&
    latest.receipt.sha256===args.expectedParentSha256,
    'Idokozben masik verzios DRAFT mentes tortent.');
   const doc=makeNextSuccessorDraft(latest.document,args.updatedDraft,
    model,claim,args.expectedParentSha256);
   await checkPinned(args,model);
   // The inventory is pinned to every file read during scan. A last metadata
   // check catches a concurrent revision, freeze or other change before create.
   await checkInventory(layout,inventory,'verzios DRAFT kozben megvaltozott.');
   const pair=await write(model,'drafts',draftFileName(version,doc.version),doc);
   const after=await inspectSuccessorArtifacts({...state,
    revisions:[...state.revisions,pair]},now().getTime());
   const [sessionFiles,draftFiles,approvedFiles,syncFiles]=inventory;
   await checkInventory(layout,[sessionFiles,[...draftFiles,pair.receipt],approvedFiles,syncFiles],
    'A verzios revizio mentese utan a fajllista elter.');
   ok(after.revision===doc.version&&after.latest.receipt.sha256===pair.receipt.sha256,
    'A verzios revizio mentese nem igazolt.');
   return {status:'SAVED',boardId:model.boardId,planVersion:version,revision:doc.version,
    versionLabel:'V'+version+'.'+doc.version,sessionId:claim.sessionId,
    draft:doc,receipt:pair.receipt,mondayWrites:0};
  }catch(error){blocked=true;throw error;}
  finally{done();}
 }
 return Object.freeze({inspect,begin,append});
}
