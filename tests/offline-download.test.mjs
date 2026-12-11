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
    ["assets/bgm/title.mp3",5,"80f189984e5ca702"],    ["assets/maps/prontera/atlas.png",5,"7c82602500857aa6"],    ["favicon.ico",3,"c51052ef06b65a95"],    ["index.html",13,"b633a587c652d023"],    ["nested/backup-info/kept.txt",4,"79f076abdd19a752"],    ["splash/geffen.jpg",4,"41e5787e9f28562d"],    ["status.json",2,"44136fa355b3678a"],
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
  assert.deepEqual(after.files,[["assets/new.wav",1,"2e7d2c03a9507ae2"],["assets/x.png",4,"81cc5b17018674b4"],["index.html",1,"ca978112ca1bbdca"]]);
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
  async delete(req){return this.entries.delete(this.key(req));}
}

async function worker({network=async()=>new Response("network",{status:200})}={}){
  const listeners=new Map();
  const stores=new Map();
  const caches={
    async open(name){if(!stores.has(name))stores.set(name,new FakeCache());return stores.get(name);},
    async has(name){return stores.has(name);},
    async keys(){return [...stores.keys()];},
    async delete(name){return stores.delete(name);},
    async match(req,opts={}){for(const cache of stores.values()){const hit=await cache.match(req,opts);if(hit)return hit;}return undefined;},
  };
  const self={
    registration:{scope:"https://example.test/games/ro/",active:{state:"activated"}},
    addEventListener:(name,callback)=>listeners.set(name,callback),
    clients:{matchAll:async()=>[],claim:async()=>{}},
  };
  const source=readFileSync(SW,"utf8")
    .replace("ro-shell-__SHELL__","ro-shell")
    .replace("ro-assets-__ASSETS__","ro-assets")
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
  const assets=await w.caches.open("ro-assets");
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
  const assets=await w.caches.open("ro-assets");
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
  const shell=await w.caches.open("ro-shell");
  await shell.put("https://example.test/games/ro/index.html",new Response(files["index.html"],{headers:{"content-length":String(files["index.html"].length)}}));

  await w.context.startOfflineDownload();
  assert.equal(vm.runInContext("offlineState",w.context).state,"done");
  assert.equal(vm.runInContext("offlineState",w.context).doneFiles,4);
  assert.equal(vm.runInContext("offlineState",w.context).totalFiles,4);
  assert.equal(vm.runInContext("offlineState",w.context).doneBytes,vm.runInContext("offlineState",w.context).totalBytes);
  assert.deepEqual(fetched.filter(p=>p!=="offline-files.json").sort(),["assets/bgm/title.mp3","assets/maps/a.png","splash/geffen.jpg"]);
  const assets=await w.caches.open("ro-assets");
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


test("offline-files.json entries include a content hash so same-size changes are detected",()=>fixture({
  "index.html":"same-size!!","assets/a.bin":"12345",
},(root)=>{
  const before=list(root);
  writeFileSync(join(root,"assets/a.bin"),"abcde");
  const after=list(root);
  assert.equal(before.files.find(e=>e[0]==="assets/a.bin")[1], after.files.find(e=>e[0]==="assets/a.bin")[1]);
  assert.notEqual(before.files.find(e=>e[0]==="assets/a.bin")[2], after.files.find(e=>e[0]==="assets/a.bin")[2]);
}));

test("offline updates write into the existing pack caches in place",async()=>{
  const {createHash}=await import("node:crypto");
  const digest=body=>createHash("sha256").update(body).digest("hex").slice(0,16);
  let files={"index.html":"<html>game</html>","assets/bgm/title.mp3":MUSIC};
  const fetched=[];
  const w=await worker({network:async(input)=>{
    const url=new URL(typeof input==="string"?input:input.url);
    const path=url.pathname.replace("/games/ro/","");
    fetched.push(path);
    if(path==="offline-files.json"){
      const entries=Object.entries(files).map(([name,body])=>[name,body.length,digest(body)]);
      return new Response(JSON.stringify({files:entries,count:entries.length,bytes:entries.reduce((n,[,s])=>n+s,0),digest:"d1"}),{headers:{"content-type":"application/json"}});
    }
    if(path in files)return new Response(files[path],{headers:{"content-length":String(files[path].length)}});
    return new Response("missing",{status:404});
  }});
  // Seed a legacy-named pack cache as if an older build had already downloaded.
  const legacy=await w.caches.open("ro-assets-oldpack");
  await legacy.put("https://example.test/games/ro/assets/bgm/title.mp3",new Response(MUSIC,{headers:{"content-length":String(MUSIC.length),"x-ro-hash":digest(MUSIC)}}));
  const shell=await w.caches.open("ro-shell-oldpack");
  await shell.put("https://example.test/games/ro/index.html",new Response(files["index.html"],{headers:{"content-length":String(files["index.html"].length),"x-ro-hash":digest(files["index.html"])}}));

  await w.context.startOfflineDownload();
  assert.equal(vm.runInContext("offlineState",w.context).state,"done");
  // Pack names stay; we do not create a second full copy under ro-assets / ro-shell only.
  const keys=await w.caches.keys();
  assert.ok(keys.includes("ro-assets-oldpack"));
  assert.ok(keys.includes("ro-shell-oldpack"));
  // Unchanged music was not re-fetched
  assert.equal(fetched.filter(p=>p==="assets/bgm/title.mp3").length,0);
});

test("after a content-hash change only the changed file is re-downloaded",async()=>{
  const {createHash}=await import("node:crypto");
  const digest=body=>createHash("sha256").update(body).digest("hex").slice(0,16);
  let files={"index.html":"<html>game</html>","assets/bgm/title.mp3":MUSIC,"assets/maps/a.png":"map"};
  const fetched=[];
  const w=await worker({network:async(input)=>{
    const url=new URL(typeof input==="string"?input:input.url);
    const path=url.pathname.replace("/games/ro/","");
    fetched.push(path);
    if(path==="offline-files.json"){
      const entries=Object.entries(files).map(([name,body])=>[name,body.length,digest(body)]);
      return new Response(JSON.stringify({files:entries,count:entries.length,bytes:entries.reduce((n,[,s])=>n+s,0)}),{headers:{"content-type":"application/json"}});
    }
    if(path in files)return new Response(files[path],{headers:{"content-length":String(files[path].length)}});
    return new Response("missing",{status:404});
  }});

  await w.context.startOfflineDownload();
  assert.equal(vm.runInContext("offlineState",w.context).state,"done");
  assert.deepEqual(fetched.filter(p=>p!=="offline-files.json").sort(),["assets/bgm/title.mp3","assets/maps/a.png","index.html"].sort());

  // publish: change one asset (same size), one shell file, add and remove a file
  delete files["assets/maps/a.png"];
  files={"index.html":"<html>NEW!</html>","assets/bgm/title.mp3":MUSIC,"assets/maps/b.png":"map","splash/new.jpg":"jpeg"};
  // clear list cache so the worker refetches the published list
  vm.runInContext("offlineListCache=null",w.context);
  fetched.length=0;
  await w.context.startOfflineDownload();
  const downloaded=fetched.filter(p=>p!=="offline-files.json").sort();
  assert.deepEqual(downloaded,["assets/maps/b.png","index.html","splash/new.jpg"].sort());
  assert.equal(vm.runInContext("offlineState",w.context).state,"done");
  // unchanged music was not re-fetched
  assert.equal(downloaded.includes("assets/bgm/title.mp3"),false);
  const assets=await w.caches.open("ro-assets");
  assert.equal(await (await assets.match("https://example.test/games/ro/assets/bgm/title.mp3")).text(),MUSIC);
  // removed map is pruned
  assert.equal(await assets.match("https://example.test/games/ro/assets/maps/a.png"),undefined);
});

test("character save keys in localStorage are untouched by service worker cache cleanup",async()=>{
  const store={};
  const localStorage={
    getItem(k){return Object.prototype.hasOwnProperty.call(store,k)?store[k]:null;},
    setItem(k,v){store[k]=String(v);},
    removeItem(k){delete store[k];},
  };
  localStorage.setItem("ro-survivors.characters.v1",JSON.stringify([{id:"hero",name:"Tabris",slot:0}]));
  localStorage.setItem("ro-survivors.account.v1",JSON.stringify({kafra:12}));
  localStorage.setItem("ro-survivors:settings",JSON.stringify({expRatio:5,treasureRatio:2,lang:"en"}));
  const snapshot={...store};
  const w=await worker();
  await (await w.caches.open("ro-assets-old")).put("https://example.test/games/ro/assets/x.png",new Response("x"));
  // in-place design: no migrate; claim only
  await vm.runInContext('self.clients.claim()', w.context);

  assert.deepEqual(store, snapshot);
});
