import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,dirname} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const PRECACHE=fileURLToPath(new URL("../scripts/precache.py",import.meta.url));
const SW=fileURLToPath(new URL("../ro-survivors-frontend-2026-12-02/sw.js",import.meta.url));

function fixture(files,run){
  const root=mkdtempSync(join(tmpdir(),"ro-offline-files-"));
  try{
    for(const [name,body] of Object.entries(files)){
      mkdirSync(dirname(join(root,name)),{recursive:true});
      writeFileSync(join(root,name),body);
    }
    run(root);
  }finally{rmSync(root,{recursive:true,force:true});}
}
const list=root=>{
  const result=spawnSync("python3",[PRECACHE,"--root",root,"--offline-files"],{encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  return JSON.parse(result.stdout);
};

test("offline-files.json lists every published game file with its byte size",()=>fixture({
  "index.html":"<html></html>","sw.js":"// worker","status.json":"{}","favicon.ico":"ico",
  "splash/geffen.jpg":"jpeg","assets/bgm/title.mp3":"music","assets/maps/prontera/atlas.png":"atlas",
  "backup-info/old.html":"backup","nested/backup-info/kept.txt":"kept",".hidden":"hidden",
},(root)=>{
  const manifest=list(root);
  assert.deepEqual(manifest.files,[
    ["assets/bgm/title.mp3",5],["assets/maps/prontera/atlas.png",5],["favicon.ico",3],["index.html",13],
    ["nested/backup-info/kept.txt",4],["splash/geffen.jpg",4],["status.json",2],
  ]);
  assert.equal(manifest.count,7);
  assert.equal(manifest.bytes,36);
}));

test("offline-files.json follows changes to the game files",()=>fixture({"index.html":"a","assets/x.png":"bb"},(root)=>{
  const before=list(root);
  writeFileSync(join(root,"assets/x.png"),"bbbb");
  writeFileSync(join(root,"assets/new.wav"),"c");
  const after=list(root);
  assert.notDeepEqual(after,before);
  assert.deepEqual(after.files,[["assets/new.wav",1],["assets/x.png",4],["index.html",1]]);
}));

// ---- service worker ----
class FakeCache {
  constructor(){this.entries=new Map();}
  key(req){const url=new URL(typeof req==="string"?req:req.url,"https://example.test/games/ro/");url.search="";return url.href;}
  async put(req,res){this.entries.set(this.key(req),res.clone());}
  async match(req,opts={}){
    const wanted=this.key(req);
    for(const [key,res] of this.entries){
      if(key===wanted)return res.clone();
      if(opts.ignoreSearch && key.split("?")[0]===wanted.split("?")[0])return res.clone();
    }
    return undefined;
  }
  async keys(){return [...this.entries.keys()].map(url=>new Request(url));}
}

async function worker({network=async()=>new Response("network",{status:200})}={}){
  const listeners=new Map();
  const stores=new Map();
  const caches={
    async open(name){if(!stores.has(name))stores.set(name,new FakeCache());return stores.get(name);},
    async keys(){return [...stores.keys()];},
    async match(req,opts={}){for(const cache of stores.values()){const hit=await cache.match(req,opts);if(hit)return hit;}return undefined;},
  };
  const self={
    registration:{scope:"https://example.test/games/ro/"},
    addEventListener:(name,callback)=>listeners.set(name,callback),
    clients:{matchAll:async()=>[],claim:async()=>{}},
  };
  const source=readFileSync(SW,"utf8")
    .replace("ro-shell-__SHELL__","ro-shell-test").replace("ro-assets-__ASSETS__","ro-assets-test")
    .replace("atob('__PRECACHE__')","atob('"+Buffer.from("[]").toString("base64")+"')").replace("'__RELEASE__'","'1.0.0'");
  const context=vm.createContext({self,caches,fetch:network,Request,Response,Headers,URL,AbortController,TextEncoder,TextDecoder,console,setTimeout,clearTimeout,atob});
  vm.runInContext(source,context);
  const dispatch=async(url,headers={})=>{
    let responded;
    const request=new Request(url,{headers});
    listeners.get("fetch")({request,respondWith(promise){responded=promise;}});
    return responded?await responded:null;
  };
  return {dispatch,caches,context};
}

const MUSIC="0123456789abcdefghijklmnopqrstuvwxyz";

test("a Range request for a cached music file is answered with 206 from the cache",async()=>{
  let networkCalls=0;
  const w=await worker({network:async()=>{networkCalls++;return new Response("network");}});
  const assets=await w.caches.open("ro-assets-test");
  await assets.put("https://example.test/games/ro/assets/bgm/title.mp3",new Response(MUSIC,{headers:{"content-type":"audio/mpeg"}}));

  const first=await w.dispatch("https://example.test/games/ro/assets/bgm/title.mp3",{range:"bytes=0-1"});
  assert.equal(first.status,206);
  assert.equal(first.headers.get("content-range"),"bytes 0-1/36");
  assert.equal(first.headers.get("content-length"),"2");
  assert.equal(first.headers.get("content-type"),"audio/mpeg");
  assert.equal(first.headers.get("accept-ranges"),"bytes");
  assert.equal(await first.text(),"01");

  const middle=await w.dispatch("https://example.test/games/ro/assets/bgm/title.mp3",{range:"bytes=10-19"});
  assert.equal(middle.status,206);
  assert.equal(middle.headers.get("content-range"),"bytes 10-19/36");
  assert.equal(await middle.text(),"abcdefghij");

  const open=await w.dispatch("https://example.test/games/ro/assets/bgm/title.mp3",{range:"bytes=30-"});
  assert.equal(open.headers.get("content-range"),"bytes 30-35/36");
  assert.equal(await open.text(),"uvwxyz");

  const suffix=await w.dispatch("https://example.test/games/ro/assets/bgm/title.mp3",{range:"bytes=-4"});
  assert.equal(suffix.headers.get("content-range"),"bytes 32-35/36");
  assert.equal(await suffix.text(),"wxyz");

  const beyond=await w.dispatch("https://example.test/games/ro/assets/bgm/title.mp3",{range:"bytes=20-500"});
  assert.equal(beyond.headers.get("content-range"),"bytes 20-35/36");

  const unsatisfiable=await w.dispatch("https://example.test/games/ro/assets/bgm/title.mp3",{range:"bytes=36-"});
  assert.equal(unsatisfiable.status,416);
  assert.equal(unsatisfiable.headers.get("content-range"),"bytes */36");
  assert.equal(networkCalls,0);
});

test("a Range request for a file that is not cached goes to the network as before",async()=>{
  let networkCalls=0;
  const w=await worker({network:async(req)=>{networkCalls++;assert.equal(req.headers.get("range"),"bytes=0-1");return new Response("net",{status:206});}});
  const res=await w.dispatch("https://example.test/games/ro/assets/bgm/field.mp3",{range:"bytes=0-1"});
  assert.equal(networkCalls,1);
  assert.equal(await res.text(),"net");
});

test("requests without Range keep the cache-first behaviour for assets",async()=>{
  const w=await worker({network:async()=>new Response("network")});
  const assets=await w.caches.open("ro-assets-test");
  await assets.put("https://example.test/games/ro/assets/bgm/title.mp3",new Response(MUSIC,{headers:{"content-type":"audio/mpeg"}}));
  const res=await w.dispatch("https://example.test/games/ro/assets/bgm/title.mp3");
  assert.equal(res.status,200);
  assert.equal(await res.text(),MUSIC);
});

test("the offline download saves every listed file into the shell or assets cache and resumes by skipping cached ones",async()=>{
  const files={"index.html":"<html>game</html>","splash/geffen.jpg":"jpeg-bytes","assets/bgm/title.mp3":MUSIC,"assets/maps/a.png":"map"};
  const fetched=[];
  const w=await worker({network:async(input)=>{
    const url=new URL(typeof input==="string"?input:input.url);
    const path=url.pathname.replace("/games/ro/","");
    fetched.push(path);
    if(path==="offline-files.json"){
      const entries=Object.entries(files).map(([name,body])=>[name,body.length]);
      return new Response(JSON.stringify({files:entries,count:entries.length,bytes:entries.reduce((n,[,s])=>n+s,0)}),{headers:{"content-type":"application/json"}});
    }
    if(path in files)return new Response(files[path],{headers:{"content-length":String(files[path].length)}});
    return new Response("missing",{status:404});
  }});
  const shell=await w.caches.open("ro-shell-test");
  await shell.put("https://example.test/games/ro/index.html",new Response(files["index.html"],{headers:{"content-length":String(files["index.html"].length)}}));

  await w.context.startOfflineDownload();
  assert.equal(vm.runInContext("offlineState",w.context).state,"done");
  assert.equal(vm.runInContext("offlineState",w.context).doneFiles,4);
  assert.equal(vm.runInContext("offlineState",w.context).totalFiles,4);
  assert.equal(vm.runInContext("offlineState",w.context).doneBytes,vm.runInContext("offlineState",w.context).totalBytes);
  assert.deepEqual(fetched.filter(p=>p!=="offline-files.json").sort(),["assets/bgm/title.mp3","assets/maps/a.png","splash/geffen.jpg"]);
  const assets=await w.caches.open("ro-assets-test");
  assert.equal(await (await assets.match("https://example.test/games/ro/assets/bgm/title.mp3")).text(),MUSIC);
  assert.equal(await (await shell.match("https://example.test/games/ro/splash/geffen.jpg")).text(),"jpeg-bytes");

  // running it again downloads nothing new
  fetched.length=0;
  await w.context.startOfflineDownload();
  assert.deepEqual(fetched.filter(p=>p!=="offline-files.json"),[]);
  assert.equal(vm.runInContext("offlineState",w.context).state,"done");

  // music saved by the download plays through Range requests
  const range=await w.dispatch("https://example.test/games/ro/assets/bgm/title.mp3",{range:"bytes=2-5"});
  assert.equal(range.status,206);
  assert.equal(await range.text(),"2345");
});
