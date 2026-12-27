// Party wall test (plan-draft3 P1), rewritten from the demo's test-switch.mjs. usage: node test-wall.mjs SITE_FOLDER
import {DatabaseSync} from 'node:sqlite';import {execFileSync as x} from 'child_process';import fs from 'fs';import crypto from 'crypto';import assert from 'assert';
const SITE=process.argv[2]||'/home/user/party-work/site';const HOST='nyc-explorer-nye.pages.dev';
const K1='a'.repeat(64),K2='b'.repeat(64),fp=k=>crypto.createHash('sha256').update(k).digest('hex');
const here=new URL('.',import.meta.url).pathname;
x('python3',[here+'pack.py','/tmp/pw1',fp(K1)+','+fp(K2),SITE]);x('python3',[here+'pack.py','/tmp/pw0','-']);
for(const d of['pw1','pw0'])fs.copyFileSync(`/tmp/${d}/_worker.js`,`/tmp/${d}.mjs`);
const W=(await import('/tmp/pw1.mjs?'+Date.now())).default,W0=(await import('/tmp/pw0.mjs?'+Date.now())).default;
// header values straight from the build's own _headers
const want={};for(const l of fs.readFileSync(SITE+'/_headers','utf8').split('\n').slice(1))if(l.trim()){const i=l.indexOf(':');want[l.slice(0,i).trim().toLowerCase()]=l.slice(i+1).trim()}
want['content-security-policy']=want['content-security-policy'].replace("script-src 'self' 'unsafe-inline'","script-src 'self'");assert(!/script-src[^;]*unsafe-inline/.test(want['content-security-policy']),'no inline scripts');
const sql=new DatabaseSync(':memory:');let broken=0,assetHits=0;
const DB={prepare(q){let a=[];const o={bind:(...v)=>(a=v,o),run:async()=>{if(broken)throw Error('db');return{meta:{changes:Number(sql.prepare(q).run(...a).changes)}}},first:async()=>{if(broken){if(broken>0&&broken<9)broken--;throw Error('db')}return sql.prepare(q).get(...a)??null}};return o}};
const files=fs.readdirSync('/tmp/pw1',{recursive:true}).filter(f=>fs.statSync('/tmp/pw1/'+f).isFile()&&f!=='_worker.js');
const ASSETS={fetch:async r=>{assetHits++;let p=decodeURIComponent(new URL(r.url).pathname).slice(1)||'index.html';const f='/tmp/pw1/'+p;const tag='"'+p+'"';if(r.headers.get('if-none-match')===tag)return new Response(null,{status:304,headers:{etag:tag}});return fs.existsSync(f)?new Response(fs.readFileSync(f),{headers:{etag:tag,'cache-control':'public, max-age=99','content-security-policy':"default-src *"}}):new Response('no',{status:404})}};
const env={DB,ASSETS};let n=0;const ok=(c,m)=>{n++;assert(c,m)};
const get=(p,o={},w=W,e=env,h=HOST)=>w.fetch(new Request('https://'+h+p,o),e);
const act=async(want,rev,o={})=>{const body=o.method==='GET'?undefined:(o.raw??JSON.stringify({key:o.key??K1,want,rev}));const h={origin:o.origin??'https://'+HOST,'content-type':o.ctype??'application/json'};if(body!==undefined)h['content-length']=o.len??String(Buffer.byteLength(body));const r=await get('/switch/do',{method:o.method||'POST',body,headers:h},o.w||W,o.env||env,o.host||HOST);let j={};try{j=await r.clone().json()}catch{}return{s:r.status,...j}};
const info=await(await get('/')).text();ok(info.includes('closed right now')&&!/demo/i.test(info.replace(/<[^>]+>/g,'')),'info page');
const sw=await(await get('/switch')).text();const visible=sw.replace(/<script>[\s\S]*?<\/script>/,'').replace(/<[^>]+>/g,' ')+[...sw.matchAll(/show\('[^']*','([^']*)','([^']*)'/g)].map(m=>m[1]+' '+m[2]).join(' ');
ok(!/demo/i.test(visible.replace(/demo-key/g,'')),'no word demo on the switch page: '+visible.match(/.{20}demo.{20}/i));ok(sw.includes('Turn on for 4 hours')&&sw.includes('Start 4 hours again'),'4 hours buttons');
const allowed=async(r,m)=>{const head=r.status!==304&&false;const b=Buffer.from(await r.arrayBuffer());if(b.length===0){ok(r.status!==304,'no 304 while closed '+m);n++;return}ok(r.headers.get('cache-control')==='no-store',m);ok(r.status===200||r.status===503,m+r.status);ok(head||b.toString()===info||b.toString()==='closed',m);ok(!/tile\.openstreetmap/.test(r.headers.get('content-security-policy')),'closed pages keep the strict set '+m)};
const sweep=async(h=HOST,e=env,w=W)=>{const was=assetHits;for(const f of [...files,'','_worker.js','_headers','index','nothing.js','closed.jpg'])for(const p of ['/'+f,'//'+f,'/'+f.toUpperCase(),'/'+f+'?a=1','/%2e/'+f,'/x/../'+f])for(const o of [{},{method:'HEAD'},{method:'POST',body:'x'},{headers:{range:'bytes=0-99'}},{headers:{'if-none-match':'"'+(f||'index.html')+'"'}}])await allowed(await get(p,o,w,e,h),p);ok(assetHits===was,'files never touched')};
await sweep();
ok((await act('look',0,{key:'no'})).s===400);ok((await act('on',0,{key:''})).s===400);ok((await act('on',0,{key:'c'.repeat(64)})).s===403,'third key refused');
ok((await act('on',0,{key:fp(K1)})).s===403,'a fingerprint is not a key');ok((await act('on',0,{ctype:'text/plain'})).s===400,'json only');ok((await act('on',0,{len:'9999'})).s===400,'size checked first');
ok((await act('on',-1)).s===400&&(await act('on',1.5)).s===400&&(await act('on','0')).s===400,'rev must be a whole number');ok((await act('jump',0)).s===400);ok((await act('on',0,{raw:'{"key":'})).s===400);
ok((await act('on',0,{host:'abc.nyc-explorer-nye.pages.dev'})).left===undefined,'other address cannot switch');ok((await act('on',0,{w:W0,host:'abc.nyc-explorer-nye.pages.dev'})).left===undefined,'other address closed before keys too');
{const r=await act('look',0,{env:{ASSETS}});ok(r.s===503&&r.error==='unknown','switch error is JSON')}ok((await act('on',0,{origin:'https://evil.example'})).s===405);ok((await act('on',0,{method:'GET'})).s===405);
ok((await act('on',0,{w:W0})).s===403,'before a key exists nobody can switch');sql.exec('CREATE TABLE IF NOT EXISTS party (id INTEGER PRIMARY KEY, rev INTEGER, on_at INTEGER)');sql.exec('INSERT OR REPLACE INTO party VALUES (1,0,'+Date.now()+')');await sweep(HOST,env,W0);sql.exec('DROP TABLE party');await sweep(HOST,env,W0);await sweep('abc.nyc-explorer-nye.pages.dev',env,W0);
let a=await act('on',0);ok(a.ok&&a.rev===1&&a.left>4*3600e3-1000&&a.left<=4*3600e3,'on 4h '+a.left);
for(const f of files){const r=await get('/'+f);ok(Buffer.from(await r.arrayBuffer()).equals(fs.readFileSync('/tmp/pw1/'+f)),f);ok(r.headers.get('cache-control')==='no-store',f);for(const [k,v] of Object.entries(want))ok(r.headers.get(k)===v,f+' '+k)}
await sweep('abc.nyc-explorer-nye.pages.dev');await sweep(HOST,{ASSETS});
broken=99;await sweep();broken=0;await act('on',3);broken=1;ok((await (await get('/index.html')).text())!==info&&broken===0,'one hiccup is retried');broken=0;
// restart with the second key: clock starts again
sql.prepare('UPDATE party SET on_at=?').run(Date.now()-3*3600e3);a=await act('on',1,{key:K2});ok(a.ok&&a.rev===2&&a.left>4*3600e3-1000,'restart by second key');
{const [x,y]=await Promise.all([act('on',2),act('off',2)]);ok((x.ok===true)+(y.ok===true)===1,'two taps at once: exactly one wins')}
sql.prepare('UPDATE party SET rev=2,on_at=?').run(Date.now());a=await act('off',2);ok(a.ok&&a.left===0&&a.rev===3);await sweep();
ok((await act('on',2)).ok===false,'a late ON after OFF does nothing');ok((await act('look',0)).left===0);await sweep();
const set=v=>sql.prepare('UPDATE party SET on_at=?').run(v),H=3600e3;
for(const [v,open] of [[Date.now()-4*H+60000,1],[Date.now()-4*H-1,0],[Date.now()+5*H,0],[0,0]]){set(v);ok(((await (await get('/index.html')).text())!==info)===!!open,v)}
const real=Date.now;set(real()-H);Date.now=()=>real()+3*H+1;ok((await (await get('/index.html')).text())===info,'closes by itself');Date.now=real;
const src=fs.readFileSync('/tmp/pw1/_worker.js','utf8');ok(!/\bdemo\b/i.test(src.match(/prepare\('[^']*'/g).join(' '))&&/party/.test(src),'SQL names only party');
sql.exec('DROP TABLE party');await sweep();
console.log(n,'checks passed,',files.length,'files');
