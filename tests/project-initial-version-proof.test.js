import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveInitialProjectState} from '../project-initial-version-proof.js';

const boardId='5105949528',approvedV0={
 verified:true,boardId,planVersion:0,sha256:'a'.repeat(64),
 boardFingerprintSha256:'b'.repeat(64)
};
const input={boardId,approvedV0,versions:[],catalogComplete:true,
 boardFingerprintSha256:approvedV0.boardFingerprintSha256};

test('a verified new project with matching V0 and empty catalog is ready for V1 consent',()=>{
 const state=resolveInitialProjectState(input);
 assert.equal(state.action,'START_NEXT');
 assert.equal(state.status,'READY_TO_START');
 assert.equal(state.planVersion,1);
 assert.equal(state.boardMatches,true);
 assert.equal(state.readOnly,true);
 assert.equal(state.mondayWrites,0);
 assert.equal(state.sharePointWrites,0);
});

test('board drift blocks bootstrap without writes',()=>{
 const state=resolveInitialProjectState({...input,boardFingerprintSha256:'c'.repeat(64)});
 assert.equal(state.action,'MANUAL_REVIEW');
 assert.equal(state.status,'BLOCKED');
 assert.equal(state.boardMatches,false);
 assert.equal(state.mondayWrites,0);
 assert.equal(state.sharePointWrites,0);
});

test('incomplete catalog, an existing version, mismatched board, or invalid V0 is rejected',()=>{
 assert.throws(()=>resolveInitialProjectState({...input,catalogComplete:false}));
 assert.throws(()=>resolveInitialProjectState({...input,versions:[{planVersion:1}]}));
 assert.throws(()=>resolveInitialProjectState({...input,approvedV0:{...approvedV0,boardId:'5107075373'}}));
 assert.throws(()=>resolveInitialProjectState({...input,approvedV0:{...approvedV0,sha256:'bad'}}));
 assert.throws(()=>resolveInitialProjectState({...input,approvedV0:{...approvedV0,planVersion:1}}));
});
