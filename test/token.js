const fs=require('fs'),vm=require('vm'),path=require('path');
// minimal DOM + localStorage stubs
const store=new Map();
const localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
const els={};
function fakeEl(){return{value:'',checked:false,innerHTML:'',addEventListener(){},
  querySelector(){return{addEventListener(){}}},querySelectorAll(){return[]}}}
const document={addEventListener(){},getElementById:id=>els[id]||(els[id]=fakeEl())};
['wigleToken','wigleRemember','wigleStatus','wdgKey','wdgRemember','wdgStatus'].forEach(id=>els[id]=fakeEl());
const sandbox={document,localStorage,window:{},TextDecoder,console};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8'),sandbox);
const {persistKey,renderKeyStatus}=sandbox;
const A=(c,m)=>{if(!c){console.error('❌',m);process.exitCode=1}else console.log('✅',m)};

// ---- WiGLE token: one-time use (Remember unchecked) ----
renderKeyStatus('ls_wigle_token','wigleToken','wigleRemember','wigleStatus');
A(localStorage.getItem('ls_wigle_token')===null,'wigle one-time: not in localStorage by default');
A(/Not saved/.test(els.wigleStatus.innerHTML),'wigle one-time: status shows "Not saved"');

// ---- WiGLE token: Remember ticked -> persists to THEIR browser ----
els.wigleToken.value='QUlEOnRva2Vu';els.wigleRemember.checked=true;
persistKey('ls_wigle_token','wigleToken','wigleRemember','wigleStatus');
A(localStorage.getItem('ls_wigle_token')==='QUlEOnRva2Vu','wigle remember: persisted to localStorage');
A(/Saved in this browser only/.test(els.wigleStatus.innerHTML),'wigle remember: status shows saved-in-browser');

// ---- Forget: Remember unticked -> wiped ----
els.wigleRemember.checked=false;
persistKey('ls_wigle_token','wigleToken','wigleRemember','wigleStatus');
A(localStorage.getItem('ls_wigle_token')===null,'wigle forget: removed from localStorage');
A(/Not saved/.test(els.wigleStatus.innerHTML),'wigle forget: status back to "Not saved"');

// ---- WDGWars key: independent storage key, same mechanics ----
els.wdgKey.value='0123456789abcdef';els.wdgRemember.checked=true;
persistKey('ls_wdg_key','wdgKey','wdgRemember','wdgStatus');
A(localStorage.getItem('ls_wdg_key')==='0123456789abcdef','wdg remember: persisted under its own key');
A(localStorage.getItem('ls_wigle_token')===null,'wdg remember: did NOT touch the WiGLE key');
A(/Saved in this browser only/.test(els.wdgStatus.innerHTML),'wdg remember: status shows saved-in-browser');

// ---- empty value never persists even if Remember is ticked ----
els.wdgKey.value='';els.wdgRemember.checked=true;
persistKey('ls_wdg_key','wdgKey','wdgRemember','wdgStatus');
A(localStorage.getItem('ls_wdg_key')===null,'empty key with Remember ticked is not saved');
