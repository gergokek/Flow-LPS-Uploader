// Generalized read-only project resolver for the board-specific versioned project.
// Reads actual immutable per-version files through a version-pinned Graph
// adapter. No caller-supplied "completed" model, no mutation or authorization.
import {pilotAssert as ok,pilotSha,pilotStable,pilotHex}
 from './v1-pilot-contract.js';
import {inspectSuccessorArtifacts}
 from './versioned-draft-contract.js';
import {deriveCompletedSuccessor,inspectProjectPredecessor}
 from './versioned-lineage-contract.js';
import {buildVersionedApprovalModelFromArtifacts,inspectVersionedApprovalState}
 from './versioned-approval-core.js';
import {inspectVersionedSyncCycle} from './versioned-sync-contract.js';
import {completedSyncStatus,isVersionedPlan,predecessorEvidenceSha256} from './versioned-cycle-version.js';
import {readVersionedEvidence} from './versioned-evidence-reader.js';
const clone=x=>structuredClone(x);
export function createVersionedProjectReader({
 boardId,readApprovedV0,graphForVersion,inspectCatalog,now=()=>new Date(),check=()=>{}
}={}){
 ok(typeof boardId==='string'&&/^\d{5,20}$/.test(boardId)&&
  [readApprovedV0,graphForVersion,inspectCatalog,now,check].every(fn=>typeof fn==='function'),
  'Invalid Vn project reader dependencies.');
 async function catalog(){
  check();const c=await inspectCatalog();check();
  ok(c?.complete===true&&Array.isArray(c.versions)&&
    c.versions.length<=9999&&c.versions.every((v,i)=>v===i+1)&&
    Array.isArray(c.preparedFolders||[])&&
    (c.preparedFolders||[]).every(isVersionedPlan)&&
    new Set(c.preparedFolders||[]).size===(c.preparedFolders||[]).length&&
    (c.preparedFolders||[]).every(v=>!c.versions.includes(v)),
   'The complete, contiguous version catalog is required.');
  return c;
 }
 async function stableCatalog(first){
  const last=await catalog();
  ok(pilotStable([first.versions,first.preparedFolders||[]])===
     pilotStable([last.versions,last.preparedFolders||[]]),
   'The project version catalog changed during inspection.');
 }
 async function assertBaseline(baseline) {
  const current = await readApprovedV0();check();
  ok(current?.id===baseline.id&&current.eTag===baseline.eTag&&current.sha256===baseline.sha256,
   'Az Approved V0 az ellenorzes kozben megvaltozott.');
 }
 async function readCycle(version){
  const graph=await graphForVersion(version);check();
  ok(graph&&typeof graph.read==='function'&&typeof graph.list==='function',
   'No read-only evidence adapter for V'+version+'.');
  return readVersionedEvidence({boardId,version,read:graph.read,list:graph.list,check});
 }
 async function completedPredecessor({version,editorId,createdBy}={}){
  ok(isVersionedPlan(version),'Invalid target version.');
  const first=await catalog(),approvedV0=await readApprovedV0();check();
  ok(first.versions.length>=version-1,'A kozvetlen elozo verzio hianyzik.');
  const cycles=[];
  for(let v=1;v<version;v++)cycles.push(await readCycle(v));
  const evidence={approvedV0,cycles};
  const model=await inspectProjectPredecessor({predecessor:evidence,version,boardId,
   editorId,createdBy,now:now().getTime()});
  await stableCatalog(first);await assertBaseline(approvedV0);
  return {evidence:clone(evidence),model:clone(model),readOnly:true,mondayWrites:0};
 }
 async function inspectCurrent({editorId,createdBy,boardFingerprint}={}){
  ok(typeof boardFingerprint==='string'&&boardFingerprint.length>0,
   'A fresh complete Monday board fingerprint is required.');
  const first=await catalog(),last=first.versions.at(-1),boardSha=await pilotSha(boardFingerprint);
  let verifiedCount=0,approvedV0=null;
  const finish=async fields=>{
   await stableCatalog(first);
   if(approvedV0)await assertBaseline(approvedV0);
   return Object.freeze({...fields,boardId,verifiedVersionCount:verifiedCount,
    preparedFolders:[...(first.preparedFolders||[])],readOnly:true,mondayWrites:0,startEnabled:false});
  };
  if(!last){
   approvedV0=await readApprovedV0();check();
   let initialV0Status='MISSING';
   if(approvedV0){
    const model=await inspectProjectPredecessor({predecessor:{approvedV0,cycles:[]},
     version:1,boardId,editorId,createdBy,now:now().getTime()});
    initialV0Status=model.fingerprint===boardFingerprint?'VERIFIED':'BOARD_MISMATCH';
   }
   return finish({status:'BLOCKED',action:'MANUAL_REVIEW',planVersion:1,
    revision:null,boardMatches:initialV0Status==='VERIFIED',initialPlanRequired:true,
    initialV0Status,initialV0Sha256:approvedV0?.sha256??null,
    reason:initialV0Status==='VERIFIED'?'A projekt Approved V0 fájlja igazolt.':
     initialV0Status==='BOARD_MISMATCH'?'A meglévő Approved V0 eltér a jelenlegi Monday-boardtól.':
     'Az első DRAFT előtt a projekt Approved V0 fájlját kell elkészíteni.'});
  }
  approvedV0=await readApprovedV0();check();
  if(!approvedV0)return finish({status:'BLOCKED',action:'MANUAL_REVIEW',planVersion:last,
   revision:null,boardMatches:false,reason:'A projekt sajat Approved V0 bizonyiteka hianyzik.'});
  let model=await inspectProjectPredecessor({predecessor:{approvedV0,cycles:[]},
   version:1,boardId,editorId,createdBy,now:now().getTime()});
  const sessions=new Set();
  const block=(version,reason,extras={})=>finish({status:'BLOCKED',action:'MANUAL_REVIEW',
   planVersion:version,revision:null,boardMatches:false,
   predecessorCompletionSha256:predecessorEvidenceSha256(model.source),reason,...extras});
  for(let v=1;v<=last;v++){
   const raw=await readCycle(v);check();
   const draft=await inspectSuccessorArtifacts({model,...raw.artifacts},now().getTime());
   if(draft.status!=='ACTIVE'){
    ok(v===last,'A later version follows an incomplete session.');
    return block(v,'Incomplete '+draft.status+' session; never allocate a new version.');
   }
   const sessionId=raw.artifacts.claim.document.sessionId;
   ok(!sessions.has(sessionId),'Reused session identifier.');sessions.add(sessionId);
   verifiedCount=v;
   if(!raw.hasFinalization){
    ok(v===last,'A later version follows an unapproved DRAFT.');
    const boardMatches=boardFingerprint===model.fingerprint;
    if(!boardMatches)return block(v,'The live board differs from the DRAFT source.',{
     revision:draft.revision,sessionId,latestDraftSha256:draft.latest.receipt.sha256});
    return finish({status:'ACTIVE',action:'RESUME_DRAFT',planVersion:v,
     revision:draft.revision,sessionId,latestDraftSha256:draft.latest.receipt.sha256,
     predecessorCompletionSha256:predecessorEvidenceSha256(model.source),boardMatches:true});
   }
   const m=await buildVersionedApprovalModelFromArtifacts({model,artifacts:raw.artifacts,now:now().getTime()});
   const report={model:m,freeze:raw.freeze,approved:raw.approved,approval:raw.approval,
    records:raw.records,final:raw.final};
   const approval=await inspectVersionedApprovalState(report,now().getTime());
   if(!['READY_TO_SYNC','READY_TO_CLOSE'].includes(approval.status)){
    ok(v===last&&!raw.final&&!raw.records.length,'A later or orphan sync follows incomplete approval.');
    return block(v,'The approval is incomplete; read-only manual review is required.',{
     revision:m.revision,sessionId});
   }
   const state=await inspectVersionedSyncCycle(report,now().getTime());
   const pins={revision:m.revision,sessionId,approvedVerified:true,
    latestDraftSha256:m.sourceDraftSha256,approvedSha256:state.approvedSha256,
    approvalReceiptSha256:state.approvalReceiptSha256,
    verifiedTaskCount:state.verifiedTaskCount,remainingTaskCount:state.remainingTaskCount,
    predecessorCompletionSha256:predecessorEvidenceSha256(model.source)};
   if(state.status!==completedSyncStatus(v)){
    ok(v===last,'A later version follows incomplete sync.');
    const boardMatches=boardSha===state.expectedBoardSha256;
    if(!boardMatches||state.status==='MANUAL_REVIEW_REQUIRED')
     return block(v,'The Approved/sync evidence requires manual review.',{...pins,boardMatches});
    return finish({status:state.status,action:'CONTINUE_FINALIZATION',planVersion:v,
     boardMatches:true,...pins});
   }
   if(v===9999){
    return finish({status:state.status,action:'VERSION_LIMIT_REACHED',planVersion:v,
     boardMatches:boardSha===state.expectedBoardSha256,...pins});
   }
   model=await deriveCompletedSuccessor({report,version:v+1,editorId,createdBy,now:now().getTime()});
  }
  const boardMatches=boardFingerprint===model.fingerprint;
  if(!boardMatches)return block(model.version,'The live board differs from the completed predecessor.');
  return finish({status:'READY_TO_START',action:'START_NEXT',planVersion:model.version,
   revision:null,boardMatches:true,predecessorCompletionSha256:predecessorEvidenceSha256(model.source),
   predecessorVersion:model.source.planVersion,previousSessionId:model.source.sessionId});
 }
 return Object.freeze({completedPredecessor,inspectCurrent});
}
