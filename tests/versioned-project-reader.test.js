import test from 'node:test';
import assert from 'node:assert/strict';
import {pilotFingerprint,pilotSha,pilotFileSha} from '../v1-pilot-contract.js';
import {inspectProjectPredecessor} from '../versioned-lineage-contract.js';
import {makeSuccessorBaseline,makeSuccessorClaim,makeSuccessorManifest} from '../versioned-draft-contract.js';
import {createVersionedStoreFactory} from '../versioned-store-factory.js';
import {createPlanningActionGate} from '../project-planning-action-gate.js';
import {versionLayout} from '../version-workspace-layout.js';

const boardId='5109233675',editorId='96423073',createdBy='test-account';
const now=new Date('2026-12-08T10:00:00Z');
const executionId='33333333-3333-4333-8333-333333333333';

async function fixture({empty=false,lostReceiptName=null}={}){
 const base={id:boardId,workspaceId:'7150000',columns:[],groups:[],
  tasks:[{id:'100',name:'Test task',note:''}]};
 const boardFingerprint=pilotFingerprint(base);
 const v0={schemaVersion:1,format:'flow-lps-approved-plan',status:'APPROVED',
  isApprovedPlan:true,boardId,syncStatus:'NOT_STARTED',mondaySyncAllowed:false,
  draftVersion:0,sourceFingerprint:boardFingerprint,plan:{base,working:base.tasks}};
 // Approved V0 is hashed from the actual download, including its formatting.
 const text=JSON.stringify(v0);
 let approvedV0={text,sha256:await pilotSha(text),id:'v0',eTag:'tag-v0',name:'approved-v0.json'};
 const args={boardId,editorId,createdBy,boardFingerprint,boardSnapshot:base};
 const files=new Map(),reads=[];
 let versions=empty?[]:[1];
 async function create(path,value){
  assert.ok(path.startsWith('Projects/'+boardId+'/Versions/'));
  assert.ok(!files.has(path),'immutable file cannot be overwritten');
  const id='file-'+(files.size+1);
  const receipt={path,id,eTag:'etag-'+id,name:path.split('/').at(-1),
   sha256:await pilotFileSha(value),verification:'content-sha256-and-etag'};
  files.set(path,{...receipt,value});
  if(empty)versions=[1];
  if(receipt.name===lostReceiptName)throw Error('A SharePoint-válasz elveszett.');
  return receipt;
 }
 const makeFactory=()=>createVersionedStoreFactory({boardId,now:()=>now,
  readApprovedV0:async()=>approvedV0,
  inspectCatalog:async()=>({complete:true,versions,preparedFolders:[]}),
  graphForVersion:version=>{
   reads.push(version);
   return {
    read:async path=>files.get(path)||null,
    list:async folder=>[...files.values()].filter(x=>x.path.slice(0,x.path.lastIndexOf('/'))===folder),
    create,ensureFolders:async()=>{
     if(!empty)throw Error('No folder write expected');
    }
   };
  }});
 const model=await inspectProjectPredecessor({predecessor:{approvedV0,cycles:[]},
  version:1,...args,now:now.getTime()});
 const claim=makeSuccessorClaim(model,{sessionId:'11111111-1111-4111-8111-111111111111',createdAt:now.toISOString()});
 const layout=versionLayout(boardId,1);
 if(!empty){
  await create(layout.session+'/version-info.json',makeSuccessorManifest(model,claim));
  await create(layout.session+'/active-session-v1.json',claim);
  await create(layout.drafts+'/draft-v1.json',makeSuccessorBaseline(model,claim));
 }
 return {args,factory:makeFactory(),makeFactory,approvedV0,files,reads,clearBaseline:()=>approvedV0=null,
  replaceCatalog:v=>versions=v};
}

