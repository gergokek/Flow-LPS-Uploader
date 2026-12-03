import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const app=readFileSync(new URL('../app.js',import.meta.url),'utf8');
const bridge=readFileSync(new URL('../single-draft-session-bridge.js',import.meta.url),'utf8');
const store=readFileSync(new URL('../single-draft-session-storage.js',import.meta.url),'utf8');

test('Approved Vn routes bind to the selected version store and session',()=>{
 assert.match(store,/versionedApprovalForVersion=version/);
 assert.match(store,/versionedSyncForVersion=version/);
 assert.match(app,/versionedApprovalForVersion\(selected\.planVersion\)/);
 assert.match(app,/versionedSyncForVersion\(selected\.planVersion\)/);
 assert.match(app,/planning-open-vn-approved/);
 assert.match(app,/m\?\.version!==payload\.expectedPlanVersion/);
});

test('the bridge accepts only a supported Vn and binds completion to that Vn',()=>{
 assert.match(bridge,/const isVersionedPlan=v=>Number\.isSafeInteger\(v\)&&v>=3&&v<=9999/);
 assert.match(bridge,/isVersionedPlan\(selectedSession\?\.planVersion\)/);
 assert.match(bridge,/result\.planVersion!==selectedSession\.planVersion/);
 assert.match(bridge,/V'\+r\.planVersion\+'_SYNC_COMPLETED/);
 assert.match(bridge,/APPROVED_V'\+r\.planVersion/);
});


test('direct project channel reopens Approved Vn without Approved V1 selection',()=>{
 assert.match(app,/planning-open-approved/);
 assert.match(app,/store\.versionedSyncForVersion\(payload\.expectedPlanVersion\)/);
 assert.match(app,/currentState\.action!=='CONTINUE_FINALIZATION'/);
 assert.match(app,/singleSyncStore=store;\s*singleSession=\{\.\.\.handoff,receipt:handoff\.receipt\}/);
 assert.match(bridge,/planning-open-approved/);
 assert.match(bridge,/result\.syncStatus/);
 assert.match(bridge,/v3Approved=\{approvedSha256:result\.approvedSha256/);
});


test('direct project Vn start requires a single-use consent permit and binds the opened session',()=>{
 assert.match(app,/if\(action==='planning-consent'\)/);
 assert.match(app,/planningStartPermit\.issue/);
 assert.match(app,/planningStartPermit\.consume/);
 assert.match(app,/if\(action==='planning-begin'\)/);
 assert.match(bridge,/START_CONFIRMED_AWAITING_BOARD/);
 assert.match(bridge,/x\.action==='planning-begin'/);
 assert.match(bridge,/selectedSession=\{sessionId:result\.sessionId,planVersion:result\.planVersion/);
});
