import test from 'node:test';
import assert from 'node:assert/strict';
import {createProjectStorage,PROJECT_FOLDERS} from '../project-storage.js';

const driveId='b!example',boardId='5109233675',project='Projects/'+boardId;
function fixture({concurrentPath,loseResponseAt,assertCurrent}={}){
 const folders=new Map([['',{id:'root',folder:{}}]]),writes=[];
 const add=(path,parentId)=>{
  const item={id:'folder-'+folders.size,name:path.split('/').at(-1),folder:{},
   parentReference:{id:parentId,driveId}};
  folders.set(path,item);return item;
 };
 add('Projects','root');
 const fetcher=async(url,options={})=>{
  const address=new URL(url).pathname;
  if(options.method==='POST'){
   const parentId=decodeURIComponent(address.split('/items/')[1].split('/children')[0]);
   const parent=[...folders].find(([,v])=>v.id===parentId)?.[0];
   assert.notEqual(parent,undefined);
   const {name,folder,'@microsoft.graph.conflictBehavior':conflict}=JSON.parse(options.body);
   assert.deepEqual(folder,{});
   assert.equal(conflict,'fail');
   const path=parent?parent+'/'+name:name;
   if(path===concurrentPath&&!folders.has(path)){
    add(path,parentId);
    return {ok:false,status:409};
   }
   assert.equal(folders.has(path),false,'POST must never overwrite an item');
   const item=add(path,parentId);writes.push(path);
   if(path===loseResponseAt)throw Error('SharePoint response lost');
   return {ok:true,status:201,json:async()=>item};
  }
  assert.ok(!options.method||options.method==='GET');
  const path=decodeURIComponent(address.split('/root:/')[1]||'');
  const item=folders.get(path);
  return item?{ok:true,json:async()=>item}:{ok:false,status:404};
 };
 return {folders,writes,store:createProjectStorage({driveId,getAccessToken:async()=> 'mock',fetcher,assertCurrent})};
}

test('creates missing legacy board folders and leaves existing folders unchanged',async()=>{
 const {store,writes}=fixture();
 const result=await store.ensure(boardId);
 assert.equal(result.path,project);
 assert.deepEqual(result.folders,PROJECT_FOLDERS);
 assert.equal(writes.length,6);
 await store.ensure(boardId);
 assert.equal(writes.length,6);
});

test('prepares only the project roots and verifies the configured board directory',async()=>{
 const {store,writes}=fixture();
 assert.equal((await store.inspectVersionedProject(boardId)).ready,false);
 assert.deepEqual(writes,[]);
 const proof=await store.ensureVersionedProject(boardId);
 assert.deepEqual(writes,[project,project+'/Approved-Plans',project+'/Versions']);
 assert.equal(proof.ready,true);
 assert.equal(proof.boardId,boardId);
 assert.deepEqual(proof.folders,['Approved-Plans','Versions']);
 assert.equal(proof.filesCreated,0);
 assert.equal(proof.mondayWrites,0);
 assert.equal((await store.inspectVersionedProject(boardId)).ready,true);
 await store.ensureVersionedProject(boardId);
 assert.equal(writes.length,3);
});

test('reconciles a concurrent directory and resumes after a lost creation response',async()=>{
 const {store,writes}=fixture({concurrentPath:project,loseResponseAt:project+'/Approved-Plans'});
 await assert.rejects(()=>store.ensureVersionedProject(boardId),/response lost/);
 assert.deepEqual(writes,[project+'/Approved-Plans']);
 assert.equal((await store.inspectVersionedProject(boardId)).ready,false);
 assert.equal((await store.ensureVersionedProject(boardId)).ready,true);
 assert.deepEqual(writes,[project+'/Approved-Plans',project+'/Versions']);
});

test('folder preparation stops on a conflicting item or an invalidated connection',async()=>{
 let current=true;
 const {store,folders,writes}=fixture({assertCurrent:()=>current});
 folders.set(project,{id:'file-id',name:boardId,file:{},parentReference:{id:folders.get('Projects').id,driveId}});
 await assert.rejects(()=>store.ensureVersionedProject(boardId),/nem ellenőrizhető/);
 folders.delete(project);
 current=false;
 await assert.rejects(()=>store.ensureVersionedProject(boardId),/projektkapcsolat megváltozott/);
 assert.deepEqual(writes,[]);
});

test('version provisioning creates the version subtree without legacy folders',async()=>{
 const {store,writes,folders}=fixture();
 const first=await store.ensureVersion(boardId,3);
 assert.equal(first.path,project+'/Versions/V0003');
 assert.deepEqual(first.folders,['Session','Drafts','Approved','Sync']);
 assert.equal(first.filesCreated,0);assert.equal(first.mondayWrites,0);
 assert.equal(writes.length,8);
 await store.ensureVersion(boardId,3);
 assert.equal(writes.length,8);
 await store.ensureVersion(boardId,4);
 assert.equal(writes.length,13);
 assert.equal(folders.has(project+'/Draft-Plans'),false);
 assert.equal(folders.has(first.manifest),false);
});

test('rejects invalid board and version identifiers before any Graph request',async()=>{
 let calls=0;
 const store=createProjectStorage({driveId,getAccessToken:async()=>'token',fetcher:async()=>{calls++;throw Error('network');}});
 await assert.rejects(()=>store.ensure('../../5105949528'),/Board ID/);
 await assert.rejects(()=>store.ensureVersionedProject('../board'),/Board ID/);
 await assert.rejects(()=>store.ensureVersion(boardId,0),/version/);
 await assert.rejects(()=>store.ensureVersion('../board',3));
 assert.equal(calls,0);
});