test('existing versioned V1 uses only its own board and V0, then closes and exposes V2',async()=>{
 const {args,factory,approvedV0,files}=await fixture();
 const first=await factory.inspectCurrent(args);
 assert.equal(first.action,'RESUME_DRAFT');
 assert.equal(first.planVersion,1);
 assert.equal(first.predecessorCompletionSha256,approvedV0.sha256);
 assert.equal(files.size,3,'read-only discovery creates nothing');
 const {draft,approval,sync}=factory.forVersion(1);
 const opened=await draft.inspect(args);
 assert.equal(opened.latest.document.boardId,boardId);
 assert.equal(opened.planVersion,1);
 const preview=await approval.inspect(args);
 const consent={...args,editorId,createdBy,executionId,boardVerifiedAt:now.toISOString(),
  expectedSessionId:preview.sessionId,expectedRevision:preview.revision,
  expectedDraftSha256:preview.sourceDraftSha256,
  expectedGenerationSha256:preview.generationSha256,
  expectedPredecessorSha256:approvedV0.sha256,
  boardFingerprintSha256:preview.sourceBoardSha256,
  userConfirmed:true,mondayConfirmed:true,uploaderConfirmed:true};
 await approval.approve(consent);
 const ready=await factory.inspectCurrent(args);
 assert.equal(ready.action,'CONTINUE_FINALIZATION');
 const {state}=await sync.inspect(args);
 const syncConsent={...consent,boardFingerprintSha256:state.expectedBoardSha256,
  expectedGenerationSha256:state.generationSha256,expectedApprovedSha256:state.approvedSha256,
  expectedApprovalReceiptSha256:state.approvalReceiptSha256};
 await sync.begin(syncConsent);
 const closed=await sync.finish(syncConsent);
 assert.equal(closed.document.status,'V1_SYNC_COMPLETED');
 const next=await factory.inspectCurrent(args);
 assert.equal(next.action,'START_NEXT');
 assert.equal(next.planVersion,2);
 assert.equal(next.predecessorCompletionSha256,closed.receipt.sha256);
 assert.equal(next.startEnabled,false);
});

test('missing baseline and empty catalog stay read-only and never enter bootstrap',async()=>{
 const f=await fixture();
 f.clearBaseline();
 const missing=await f.factory.inspectCurrent(f.args);
 assert.equal(missing.action,'MANUAL_REVIEW');
 assert.match(missing.reason,/Approved V0/);
 assert.deepEqual(f.reads,[]);
 f.replaceCatalog([]);
 const empty=await f.factory.inspectCurrent(f.args);
 assert.equal(empty.action,'MANUAL_REVIEW');
 assert.equal(empty.initialPlanRequired,true);
 assert.equal(empty.startEnabled,false);
 await assert.rejects(f.factory.forVersion(1).draft.begin({...f.args,executionId,userConfirmed:true}),/Approved V0/);
 assert.equal(f.files.size,3);
});

test('Approved V0 unlocks only the first version and a lost manifest receipt keeps the same V1 session',async()=>{
 const f=await fixture({empty:true,lostReceiptName:'version-info.json'});
 const mismatched=await f.factory.inspectCurrent({...f.args,boardFingerprint:'different board'});
 assert.equal(mismatched.action,'MANUAL_REVIEW');
 assert.equal(mismatched.initialV0Status,'BOARD_MISMATCH');
 const ready=await f.factory.inspectCurrent(f.args);
 assert.equal(ready.action,'START_NEXT');
 assert.equal(ready.planVersion,1);
 assert.equal(ready.predecessorVersion,0);
 assert.equal(ready.predecessorCompletionSha256,f.approvedV0.sha256);
 assert.equal(ready.startEnabled,false);
 assert.equal(f.files.size,0);
 const args={...f.args,executionId,expectedPlanVersion:1,
  expectedPredecessorSha256:f.approvedV0.sha256,boardVerifiedAt:now.toISOString(),
  mondayConfirmed:true,uploaderConfirmed:true};
 const gate=factory=>createPlanningActionGate({
  inspectCurrent:factory.inspectCurrent,storeForVersion:v=>factory.forVersion(v).draft,now:()=>now.getTime()
 });
 await assert.rejects(gate(f.factory).execute({...args,uploaderConfirmed:false}),/two explicit consents/);
 assert.equal(f.files.size,0);
 await assert.rejects(gate(f.factory).execute(args),/válasz elveszett/);
 const recovering=f.makeFactory(),partial=await recovering.inspectCurrent(f.args);
 assert.equal(partial.status,'START_INCOMPLETE');
 assert.equal(partial.action,'START_NEXT');
 assert.equal(f.files.size,1);
 const run=await gate(recovering).execute(args);
 assert.equal(run.report.claim.document.sessionId,partial.sessionId);
 assert.equal(run.report.latest.document.session.source.approvedSha256,f.approvedV0.sha256);
 assert.equal(run.report.revision,0);
 assert.equal(run.mondayWrites,0);
 assert.equal(f.files.size,3);
 const active=await recovering.inspectCurrent(f.args);
 assert.equal(active.action,'RESUME_DRAFT');
 assert.equal(active.sessionId,partial.sessionId);
});
