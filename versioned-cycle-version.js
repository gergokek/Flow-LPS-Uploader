// Version bounds and exact lifecycle names. Storage mode distinguishes a
// versioned V1/V2 from a legacy V1/V2 directory layout.
export const isVersionedPlan=v=>Number.isSafeInteger(v)&&v>=1&&v<=9999;
export function requireVersionedPlan(v){
 if(!isVersionedPlan(v))throw Error('Invalid versioned plan.');
 return v;
}
export function completedSyncStatus(v){return 'V'+requireVersionedPlan(v)+'_SYNC_COMPLETED';}
export function nextReadyStatus(v){return 'V'+requireVersionedPlan(v)+'_READY_TO_START';}
export function draftRevisionPattern(v){
 return new RegExp('^draft-v'+requireVersionedPlan(v)+'-r([0-9]{6})\\.json$');
}
export function syncStepPattern(v){
 return new RegExp('^sync-v'+requireVersionedPlan(v)+'-step-([0-9]{6})-(ahead|result)\\.json$');
}

// The first cycle is anchored by Approved V0, later ones by a sync receipt.
export function predecessorEvidenceSha256(source) {
 return source?.planVersion === 0 ? source.approvedSha256 : source?.completionSha256;
}
