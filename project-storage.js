import {versionLayout,VERSION_FOLDERS,VERSION_ROOT,versionFolder} from './version-workspace-layout.js';
// Project folder provisioning on the top-level, Microsoft-authenticated page.
// No Monday API calls; no overwrite or deletion of existing SharePoint files.
export const PROJECT_FOLDERS=Object.freeze(['Draft-Plans','Approved-Plans','Sync-Status','Backups','Logs']);
const VERSIONED_PROJECT_FOLDERS=Object.freeze(['Approved-Plans',VERSION_ROOT]);
export function createProjectStorage({driveId,getAccessToken,fetcher=fetch,assertCurrent=()=>true}={}){
 if(typeof driveId!=='string'||!/^b![-_A-Za-z0-9]+$/.test(driveId)||
    [getAccessToken,fetcher,assertCurrent].some(fn=>typeof fn!=='function'))
  throw Error('Hibás SharePoint-tárhelykonfiguráció.');
 const root='https://graph.microsoft.com/v1.0/drives/'+encodeURIComponent(driveId);
 const guard=()=>{
  if(assertCurrent()!==true)throw Error('A Microsoft-fiók vagy a projektkapcsolat megváltozott.');
 };
 async function request(path,options={}){
  guard();const token=await getAccessToken();guard();
  if(!token)throw new Error('Microsoft bejelentkezes szukseges.');
  const response=await fetcher(root+path,{...options,cache:'no-store',redirect:'error',headers:{Authorization:'Bearer '+token,Accept:'application/json',...options.headers}});
  guard();
  if(!response.ok){const error=new Error('SharePoint Graph HTTP '+response.status);error.status=response.status;throw error;}
  const value=await response.json();guard();return value;
 }
 async function folder(path,parentId,name,create){
  const address='/root:/'+path.split('/').map(encodeURIComponent).join('/')+
   '?$select=id,name,folder,parentReference';
  const read=async()=>{
   try{return await request(address);}
   catch(err){if(err.status===404)return null;throw err;}
  };
  let value=await read(),created=null;
  if(!value&&create){
   try{
    created=await request('/items/'+encodeURIComponent(parentId)+'/children',{
     method:'POST',headers:{'Content-Type':'application/json'},
     body:JSON.stringify({name,folder:{},'@microsoft.graph.conflictBehavior':'fail'})
    });
   }catch(err){if(err.status!==409)throw err;}
   value=await read();
  }
  if(!value&&!create)return null;
  if(!value?.id||!value.folder||value.name!==name||
     value.parentReference?.id!==parentId||value.parentReference.driveId!==driveId||
     (created&&created.id!==value.id))
   throw Error('A SharePoint-mappa nem ellenőrizhető: '+path);
  return value;
 }
 async function projectFolder(boardId,create){
  if(typeof boardId!=='string'||!/^\d{5,20}$/.test(boardId))throw Error('Érvénytelen Monday Board ID.');
  const library=await request('/root?$select=id,folder');
  if(!library?.id||!library.folder)throw Error('Hibás SharePoint-dokumentumtár.');
  const projects=await folder('Projects',library.id,'Projects',create);
  return projects?folder('Projects/'+boardId,projects.id,boardId,create):null;
 }
 async function ensure(boardId){
  const project=await projectFolder(boardId,true),path='Projects/'+boardId;
  for(const name of PROJECT_FOLDERS)await folder(path+'/'+name,project.id,name,true);
  return {boardId,path,folders:[...PROJECT_FOLDERS],verification:'folder-metadata'};
 }
 async function versionedProject(boardId,create){
  const path='Projects/'+boardId,project=await projectFolder(boardId,create);
  if(!project)return {boardId,path,ready:false};
  const folders=[];
  for(const name of VERSIONED_PROJECT_FOLDERS){
   if(await folder(path+'/'+name,project.id,name,create))folders.push(name);
  }
  return {boardId,path,folders,ready:folders.length===VERSIONED_PROJECT_FOLDERS.length,
   verification:'folder-metadata',filesCreated:0,mondayWrites:0};
 }

 // Individual version directories are prepared by the version start action.
 async function ensureVersion(boardId,version){
  const layout=versionLayout(boardId,version);
  const project=await projectFolder(boardId,true);
  await folder(layout.root+'/Approved-Plans',project.id,'Approved-Plans',true);
  const versions=await folder(layout.root+'/'+VERSION_ROOT,project.id,VERSION_ROOT,true);
  const versionDir=await folder(layout.versionRoot,versions.id,versionFolder(version),true);
  const ids=new Set();
  for(const name of VERSION_FOLDERS){
   const item=await folder(layout.versionRoot+'/'+name,versionDir.id,name,true);
   if(ids.has(item.id))throw Error('Ismétlődő SharePoint-mappaazonosító.');
   ids.add(item.id);
  }
  return Object.freeze({boardId,planVersion:version,path:layout.versionRoot,
   legacy:false,folders:[...VERSION_FOLDERS],manifest:layout.manifest,
   verification:'folder-metadata',filesCreated:0,mondayWrites:0});
 }
 return Object.freeze({ensure,ensureVersion,
  inspectVersionedProject:boardId=>versionedProject(boardId,false),
  ensureVersionedProject:boardId=>versionedProject(boardId,true)});
}
