// Independent read-only approval source for any supported version.
// No DRAFT writer, no trust in filename presence, no mutating route.
import {pilotAssert as ok} from './v1-pilot-contract.js';
import {isVersionedPlan} from './versioned-cycle-version.js';
import {readVersionedEvidence} from './versioned-evidence-reader.js';
import {inspectVersionedPredecessor} from './versioned-lineage-contract.js';
import {buildVersionedApprovalModelFromArtifacts} from './versioned-approval-core.js';
export function createVersionedApprovalSource({boardId,version,inspectV2,inspectSource=inspectV2,sourceVerifier=inspectVersionedPredecessor,
 read,list,now=()=>new Date(),check=()=>{}}={}){
 ok(typeof boardId==='string'&&/^\d{5,20}$/.test(boardId)&&
  isVersionedPlan(version)&&[inspectSource,sourceVerifier,read,list,now,check].every(fn=>typeof fn==='function'),
  'Nem teljes a verzios jovahagyasi forras ellenorzo.');
 async function inspect({editorId,createdBy}={}){
  check();
  ok(/^[0-9]+$/.test(editorId||'')&&typeof createdBy==='string'&&createdBy.length>0,
   'Bejelentkezett szerkeszto es Microsoft-fiok szukseges.');
  const predecessor=await inspectSource({editorId,createdBy});check();
  const raw=await readVersionedEvidence({boardId,version,read,list,check,includeFinalization:false});
  const time=now().getTime();
  const model=await sourceVerifier({predecessor,version,editorId,createdBy,now:time});check();
  return buildVersionedApprovalModelFromArtifacts({model,artifacts:raw.artifacts,now:time});
 }
 return Object.freeze({inspect});
}
