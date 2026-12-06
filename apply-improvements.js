const fs = require('fs');
const path = 'www/index.html';
let s = fs.readFileSync(path, 'utf8');
function rep(a, b, label) {
  const n = s.split(a).length - 1;
  if (n !== 1) throw new Error(label + ': expected one match, got ' + n);
  s = s.replace(a, b);
}
const webm = `
/* ---------------- Matroska/WebM (H.264 only) -> same track shape as parse() ---------------- */
function parseMkv(u8){
  const dv=new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
  const MASTER=new Set([0x18538067,0x1549A966,0x1654AE6B,0xAE,0xE0,0xE1,0x1F43B675,0xA0]);
  let p=0, scale=1e6, cur=null, clusterTc=0, lastSample=null;
  const tr=new Map();
  const vint=(keep)=>{ const b=u8[p]; if(b===undefined) return null; let len=1, m=0x80; while(len<=8 && !(b&m)){ len++; m>>=1; } if(len>8||p+len>u8.length) return null;
    let v=keep?b:(b&(m-1)); let allOnes=(b&(m-1))===(m-1); for(let i=1;i<len;i++){ v=v*256+u8[p+i]; if(u8[p+i]!==255) allOnes=false; } p+=len; return {v,unknown:!keep&&allOnes}; };
  const uint=(s,n)=>{ let v=0; for(let i=0;i<n;i++) v=v*256+u8[s+i]; return v; };
  while(p<u8.length){
    const idv=vint(true); if(!idv) break; const id=idv.v;
    const szv=vint(false); if(!szv) break;
    if(MASTER.has(id)){
      if(id===0xAE){ cur={num:0,type:0,codec:'',priv:null,w:0,h:0,sr:48000,ch:2,s:[]}; tr.set('t'+tr.size,cur); }
      if(id===0xA0) lastSample=null;
      continue;
    }
    if(szv.unknown) break;
    const sz=szv.v, s=p; if(s+sz>u8.length) break; p=s+sz;
    if(id===0x2AD7B1) scale=uint(s,sz);
    else if(cur && id===0xD7) cur.num=uint(s,sz);
    else if(cur && id===0x83) cur.type=uint(s,sz);
    else if(cur && id===0x86) cur.codec=String.fromCharCode(...u8.subarray(s,s+sz));
    else if(cur && id===0x63A2) cur.priv=u8.slice(s,s+sz);
    else if(cur && id===0xB0) cur.w=uint(s,sz);
    else if(cur && id===0xBA) cur.h=uint(s,sz);
    else if(cur && id===0xB5) cur.sr=sz===4?dv.getFloat32(s):dv.getFloat64(s);
    else if(cur && id===0x9F) cur.ch=uint(s,sz);
    else if(id===0xE7) clusterTc=uint(s,sz);
    else if(id===0xFB && lastSample) lastSample.sync=false;
    else if(id===0xA3 || id===0xA1){
      const q0=p; p=s; const tn=vint(false); const rel=dv.getInt16(p); const flags=u8[p+2]; p+=3;
      const data=u8.subarray(p,s+sz); p=q0;
      if(!tn) continue; if(flags&0x06) throw new Error('laced blocks not supported');
      const t=[...tr.values()].find(x=>x.num===tn.v); if(!t) continue;
      const smp={ts:(clusterTc+rel)*scale/1e6,data,sync:id===0xA3?!!(flags&0x80):true};
      t.s.push(smp); lastSample=smp;
    }
  }
  const out=[];
  for(const t of tr.values()){
    if(!t.s.length) continue;
    const isV=t.type===1;
    if(isV){
      if(t.codec!=='V_MPEG4/ISO/AVC' || !t.priv) throw new Error('WebM video is '+(t.codec||'unknown')+', not H.264 - cannot convert without re-encoding');
      const avc1=box('avc1',zeros(6),u16(1),zeros(16),u16(t.w),u16(t.h),u32(0x00480000),u32(0x00480000),u32(0),u16(1),zeros(32),u16(0x18),u16(0xffff),box('avcC',t.priv));
      out.push(mk(t,90000,90,fbox('stsd',0,0,u32(1),avc1),t.w,t.h,'vide'));
    } else if(t.type===2){
      if(t.codec!=='A_OPUS' || !t.priv || t.priv.length<19) continue;     // other audio: dropped (MP3 fallback may cover)
      const ph=new DataView(t.priv.buffer,t.priv.byteOffset,t.priv.byteLength);
      const ch=t.priv[9], pre=ph.getUint16(10,true), rate=ph.getUint32(12,true), gain=ph.getInt16(16,true), fam=t.priv[18];
      const dOps=box('dOps',new Uint8Array([0,ch]),u16(pre),u32(rate),u16(gain&0xffff),new Uint8Array([fam]));
      const op=box('Opus',zeros(6),u16(1),zeros(8),u16(ch),u16(16),u16(0),u16(0),u32((48000<<16)>>>0),dOps);
      out.push(mk(t,48000,48,fbox('stsd',0,0,u32(1),op),0,0,'soun'));
    }
  }
  if(!out.length) throw new Error('no usable tracks in WebM');
  return out;
  function mk(t,timescale,perMs,stsd,w,h,type){
    const dts=t.s.map(x=>Math.round(x.ts*perMs)); const samples=[];
    for(let i=0;i<t.s.length;i++){
      let d=i+1<t.s.length?dts[i+1]-dts[i]:(samples.length?samples[i-1].dur:Math.round(timescale/30));
      if(d<=0) d=1;
      samples.push({data:t.s[i].data,dur:d,cto:0,sync:t.s[i].sync});
    }
    return {id:t.num,type,timescale,stsd,w,h,samples,firstDts:dts[0],dts:0};
  }
}
`;
rep('\n/* ---------------- public ---------------- */', '\n' + webm + '\n/* ---------------- public ---------------- */', 'insert WebM parser');
rep('const tracks=parse(u8);', "const tracks=(sniff(u8)==='webm')?parseMkv(u8):parse(u8);", 'route WebM parsing');
const cap = `
/* Capacitor build: the WebView ignores <a download>, so write through the Filesystem plugin (chunked) */
function capPlugins(){ try{ const C=window.Capacitor; if(C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.Filesystem) return C.Plugins; }catch(_){} return null; }
async function capWrite(P, blob, path, dir){
  const CH=3*262144; let first=true;
  for(let pos=0; pos<blob.size || first; pos+=CH){
    const buf=new Uint8Array(await blob.slice(pos,pos+CH).arrayBuffer());
    let bin=''; for(let i=0;i<buf.length;i+=0x8000) bin+=String.fromCharCode.apply(null,buf.subarray(i,i+0x8000));
    const data=btoa(bin);
    if(first){ await P.Filesystem.writeFile({path,data,directory:dir,recursive:true}); first=false; }
    else await P.Filesystem.appendFile({path,data,directory:dir});
    if(blob.size>CH) toast('💾 সেভ হচ্ছে… '+Math.min(100,Math.round((pos+CH)/blob.size*100))+'%',1500);
    if(blob.size===0) break;
  }
}
async function saveViaCapacitor(blob, name){
  const P=capPlugins(); if(!P) return false;
  try{ await capWrite(P, blob, 'LyricStudio/'+name, 'DOCUMENTS'); toast('✔ সেভ হয়েছে: Documents/LyricStudio/'+name, 5000); return true; }
  catch(e){ toast('সেভ ব্যর্থ: '+(e&&e.message||e), 5000); return false; }
}
async function shareViaCapacitor(blob, name){
  const P=capPlugins(); if(!P||!P.Share) return false;
  try{ await capWrite(P, blob, name, 'CACHE'); const u=await P.Filesystem.getUri({path:name,directory:'CACHE'});
    await P.Share.share({title:name,files:[u.uri],dialogTitle:'ফাইলটি সেভ/শেয়ার করুন'}); return true; }
  catch(e){ if(e&&/cancel/i.test(String(e.message||e))) return true; return false; }
}
`;
rep("try{ return !!AndroidSave.finish(id); }catch(_){ return false; }\n}", "try{ return !!AndroidSave.finish(id); }catch(_){ return false; }\n}\n" + cap, 'insert Capacitor file support');
rep("if(window.AndroidSave){ saveViaAndroid(blob, name); return; }", "if(window.AndroidSave){ saveViaAndroid(blob, name); return; }\n  if(capPlugins()){ saveViaCapacitor(blob, name); return; }", 'route native save');
rep("async function shareBlob(blob, name){\n  try{", "async function shareBlob(blob, name){\n  if(!window.AndroidSave && capPlugins()) return await shareViaCapacitor(blob, name);\n  try{", 'route native share');
rep("const cands = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4;codecs=avc1','video/mp4','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'];",
"const cands = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2','video/mp4;codecs=avc1','video/mp4','video/webm;codecs=h264,opus','video/webm;codecs=avc1,opus','video/x-matroska;codecs=avc1,opus','video/webm;codecs=h264','video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm'];", 'extend recorder mime types');
rep("if(ext==='mp4'){", "if(ext==='mp4' || /h264|avc1/i.test(type)){", 'handle H264 WebM');
rep("blob = r.blob; const i = r.info;", "blob = r.blob; ext = 'mp4'; const i = r.info;", 'force MP4 output');
fs.writeFileSync(path, s);
console.log('Improved source patched:', s.length, 'characters');
