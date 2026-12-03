// Read-only V0 bootstrap gate for a genuinely new project.
// It consumes independently inspected V0 evidence; it never trusts folder names
// or provisions a session. Session creation remains a separate explicit action.
import {resolvePlanningState} from './project-version-resolver.js';

const hex=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value);
const ok=(value,message)=>{if(!value)throw Error(message);};

export function resolveInitialProjectState({
 boardId,approvedV0,versions=[],catalogComplete,boardFingerprintSha256
}={}){
 ok(typeof boardId==='string'&&/^\\d{5,20}$/.test(boardId),
  'Invalid initial project board ID.');
 ok(catalogComplete===true&&Array.isArray(versions)&&versions.length===0,
  'V0 bootstrap is allowed only with a complete, empty version catalog.');
 ok(approvedV0?.verified===true&&approvedV0.boardId===boardId&&
  approvedV0.planVersion===0&&hex(approvedV0.sha256)&&
  hex(approvedV0.boardFingerprintSha256),
  'A verified, project-matched Approved V0 receipt is required.');
 ok(hex(boardFingerprintSha256),
  'A fresh full-board fingerprint hash is required.');
 const boardVerified=boardFingerprintSha256===approvedV0.boardFingerprintSha256;
 const state=resolvePlanningState({boardId,approvedV0:{verified:true,
  sha256:approvedV0.sha256},versions,catalogComplete:true,boardVerified});
 return Object.freeze({...state,boardId,boardMatches:boardVerified,
  approvedV0Sha256:approvedV0.sha256,verifiedVersionCount:0,
  readOnly:true,mondayWrites:0,sharePointWrites:0});
}
