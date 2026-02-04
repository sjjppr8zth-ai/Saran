import {qs, qsa, el, uuid, nowISO, formatMoneyIRR, formatDateTime, debounce, toFaNumber} from './lib/util.js';
import * as UI from './lib/ui.js';
import * as DB from './lib/db.js';
import {generateMasterKey, wrapMasterKey, unwrapMasterKey, encryptJSON, decryptJSON, encryptBytes, decryptBytes, b64ToBytes, bytesToB64} from './lib/crypto.js';
import {ROLES, ROLE_LABEL, can, PERMS, isStaff} from './lib/permissions.js';
import {DEAL_CATEGORIES, PROPERTY_TYPES, ORIENTATIONS, SHOP_TYPES, HVAC_TYPES, CUSTOMER_GOALS, CUSTOMER_TYPES, labelOf} from './lib/schema.js';

const main = qs('#main');
const splash = qs('#splash');

const state = {
  user: null,
  masterKey: null,
  idleMs: 3 * 60 * 1000,
  lockOnBackground: true,
  lastActive: Date.now(),
  navStack: [],
};

function parseHash(){
  const h = (location.hash || '#/').replace(/^#/, '');
  const [pathPart, queryPart] = h.split('?');
  const path = pathPart || '/';
  const params = Object.fromEntries(new URLSearchParams(queryPart || '').entries());
  return {path, params};
}

function navTo(hash){
  location.hash = hash;
}

function requireAuth(){
  return !!(state.user && state.masterKey);
}

function lockApp(){
  state.user = null;
  state.masterKey = null;
  UI.setDrawerUser(null);
  UI.showToast('برنامه قفل شد');
  navTo('#/login');
}

function markActive(){
  state.lastActive = Date.now();
}

['click','touchstart','keydown'].forEach(ev=>{
  document.addEventListener(ev, markActive, {passive:true});
});

document.addEventListener('visibilitychange', ()=>{
  if (document.hidden && state.lockOnBackground && state.user){
    lockApp();
  }
});

setInterval(()=>{
  if (!state.user) return;
  if (Date.now() - state.lastActive > state.idleMs){
    lockApp();
  }
}, 10_000);

async function loadSettings(){
  const idleMin = await DB.kvGet('idleMinutes');
  const lockBg = await DB.kvGet('lockOnBackground');
  if (typeof idleMin === 'number' && idleMin >= 1) state.idleMs = idleMin * 60 * 1000;
  if (typeof lockBg === 'boolean') state.lockOnBackground = lockBg;
}

function setPage({title, subtitle='', tab=null, showHeader=true, showBottom=true}){
  UI.setHeader(title, subtitle);
  UI.showHeader(showHeader);
  UI.showBottomBar(showBottom);
  if (tab) UI.setActiveTab(tab);
}

function clearMain(){
  main.innerHTML = '';
  main.scrollTop = 0;
}

function card(title, subtitle, children=[]){
  return el('div', {class:'card'}, [
    title ? el('div', {class:'h1', text:title}) : null,
    subtitle ? el('div', {class:'p', text:subtitle}) : null,
    ...children
  ]);
}

function sectionTitle(text){
  return el('div', {class:'h2', text});
}

function badge(text, kind=''){
  return el('span', {class:'badge '+kind, text});
}

function divider(){
  return el('hr', {class:'sep'});
}

async function logActivity(action, payload={}){
  if (!state.masterKey) return;
  const id = uuid();
  const ts = nowISO();
  const obj = {
    id, ts,
    username: state.user?.username || 'SYSTEM',
    role: state.user?.role || 'SYSTEM',
    action,
    payload
  };
  const enc = await encryptJSON(state.masterKey, obj, 'activity:'+id);
  await DB.put('activity', {id, iv: enc.ivB64, enc: enc.dataB64});
}

/* ---------- Setup / Auth ---------- */

async function hasUsers(){
  const users = await DB.all('users');
  return users.length > 0;
}

async function renderSetup(){
  setPage({title:'راه‌اندازی اولیه', subtitle:'برای اولین بار سیستم را ایجاد کنید', tab:null, showHeader:false, showBottom:false});
  clearMain();

  // Fixed accounts policy (no public signup / no creating arbitrary users)
  const adminUsername = el('input', {class:'input', value:'admin', autocomplete:'username'});
  const adminPass = el('input', {class:'input', type:'password', placeholder:'حداقل ۸ کاراکتر', autocomplete:'new-password'});
  const adminPass2 = el('input', {class:'input', type:'password', placeholder:'تکرار رمز مدیر', autocomplete:'new-password'});

  const accUsername = el('input', {class:'input', value:'accountant', disabled:true});
  const accPass = el('input', {class:'input', type:'password', placeholder:'رمز حسابدار', autocomplete:'new-password'});
  const accPass2 = el('input', {class:'input', type:'password', placeholder:'تکرار رمز حسابدار', autocomplete:'new-password'});

  // Staff passwords are optional; if left empty the account will be created as disabled.
  const staff1Username = el('input', {class:'input', value:'staff1', disabled:true});
  const staff1Pass = el('input', {class:'input', type:'password', placeholder:'رمز کارمند ۱ (اختیاری)', autocomplete:'new-password'});

  const staff2Username = el('input', {class:'input', value:'staff2', disabled:true});
  const staff2Pass = el('input', {class:'input', type:'password', placeholder:'رمز کارمند ۲ (اختیاری)', autocomplete:'new-password'});

  const staff3Username = el('input', {class:'input', value:'staff3', disabled:true});
  const staff3Pass = el('input', {class:'input', type:'password', placeholder:'رمز کارمند ۳ (اختیاری)', autocomplete:'new-password'});

  const staff4Username = el('input', {class:'input', value:'staff4', disabled:true});
  const staff4Pass = el('input', {class:'input', type:'password', placeholder:'رمز کارمند ۴ (اختیاری)', autocomplete:'new-password'});

  const lockBg = el('input', {id:'suLockBg', type:'checkbox', checked:true});
  const lockMins = el('input', {id:'suLockMins', type:'number', min:1, max:120, value:3});

  const btn = el('button', {class:'btn primary', text:'ایجاد سیستم و شروع'});
  btn.onclick = async ()=>{
    try{
      btn.disabled = true;

      const un = (adminUsername.value||'').trim();
      const p1 = adminPass.value || '';
      const p2 = adminPass2.value || '';
      const ap1 = accPass.value || '';
      const ap2 = accPass2.value || '';

      const reserved = new Set(['accountant','staff1','staff2','staff3','staff4']);
      if (!un) throw new Error('نام کاربری مدیر الزامی است.');
      if (reserved.has(un)) throw new Error('نام کاربری مدیر نمی‌تواند یکی از حساب‌های ثابت سیستم باشد.');
      if (p1.length < 8) throw new Error('رمز مدیر باید حداقل ۸ کاراکتر باشد.');
      if (p1 !== p2) throw new Error('تکرار رمز مدیر صحیح نیست.');

      if (ap1.length < 6) throw new Error('رمز حسابدار باید حداقل ۶ کاراکتر باشد.');
      if (ap1 !== ap2) throw new Error('تکرار رمز حسابدار صحیح نیست.');

      // Optional staff passwords (if provided, at least 4 chars)
      const s1 = staff1Pass.value || '';
      const s2 = staff2Pass.value || '';
      const s3 = staff3Pass.value || '';
      const s4 = staff4Pass.value || '';
      for (const [label, val] of [['کارمند ۱', s1], ['کارمند ۲', s2], ['کارمند ۳', s3], ['کارمند ۴', s4]]){
        if (val && val.length < 4) throw new Error(`رمز ${label} باید حداقل ۴ کاراکتر باشد (یا خالی بگذارید تا غیرفعال بماند).`);
      }

      // Create master key (used to encrypt all data)
      const masterKey = await generateMasterKey();
      state.masterKey = masterKey;

      // Save security settings
      await DB.put('settings', {key:'lockOnBackground', value: !!lockBg.checked});
      await DB.put('settings', {key:'autoLockMinutes', value: parseInt(lockMins.value||'3',10)});

      // Create fixed accounts
      const baseUser = {
        disabled: false,
        createdAt: nowISO(),
        failedAttempts: 0,
        lockUntil: null,
        forcePasswordChange: false,
      };

      // Manager (full access)
      const adminWrap = await wrapMasterKey(masterKey, p1);
      await DB.put('users', {
        ...baseUser,
        username: un,
        role: ROLES.ADMIN,
        ...adminWrap,
      });

      // Accountant (edit properties/customers)
      const accWrap = await wrapMasterKey(masterKey, ap1);
      await DB.put('users', {
        ...baseUser,
        username: 'accountant',
        role: ROLES.ACCOUNTANT,
        ...accWrap,
      });

      // Staff accounts (view-only properties). If password is empty, keep account disabled.
      const staffDefs = [
        {username:'staff1', role: ROLES.STAFF3, pass: s1, label:'کارمند ۱'},
        {username:'staff2', role: ROLES.STAFF4, pass: s2, label:'کارمند ۲'},
        {username:'staff3', role: ROLES.STAFF5, pass: s3, label:'کارمند ۳'},
        {username:'staff4', role: ROLES.STAFF6, pass: s4, label:'کارمند ۴'},
      ];

      for (const sd of staffDefs){
        const disabled = !sd.pass;
        const pass = sd.pass || uuid();
        const wrap = await wrapMasterKey(masterKey, pass);
        await DB.put('users', {
          ...baseUser,
          username: sd.username,
          role: sd.role,
          disabled,
          forcePasswordChange: disabled ? true : false,
          ...wrap,
        });
      }

      await DB.put('settings', {key:'setupDone', value: true});
      UI.showToast('راه‌اندازی انجام شد. وارد شوید.');
      navTo('#/login');
      await renderRoute();
    }catch(err){
      UI.showToast(err?.message || 'خطا در راه‌اندازی');
      btn.disabled = false;
    }
  };

  const c = card('راه‌اندازی اولیه', 'این برنامه کاملاً آفلاین است و همه داده‌ها به‌صورت رمزنگاری‌شده روی همین دستگاه ذخیره می‌شوند.', [
    el('div', {class:'form'}, [
      el('div', {class:'muted', text:'این نسخه ثبت‌نام آزاد ندارد و فقط ۶ سطح دسترسی (مدیر/حسابدار/کارمندان ۱ تا ۴) پشتیبانی می‌شود.'}),

      divider(),
      el('h3', {text:'حساب مدیر (دسترسی کامل)'}),
      el('div', {class:'grid2'}, [
        el('label', {}, [el('div', {class:'muted', text:'نام کاربری مدیر'}), adminUsername]),
        el('label', {}, [el('div', {class:'muted', text:'رمز مدیر'}), adminPass]),
        el('label', {}, [el('div', {class:'muted', text:'تکرار رمز مدیر'}), adminPass2]),
        el('div', {})
      ]),

      divider(),
      el('h3', {text:'حسابدار (ویرایش املاک و مشتریان)'}),
      el('div', {class:'grid2'}, [
        el('label', {}, [el('div', {class:'muted', text:'نام کاربری'}), accUsername]),
        el('label', {}, [el('div', {class:'muted', text:'رمز حسابدار'}), accPass]),
        el('label', {}, [el('div', {class:'muted', text:'تکرار رمز حسابدار'}), accPass2]),
        el('div', {})
      ]),

      divider(),
      el('h3', {text:'کارمندان (فقط مشاهده فایل‌های املاک)'}),
      el('div', {class:'grid2'}, [
        el('label', {}, [el('div', {class:'muted', text:'کارمند ۱ — نام کاربری'}), staff1Username]),
        el('label', {}, [el('div', {class:'muted', text:'رمز کارمند ۱'}), staff1Pass]),
        el('label', {}, [el('div', {class:'muted', text:'کارمند ۲ — نام کاربری'}), staff2Username]),
        el('label', {}, [el('div', {class:'muted', text:'رمز کارمند ۲'}), staff2Pass]),
        el('label', {}, [el('div', {class:'muted', text:'کارمند ۳ — نام کاربری'}), staff3Username]),
        el('label', {}, [el('div', {class:'muted', text:'رمز کارمند ۳'}), staff3Pass]),
        el('label', {}, [el('div', {class:'muted', text:'کارمند ۴ — نام کاربری'}), staff4Username]),
        el('label', {}, [el('div', {class:'muted', text:'رمز کارمند ۴'}), staff4Pass]),
      ]),
      el('div', {class:'muted', text:'اگر رمز کارمند را خالی بگذارید، آن حساب غیرفعال ساخته می‌شود و بعداً مدیر می‌تواند رمز را تنظیم کند.'}),

      divider(),
      el('div', {class:'grid2'}, [
        el('label', {class:'check'}, [
          lockBg,
          el('div', {}, [
            el('div', {text:'قفل هنگام خروج از برنامه'}),
            el('div', {class:'muted', text:'وقتی Safari به پس‌زمینه رفت یا صفحه قفل شد.'})
          ]),
        ]),
        el('label', {}, [
          el('div', {class:'muted', text:'قفل خودکار بعد از (دقیقه)'}),
          lockMins
        ]),
      ]),

      divider(),
      el('div', {class:'btnRow'}, [btn]),
      el('div', {class:'muted', html:'<b>نکته:</b> اگر رمز مدیر را فراموش کنید، بدون بکاپ امکان بازیابی داده‌ها وجود ندارد (چون رمزنگاری واقعی است).'})
    ])
  ]);

  main.appendChild(c);
}


async function renderLogin(){
  setPage({title:'ورود', subtitle:'نام کاربری و رمز عبور را وارد کنید', tab:null, showHeader:false, showBottom:false});
  clearMain();

  const username = el('input', {class:'input', placeholder:'نام کاربری'});
  const password = el('input', {class:'input', type:'password', placeholder:'رمز عبور'});

  const btn = el('button', {class:'btn primary', text:'ورود'}, []);
  btn.onclick = async ()=>{
    try{
      btn.disabled = true;
      const u = (username.value||'').trim();
      const p = password.value||'';
      if (!u || !p) throw new Error('نام کاربری و رمز عبور الزامی است.');

      const userRec = await DB.get('users', u);
      if (!userRec) throw new Error('کاربر پیدا نشد.');
      if (userRec.disabled) throw new Error('این کاربر غیرفعال است.');

      // lockout
      const now = Date.now();
      if (userRec.lockUntil && now < userRec.lockUntil){
        const secs = Math.ceil((userRec.lockUntil - now)/1000);
        throw new Error(`به‌دلیل تلاش ناموفق، ورود تا ${secs} ثانیه قفل است.`);
      }

      // unwrap master key (password check)
      let masterKey;
      try{
        masterKey = await unwrapMasterKey(userRec, p);
      }catch(_e){
        const fa = (userRec.failedAttempts||0) + 1;
        let lockUntil = null;
        if (fa >= 5){
          const extra = Math.min(15*60_000, 30_000 * Math.pow(2, fa-5)); // 30s, 60s, 120s, ...
          lockUntil = Date.now() + extra;
        }
        await DB.put('users', {...userRec, failedAttempts: fa, lockUntil});
        throw new Error('رمز عبور اشتباه است.');
      }

      // success
      await DB.put('users', {...userRec, failedAttempts: 0, lockUntil: null, lastLoginAt: nowISO()});

      state.user = {username: userRec.username, role: userRec.role};
      state.masterKey = masterKey;
      UI.setDrawerUser(state.user);
      await loadSettings();

      await logActivity('LOGIN', {});

      // force password change for default accounts
      if (userRec.forcePasswordChange){
        UI.showToast('لطفاً رمز عبور را تغییر دهید');
        await forcePasswordChangeFlow(userRec);
      }

      navTo('#/home');
    }catch(err){
      UI.showToast(err?.message || 'خطا در ورود');
      btn.disabled = false;
    }
  };

  const c = card('ورود به Saran', 'این نسخه کاملاً آفلاین است. رمزنگاری در مرورگر انجام می‌شود و داده‌ها خارج از دستگاه ارسال نمی‌شوند.', [
    el('div', {class:'form'}, [
      el('div', {class:'field'}, [el('div',{class:'label',text:'نام کاربری'}), username]),
      el('div', {class:'field'}, [el('div',{class:'label',text:'رمز عبور'}), password]),
      el('div', {class:'btnRow'}, [btn]),
      el('div', {class:'muted', html:'اگر اولین بار است که برنامه را باز می‌کنید، ابتدا <b>راه‌اندازی اولیه</b> انجام می‌شود.'})
    ])
  ]);

  main.appendChild(c);

  const help = card('راهنمای ورود', '', [
    el('div', {class:'p', html:`
      <div>حساب‌های ثابت سیستم:</div>
      <div class="muted" style="margin-top:6px; line-height:1.9">
        مدیر: <b>(در راه‌اندازی تعیین می‌شود — پیش‌فرض: admin)</b><br/>
        حسابدار: <b>accountant</b><br/>
        کارمندان: <b>staff1</b>, <b>staff2</b>, <b>staff3</b>, <b>staff4</b><br/>
        <span class="muted">رمزها در راه‌اندازی اولیه تعیین می‌شوند و ثبت‌نام آزاد وجود ندارد.</span>
      </div>
    `})
  ]);
  main.appendChild(help);

  username.focus();
}

async function forcePasswordChangeFlow(userRec){
  return new Promise((resolve)=>{
    const new1 = el('input', {class:'input', type:'password', placeholder:'رمز جدید (حداقل ۸ کاراکتر)'});
    const new2 = el('input', {class:'input', type:'password', placeholder:'تکرار رمز جدید'});
    const btn = el('button', {class:'btn primary', text:'ثبت رمز جدید'});
    const cancel = el('button', {class:'btn', text:'بعداً', onclick: ()=>{ UI.closeModal(); resolve(true);} });

    btn.onclick = async ()=>{
      try{
        btn.disabled = true;
        const p1 = new1.value||'';
        const p2 = new2.value||'';
        if (p1.length < 8) throw new Error('رمز جدید باید حداقل ۸ کاراکتر باشد.');
        if (p1 !== p2) throw new Error('تکرار رمز جدید یکسان نیست.');

        // Wrap current masterKey with new password
        const wrap = await wrapMasterKey(state.masterKey, p1);
        await DB.put('users', {...userRec, ...wrap, forcePasswordChange:false});
        await logActivity('PASSWORD_CHANGED', {username: userRec.username});
        UI.closeModal();
        UI.showToast('رمز عبور تغییر کرد');
        resolve(true);
      }catch(err){
        UI.showToast(err?.message || 'خطا');
        btn.disabled = false;
      }
    };

    const box = el('div', {class:'card'}, [
      el('div', {class:'h1', text:'تغییر رمز عبور'}),
      el('div', {class:'p', text:'به‌دلیل امنیت، لطفاً رمز عبور این حساب را تغییر دهید.'}),
      el('div', {class:'form'}, [
        el('div', {class:'field'}, [el('div',{class:'label',text:'رمز جدید'}), new1]),
        el('div', {class:'field'}, [el('div',{class:'label',text:'تکرار رمز جدید'}), new2]),
        el('div', {class:'btnRow'}, [btn, cancel]),
      ])
    ]);
    UI.showModal(box);
    new1.focus();
  });
}

/* ---------- Domain: Properties ---------- */

async function saveProperty(obj){
  const id = obj.id || uuid();
  const updatedAt = nowISO();
  const createdAt = obj.createdAt || updatedAt;

  const full = {
    ...obj,
    id,
    createdAt,
    createdBy: obj.createdBy || state.user.username,
    updatedAt,
    updatedBy: state.user.username,
  };

  const enc = await encryptJSON(state.masterKey, full, 'property:'+id);
  const rec = {
    id,
    iv: enc.ivB64,
    enc: enc.dataB64,
  };
  await DB.put('properties', rec);
  await logActivity(obj.createdAt ? 'PROPERTY_UPDATE' : 'PROPERTY_CREATE', {id, fileCode: full.fileCode});
  return full;
}

async function getAllPropertiesDecrypted(){
  const raws = await DB.all('properties');
  const out = [];
  for (const r of raws){
    try{
      const o = await decryptJSON(state.masterKey, r.iv, r.enc, 'property:'+r.id);
      out.push(o);
    }catch(err){
      // corrupted or wrong key
    }
  }
  out.sort((a,b)=> (b.updatedAt||'').localeCompare(a.updatedAt||''));
  return out;
}

async function getPropertyById(id){
  const r = await DB.get('properties', id);
  if (!r) return null;
  return decryptJSON(state.masterKey, r.iv, r.enc, 'property:'+id);
}

async function deletePropertyById(id){
  const ok = await UI.confirmDialog({
    title:'حذف ملک',
    message:'این فایل و تصاویر مرتبط حذف می‌شود. ادامه می‌دهید؟',
    okText:'حذف', cancelText:'انصراف', danger:true
  });
  if (!ok) return false;

  // delete images
  const imgs = await DB.byIndex('images','propertyId', id);
  for (const im of imgs){
    await DB.del('images', im.id);
  }
  await DB.del('properties', id);
  await logActivity('PROPERTY_DELETE', {id});
  UI.showToast('فایل ملک حذف شد');
  return true;
}

/* ---------- Images ---------- */

async function storeImage({propertyId, file, maxSide=1600, quality=0.84}){
  const id = uuid();
  const createdAt = nowISO();

  const {bytes, mimeType} = await readAndOptimizeImage(file, maxSide, quality);
  const enc = await encryptBytes(state.masterKey, bytes);
  const rec = {
    id,
    propertyId,
    createdAt,
    mimeType,
    size: bytes.byteLength,
    iv: enc.ivB64,
    enc: enc.dataB64,
    name: file.name || ''
  };
  await DB.put('images', rec);
  await logActivity('IMAGE_ADD', {propertyId, imageId:id, size: rec.size});
  return rec;
}

async function readAndOptimizeImage(file, maxSide, quality){
  // Safari/iOS safe: use <img> + canvas
  const buf = await file.arrayBuffer();
  const blob = new Blob([buf], {type: file.type || 'image/jpeg'});
  const url = URL.createObjectURL(blob);

  const img = await new Promise((resolve, reject)=>{
    const i = new Image();
    i.onload = ()=> resolve(i);
    i.onerror = ()=> reject(new Error('خطا در خواندن تصویر'));
    i.src = url;
  });

  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  URL.revokeObjectURL(url);

  // If not an image (or dimensions missing), store raw
  if (!w || !h){
    return {bytes: new Uint8Array(buf), mimeType: file.type || 'application/octet-stream'};
  }

  const scale = Math.min(1, maxSide / Math.max(w,h));
  const nw = Math.max(1, Math.round(w*scale));
  const nh = Math.max(1, Math.round(h*scale));

  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0,0,nw,nh);

  const outBlob = await new Promise((resolve)=> canvas.toBlob(resolve, 'image/jpeg', quality));
  const outBuf = await outBlob.arrayBuffer();
  return {bytes: new Uint8Array(outBuf), mimeType: 'image/jpeg'};
}

async function loadImagesForProperty(propertyId){
  const imgs = await DB.byIndex('images','propertyId', propertyId);
  imgs.sort((a,b)=> (a.createdAt||'').localeCompare(b.createdAt||''));
  return imgs;
}

async function decryptImageToObjectURL(imgRec){
  const bytes = await decryptBytes(state.masterKey, imgRec.iv, imgRec.enc);
  const blob = new Blob([bytes], {type: imgRec.mimeType || 'image/jpeg'});
  const url = URL.createObjectURL(blob);
  return url;
}

/* ---------- Domain: Customers ---------- */

async function saveCustomer(obj){
  const id = obj.id || uuid();
  const updatedAt = nowISO();
  const createdAt = obj.createdAt || updatedAt;

  const full = {
    ...obj,
    id,
    createdAt,
    createdBy: obj.createdBy || state.user.username,
    updatedAt,
    updatedBy: state.user.username,
  };

  const enc = await encryptJSON(state.masterKey, full, 'customer:'+id);
  const rec = {
    id,
    iv: enc.ivB64,
    enc: enc.dataB64,
  };
  await DB.put('customers', rec);
  await logActivity(obj.createdAt ? 'CUSTOMER_UPDATE' : 'CUSTOMER_CREATE', {id, kind: full.kind});
  return full;
}

async function getAllCustomersDecrypted(kind=null){
  const raws = await DB.all('customers');
  const out = [];
  for (const r of raws){
    try{
      const o = await decryptJSON(state.masterKey, r.iv, r.enc, 'customer:'+r.id);
      if (kind && o.kind !== kind) continue;
      out.push(o);
    }catch(err){}
  }
  out.sort((a,b)=> (b.updatedAt||'').localeCompare(a.updatedAt||''));
  return out;
}

async function getCustomerById(id){
  const r = await DB.get('customers', id);
  if (!r) return null;
  return decryptJSON(state.masterKey, r.iv, r.enc, 'customer:'+id);
}

async function deleteCustomerById(id){
  const ok = await UI.confirmDialog({
    title:'حذف مشتری',
    message:'این مشتری و پیگیری‌های مرتبط حذف می‌شود. ادامه می‌دهید؟',
    okText:'حذف', cancelText:'انصراف', danger:true
  });
  if (!ok) return false;

  const fups = await DB.byIndex('followups','customerId', id);
  for (const f of fups) await DB.del('followups', f.id);
  await DB.del('customers', id);
  await logActivity('CUSTOMER_DELETE', {id});
  UI.showToast('مشتری حذف شد');
  return true;
}

async function addFollowup({customerId, note, status='OPEN', nextDate=null}){
  const id = uuid();
  const createdAt = nowISO();
  const full = {id, customerId, note, status, nextDate, createdAt, createdBy: state.user.username};
  const enc = await encryptJSON(state.masterKey, full, 'followup:'+id);
  const rec = {id, customerId, createdAt, iv: enc.ivB64, enc: enc.dataB64};
  await DB.put('followups', rec);
  await logActivity('FOLLOWUP_ADD', {customerId, id});
  return full;
}

async function getFollowups(customerId){
  const raws = await DB.byIndex('followups','customerId', customerId);
  const out = [];
  for (const r of raws){
    try{
      const o = await decryptJSON(state.masterKey, r.iv, r.enc, 'followup:'+r.id);
      out.push(o);
    }catch(err){}
  }
  out.sort((a,b)=> (b.createdAt||'').localeCompare(a.createdAt||''));
  return out;
}

/* ---------- Pages ---------- */

async function renderHome(){
  setPage({title:'داشبورد', subtitle:`خوش آمدید — ${ROLE_LABEL[state.user.role]}`, tab:'home', showHeader:true, showBottom:true});
  clearMain();

  const quick = card('دسترسی سریع', 'انتخاب کنید:', [
    el('div', {class:'grid cols2'}, [
      el('div', {class:'card'}, [
        el('div',{class:'h2',text:'خرید و فروش'}),
        el('div',{class:'p',text:'فایل‌های فروش'},
        ),
        el('div',{class:'btnRow'}, [
          ...PROPERTY_TYPES.map(pt=> el('a', {class:'btn', href:`#/properties?deal=SALE&type=${pt.id}`}, [
            el('span',{text:pt.label})
          ]))
        ])
      ]),
      el('div', {class:'card'}, [
        el('div',{class:'h2',text:'رهن و اجاره'}),
        el('div',{class:'p',text:'فایل‌های اجاره'},
        ),
        el('div',{class:'btnRow'}, [
          ...PROPERTY_TYPES.map(pt=> el('a', {class:'btn', href:`#/properties?deal=RENT&type=${pt.id}`}, [
            el('span',{text:pt.label})
          ]))
        ])
      ]),
    ])
  ]);

  const customers = card('مشتریان', '', [
    el('div', {class:'btnRow'}, [
      el('a', {class:'btn primary', href:'#/customers?kind=BUY'}, ['مشتری خرید']),
      el('a', {class:'btn primary', href:'#/customers?kind=RENT'}, ['مشتری اجاره']),
    ])
  ]);

  const stats = await computeStats();
  const statCard = card('آمار سریع', '', [
    el('div', {class:'grid cols3'}, [
      statBox('تعداد املاک', toFaNumber(stats.properties)),
      statBox('تعداد مشتریان', toFaNumber(stats.customers)),
      statBox('پیگیری‌های امروز', toFaNumber(stats.followupsToday)),
    ]),
    el('div', {class:'muted', text:'(همه اطلاعات روی همین دستگاه ذخیره می‌شود)'}),
  ]);

  main.appendChild(quick);
  main.appendChild(customers);
  main.appendChild(statCard);
}

function statBox(title, value){
  return el('div', {class:'item'}, [
    el('div', {style:'font-size:12px; color: rgba(234,240,255,0.7)', text:title}),
    el('div', {style:'font-size:20px; font-weight:900', text:value}),
  ]);
}

async function computeStats(){
  const [p,c,f] = await Promise.all([DB.all('properties'), DB.all('customers'), DB.all('followups')]);
  const today = new Date();
  const y = today.getFullYear(), m=today.getMonth(), d=today.getDate();
  const from = new Date(y,m,d).toISOString();
  const to = new Date(y,m,d+1).toISOString();
  let fToday = 0;
  for (const r of f){
    if (r.createdAt >= from && r.createdAt < to) fToday++;
  }
  return {properties:p.length, customers:c.length, followupsToday:fToday};
}

async function renderPropertiesList(params){
  setPage({title:'لیست املاک', subtitle:'جستجو و فیلتر پیشرفته', tab:'properties', showHeader:true, showBottom:true});
  clearMain();

  const deal = params.deal || '';
  const type = params.type || '';

  const queryInput = el('input', {class:'input', placeholder:'جستجو (کد فایل، آدرس، منطقه، توضیحات)…'});
  const chipsDeal = chips(DEAL_CATEGORIES, deal, (v)=>{ filters.deal = v; refresh(); });
  const chipsType = chips(PROPERTY_TYPES, type, (v)=>{ filters.type = v; refresh(); });

  const filters = {
    deal: deal,
    type: type,
    minM: '',
    maxM: '',
    minBeds: '',
    minPrice: '',
    maxPrice: '',
    minDeposit: '',
    maxDeposit: '',
    minRent: '',
    maxRent: '',
  };

  const advancedBtn = el('button', {class:'btn', text:'فیلتر پیشرفته'});
  advancedBtn.onclick = ()=> openPropertyFilters(filters).then(changed=>{
    if (changed) refresh();
  });

  const newBtn = can(state.user, PERMS.PROPERTIES_CREATE)
    ? el('a', {class:'btn primary', href:`#/property-new?deal=${filters.deal||'SALE'}&type=${filters.type||'RES_APT'}`}, ['ثبت فایل جدید'])
    : null;

  const top = card(null, null, [
    sectionTitle('فیلتر سریع'),
    el('div', {class:'field'}, [el('div',{class:'label',text:'نوع معامله'}), chipsDeal]),
    el('div', {class:'field'}, [el('div',{class:'label',text:'نوع ملک'}), chipsType]),
    el('div', {class:'field'}, [el('div',{class:'label',text:'جستجو'}), queryInput]),
    el('div', {class:'btnRow'}, [advancedBtn, newBtn].filter(Boolean)),
  ]);

  const listBox = el('div', {class:'list'});

  main.appendChild(top);
  main.appendChild(listBox);

  const refresh = debounce(async ()=>{
    listBox.innerHTML = '';
    const loading = el('div',{class:'muted',text:'در حال بارگذاری…'});
    listBox.appendChild(loading);

    const q = (queryInput.value||'').trim().toLowerCase();
    const allProps = await getAllPropertiesDecrypted();
    const filtered = allProps.filter(p=>{
      if (filters.deal && p.dealCategory !== filters.deal) return false;
      if (filters.type && p.propertyType !== filters.type) return false;

      if (filters.minBeds && Number(p.bedrooms||0) < Number(filters.minBeds)) return false;

      if (filters.minM && Number(p.metrageTotal||0) < Number(filters.minM)) return false;
      if (filters.maxM && Number(p.metrageTotal||0) > Number(filters.maxM)) return false;

      if (p.dealCategory === 'SALE'){
        const price = Number(p.priceSale||0);
        if (filters.minPrice && price < Number(filters.minPrice)) return false;
        if (filters.maxPrice && price > Number(filters.maxPrice)) return false;
      } else if (p.dealCategory === 'RENT'){
        const dep = Number(p.deposit||0);
        const rent = Number(p.rent||0);
        if (filters.minDeposit && dep < Number(filters.minDeposit)) return false;
        if (filters.maxDeposit && dep > Number(filters.maxDeposit)) return false;
        if (filters.minRent && rent < Number(filters.minRent)) return false;
        if (filters.maxRent && rent > Number(filters.maxRent)) return false;
      }

      if (q){
        const hay = `${p.fileCode||''} ${p.address||''} ${p.area||''} ${p.notes||''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    listBox.innerHTML = '';
    if (!filtered.length){
      listBox.appendChild(el('div',{class:'muted',text:'نتیجه‌ای یافت نشد.'}));
      return;
    }
    for (const p of filtered){
      listBox.appendChild(propertyItem(p));
    }
  }, 250);

  queryInput.addEventListener('input', refresh);
  refresh();
}

function propertyItem(p){
  const dealLabel = labelOf(DEAL_CATEGORIES, p.dealCategory, '—');
  const typeLabel = labelOf(PROPERTY_TYPES, p.propertyType, '—');
  const money = p.dealCategory === 'SALE'
    ? `قیمت: ${formatMoneyIRR(p.priceSale)}`
    : `ودیعه: ${formatMoneyIRR(p.deposit)} / اجاره: ${formatMoneyIRR(p.rent)}`;

  const sub = `${dealLabel} • ${typeLabel} • ${p.area||'—'} • متراژ: ${toFaNumber(p.metrageTotal||'—')}`;
  const created = formatDateTime(p.updatedAt);
  return el('a', {class:'item', href:`#/property?id=${encodeURIComponent(p.id)}`}, [
    el('div', {class:'item__top'}, [
      el('div', {class:'item__title', text: p.fileCode ? `کد فایل: ${p.fileCode}` : 'بدون کد'}),
      badge(p.dealCategory==='SALE'?'فروش':'اجاره', p.dealCategory==='SALE'?'ok':'warn')
    ]),
    el('div', {class:'item__sub', text: sub}),
    el('div', {class:'item__meta'}, [
      badge(money),
      badge(`بروزرسانی: ${created}`)
    ])
  ]);
}

function chips(list, initialId, onSelect){
  const wrap = el('div', {class:'chips'});
  let cur = initialId || '';
  const make = (opt)=>{
    const c = el('div', {class:'chip', text: opt.label});
    const setActive = ()=> c.classList.toggle('active', cur === opt.id);
    c.onclick = ()=>{
      cur = (cur === opt.id) ? '' : opt.id;
      qsa('.chip', wrap).forEach(x=>x.classList.remove('active'));
      setActive();
      onSelect(cur);
    };
    setActive();
    return c;
  };
  for (const o of list) wrap.appendChild(make(o));
  return wrap;
}

async function openPropertyFilters(filters){
  return new Promise((resolve)=>{
    const f = {...filters};
    const box = el('div', {class:'card'}, [
      el('div',{class:'h1',text:'فیلتر پیشرفته'}),
      el('div',{class:'p',text:'فیلترها را تنظیم کنید و روی اعمال بزنید.'}),
      el('div',{class:'form'}, [
        el('div',{class:'row2'}, [
          fieldNumber('حداقل متراژ', f.minM, v=>f.minM=v),
          fieldNumber('حداکثر متراژ', f.maxM, v=>f.maxM=v),
        ]),
        el('div',{class:'row2'}, [
          fieldNumber('حداقل خواب', f.minBeds, v=>f.minBeds=v),
          el('div', {class:'field'}, [el('div',{class:'label',text:'—'}), el('div',{class:'muted',text:'(خالی = بدون محدودیت)'})]),
        ]),

        sectionTitle('فروش'),
        el('div',{class:'row2'}, [
          fieldNumber('حداقل قیمت', f.minPrice, v=>f.minPrice=v),
          fieldNumber('حداکثر قیمت', f.maxPrice, v=>f.maxPrice=v),
        ]),

        sectionTitle('اجاره'),
        el('div',{class:'row2'}, [
          fieldNumber('حداقل ودیعه', f.minDeposit, v=>f.minDeposit=v),
          fieldNumber('حداکثر ودیعه', f.maxDeposit, v=>f.maxDeposit=v),
        ]),
        el('div',{class:'row2'}, [
          fieldNumber('حداقل اجاره', f.minRent, v=>f.minRent=v),
          fieldNumber('حداکثر اجاره', f.maxRent, v=>f.maxRent=v),
        ]),
      ]),
      el('div',{class:'btnRow'}, [
        el('button',{class:'btn primary',text:'اعمال', onclick: ()=>{ Object.assign(filters,f); UI.closeModal(); resolve(true);} }),
        el('button',{class:'btn',text:'ریست', onclick: ()=>{ Object.keys(filters).forEach(k=>filters[k]=''); UI.closeModal(); resolve(true);} }),
        el('button',{class:'btn',text:'انصراف', onclick: ()=>{ UI.closeModal(); resolve(false);} }),
      ])
    ]);
    UI.showModal(box);
  });
}

function fieldNumber(label, value, onChange){
  const inp = el('input', {class:'input', type:'number', value: value||'', placeholder:'—'});
  inp.addEventListener('input', ()=> onChange(inp.value));
  return el('div', {class:'field'}, [el('div',{class:'label',text:label}), inp]);
}

async function renderPropertyDetail(params){
  const id = params.id;
  if (!id) return navTo('#/properties');

  const p = await getPropertyById(id);
  if (!p){
    UI.showToast('فایل پیدا نشد');
    return navTo('#/properties');
  }

  setPage({title:`ملک ${p.fileCode ? `(${p.fileCode})` : ''}`, subtitle:labelOf(PROPERTY_TYPES, p.propertyType), tab:'properties', showHeader:true, showBottom:true});
  clearMain();

  const actions = el('div',{class:'btnRow'}, []);
  if (can(state.user, PERMS.PROPERTIES_EDIT)){
    actions.appendChild(el('a', {class:'btn primary', href:`#/property-edit?id=${encodeURIComponent(p.id)}`}, ['ویرایش']));
  }
  if (can(state.user, PERMS.PROPERTIES_DELETE)){
    actions.appendChild(el('button', {class:'btn danger', text:'حذف', onclick: async ()=>{
      const done = await deletePropertyById(p.id);
      if (done) navTo('#/properties');
    }}));
  }

  const info = card('جزئیات ملک', '', [
    el('div', {class:'item__meta'}, [
      badge(labelOf(DEAL_CATEGORIES, p.dealCategory)),
      badge(labelOf(PROPERTY_TYPES, p.propertyType)),
      badge(`بروزرسانی: ${formatDateTime(p.updatedAt)}`),
    ]),
    divider(),
    kv('آدرس', p.address),
    kv('منطقه', p.area),
    kv('متراژ', p.metrageTotal ? `${toFaNumber(p.metrageTotal)} متر` : '—'),
    kv('تعداد خواب', p.bedrooms ?? '—'),
    kv('سال ساخت', p.yearBuilt ?? '—'),
    kv('موقعیت', labelOf(ORIENTATIONS, p.orientation, 'نامشخص')),
    divider(),
    p.dealCategory === 'SALE'
      ? kv('قیمت', formatMoneyIRR(p.priceSale))
      : el('div', {}, [
          kv('ودیعه', formatMoneyIRR(p.deposit)),
          kv('اجاره', formatMoneyIRR(p.rent)),
        ]),
    divider(),
    sectionTitle('امکانات'),
    el('div',{class:'item__meta'}, [
      flagBadge('پارکینگ', p.parkingCount ? `${p.parkingCount}` : (p.parking?'✓':'—')),
      flagBadge('بالکن/تراس', p.balconyCount ? `${p.balconyCount}` : (p.balcony?'✓':'—')),
      flagBadge('آسانسور', p.elevator),
      flagBadge('انباری', p.storage),
      flagBadge('نگهبانی', p.guard),
      flagBadge('تهویه', p.ventilation),
      flagBadge('شومینه', p.fireplace),
      flagBadge('استخر', p.pool),
      flagBadge('جکوزی', p.jacuzzi),
    ]),
    divider(),
    sectionTitle('تأسیسات'),
    el('div',{class:'item__meta'}, [
      flagBadge('آب', p.utilWater),
      flagBadge('برق', p.utilElectric),
      flagBadge('گاز', p.utilGas),
      flagBadge('اینترنت', p.utilInternet),
      badge(`گرمایش/سرمایش: ${labelOf(HVAC_TYPES, p.hvac, '—')}`),
    ]),
    divider(),
    p.propertyType === 'SHOP' ? kv('نوع مغازه', labelOf(SHOP_TYPES, p.shopType, '—')) : null,
    p.notes ? el('div', {}, [sectionTitle('توضیحات'), el('div',{class:'p',text:p.notes})]) : null,
    actions.children.length ? divider() : null,
    actions.children.length ? actions : null,
  ]);

  const galleryBtn = el('button', {class:'btn', text:`گالری تصاویر (${(p.images||[]).length})`, onclick: ()=> openGallery(p.id, p.images||[])});
  const galleryCard = card('تصاویر', 'تصاویر به صورت رمزنگاری‌شده روی دستگاه ذخیره می‌شوند.', [
    el('div', {class:'btnRow'}, [galleryBtn]),
  ]);

  main.appendChild(info);
  main.appendChild(galleryCard);
}

function kv(k, v){
  return el('div', {class:'item', style:'gap:6px'}, [
    el('div', {class:'muted', text:k}),
    el('div', {text: v ?? '—'})
  ]);
}
function flagBadge(label, value){
  if (value === true) return badge(`${label}: ✓`, 'ok');
  if (value === false || value === null || value === undefined) return badge(`${label}: —`);
  // number/string
  return badge(`${label}: ${value}`, 'ok');
}

async function openGallery(propertyId, imageIds){
  const box = el('div', {class:'card'}, [
    el('div', {class:'h1', text:'گالری تصاویر'}),
    el('div', {class:'p', text:'برای حفظ حریم خصوصی، تصاویر هم رمزنگاری شده‌اند.'}),
    el('div', {id:'gal', class:'grid cols2'}),
    el('div', {class:'btnRow'}, [
      el('button', {class:'btn', text:'بستن', onclick: ()=> UI.closeModal()})
    ])
  ]);
  UI.showModal(box);

  const grid = box.querySelector('#gal');
  grid.innerHTML = '';
  const imgs = await loadImagesForProperty(propertyId);
  if (!imgs.length){
    grid.appendChild(el('div',{class:'muted',text:'تصویری ثبت نشده است.'}));
    return;
  }
  for (const imgRec of imgs){
    const wrap = el('div', {class:'item'}, [
      el('div',{class:'muted',text:`حجم: ${toFaNumber(Math.round((imgRec.size||0)/1024))} KB`}),
      el('div',{class:'muted',text:'در حال رمزگشایی…'})
    ]);
    grid.appendChild(wrap);
    try{
      const url = await decryptImageToObjectURL(imgRec);
      const img = el('img', {src:url, style:'width:100%; border-radius:14px; border:1px solid rgba(255,255,255,0.10);'});
      img.onload = ()=> URL.revokeObjectURL(url);
      wrap.innerHTML = '';
      wrap.appendChild(img);
    }catch(err){
      wrap.innerHTML = '';
      wrap.appendChild(el('div',{class:'muted',text:'خطا در نمایش تصویر'}));
    }
  }
}

async function renderPropertyForm(params, mode){
  const isEdit = mode === 'edit';
  const canEdit = can(state.user, isEdit ? PERMS.PROPERTIES_EDIT : PERMS.PROPERTIES_CREATE);
  if (!canEdit){
    UI.showToast('اجازه دسترسی ندارید');
    return navTo('#/properties');
  }

  const id = isEdit ? params.id : uuid();
  let p = null;

  if (isEdit){
    p = await getPropertyById(params.id);
    if (!p){
      UI.showToast('فایل پیدا نشد');
      return navTo('#/properties');
    }
  } else {
    p = {
      id,
      dealCategory: params.deal || 'SALE',
      propertyType: params.type || 'RES_APT',
      fileCode: '',
      address: '',
      area: '',
      metrageTotal: '',
      bedrooms: '',
      yearBuilt: '',
      buildingFloors: '',
      floorNumber: '',
      floorArea: '',
      floorsCount: '',
      parkingCount: '',
      balconyCount: '',
      balconyArea: '',
      elevator: false,
      storage: false,
      guard: false,
      ventilation: false,
      fireplace: false,
      pool: false,
      jacuzzi: false,
      utilWater: true,
      utilElectric: true,
      utilGas: true,
      utilInternet: false,
      hvac: 'OTHER',
      orientation: 'NA',
      shopType: 'RETAIL',
      priceSale: '',
      deposit: '',
      rent: '',
      notes: '',
      images: [],
      customFields: [],
    };
  }

  setPage({title: isEdit ? 'ویرایش ملک' : 'ثبت فایل ملک', subtitle:'فرم کامل ثبت اطلاعات', tab:'properties', showHeader:true, showBottom:true});
  clearMain();

  const form = el('div', {class:'form'});

  // Basic
  form.appendChild(sectionTitle('اطلاعات اصلی'));
  const f_fileCode = input('کد فایل', p.fileCode, 'مثلاً 125A');
  const f_deal = select('نوع معامله', DEAL_CATEGORIES, p.dealCategory);
  const f_type = select('نوع ملک', PROPERTY_TYPES, p.propertyType);
  const f_address = input('آدرس دقیق', p.address, 'خیابان… پلاک…');
  const f_area = input('منطقه / محله', p.area, 'مثلاً سعادت‌آباد');
  form.appendChild(row2([f_fileCode, f_deal]));
  form.appendChild(row2([f_type, f_area]));
  form.appendChild(field1(f_address));

  // Measurements
  form.appendChild(sectionTitle('متراژ و مشخصات'));
  const f_m = number('متراژ کل (متر)', p.metrageTotal);
  const f_beds = number('تعداد خواب', p.bedrooms);
  const f_year = number('سال ساخت', p.yearBuilt);
  const f_orient = select('موقعیت', ORIENTATIONS, p.orientation);
  form.appendChild(row2([f_m, f_beds]));
  form.appendChild(row2([f_year, f_orient]));

  // Building
  form.appendChild(sectionTitle('ساختمان'));
  const f_buildFloors = number('تعداد طبقات ساختمان', p.buildingFloors);
  const f_floorNo = number('طبقه واحد', p.floorNumber);
  const f_floorArea = number('متراژ هر طبقه', p.floorArea);
  const f_floorsCount = number('تعداد طبقات (برای مجموعه)', p.floorsCount);
  form.appendChild(row2([f_buildFloors, f_floorNo]));
  form.appendChild(row2([f_floorArea, f_floorsCount]));

  // Money
  form.appendChild(sectionTitle('قیمت'));
  const f_price = number('قیمت فروش (تومان)', p.priceSale);
  const f_dep = number('ودیعه (تومان)', p.deposit);
  const f_rent = number('اجاره (تومان)', p.rent);
  form.appendChild(row2([f_price, el('div', {class:'field'}, [el('div',{class:'label',text:'راهنما'}), el('div',{class:'muted',text:'برای اجاره، ودیعه و اجاره را پر کنید.'})])] ));
  form.appendChild(row2([f_dep, f_rent]));

  // Amenities
  form.appendChild(sectionTitle('امکانات'));
  const f_parkingCount = number('تعداد پارکینگ', p.parkingCount);
  const f_balconyCount = number('تعداد بالکن/تراس', p.balconyCount);
  const f_balconyArea = number('متراژ بالکن/تراس', p.balconyArea);
  form.appendChild(row2([f_parkingCount, f_balconyCount]));
  form.appendChild(field1(f_balconyArea));

  const c_elevator = toggle('آسانسور', p.elevator);
  const c_storage = toggle('انباری', p.storage);
  const c_guard = toggle('نگهبانی', p.guard);
  const c_vent = toggle('سیستم تهویه', p.ventilation);
  const c_fire = toggle('شومینه', p.fireplace);
  const c_pool = toggle('استخر', p.pool);
  const c_jac = toggle('جکوزی', p.jacuzzi);
  form.appendChild(el('div',{class:'grid cols2'}, [c_elevator, c_storage, c_guard, c_vent, c_fire, c_pool, c_jac]));

  // Utilities
  form.appendChild(sectionTitle('تأسیسات'));
  const c_w = toggle('آب', p.utilWater);
  const c_e = toggle('برق', p.utilElectric);
  const c_g = toggle('گاز', p.utilGas);
  const c_i = toggle('اینترنت', p.utilInternet);
  const f_hvac = select('گرمایش و سرمایش', HVAC_TYPES, p.hvac);
  form.appendChild(el('div',{class:'grid cols2'}, [c_w,c_e,c_g,c_i]));
  form.appendChild(field1(f_hvac));

  // Type specific
  form.appendChild(sectionTitle('جزئیات تکمیلی'));
  const f_shopType = select('نوع مغازه', SHOP_TYPES, p.shopType);
  form.appendChild(field1(f_shopType));

  // Notes
  form.appendChild(sectionTitle('توضیحات'));
  const f_notes = textarea('توضیحات و ویژگی‌های خاص', p.notes);
  form.appendChild(field1(f_notes));

  // Custom fields
  form.appendChild(sectionTitle('فیلدهای سفارشی'));
  const customWrap = el('div', {class:'list'});
  const btnAddCustom = el('button', {class:'btn', text:'افزودن فیلد سفارشی'});
  btnAddCustom.onclick = ()=>{
    p.customFields = p.customFields || [];
    p.customFields.push({key:'', value:''});
    renderCustomFields();
  };
  form.appendChild(el('div',{class:'btnRow'}, [btnAddCustom]));
  form.appendChild(customWrap);

  function renderCustomFields(){
    customWrap.innerHTML = '';
    const arr = p.customFields || [];
    if (!arr.length){
      customWrap.appendChild(el('div',{class:'muted',text:'فیلد سفارشی ندارید.'}));
      return;
    }
    arr.forEach((cf, idx)=>{
      const k = el('input',{class:'input', value: cf.key||'', placeholder:'نام فیلد'});
      const v = el('input',{class:'input', value: cf.value||'', placeholder:'مقدار'});
      k.oninput = ()=> cf.key = k.value;
      v.oninput = ()=> cf.value = v.value;
      const delBtn = el('button',{class:'btn danger', text:'حذف', onclick: ()=>{
        arr.splice(idx,1);
        renderCustomFields();
      }});
      customWrap.appendChild(el('div',{class:'item'}, [
        el('div',{class:'row2'}, [
          el('div',{class:'field'}, [el('div',{class:'label',text:'کلید'}), k]),
          el('div',{class:'field'}, [el('div',{class:'label',text:'مقدار'}), v]),
        ]),
        el('div',{class:'btnRow'}, [delBtn])
      ]));
    });
  }
  renderCustomFields();

  // Images
  form.appendChild(sectionTitle('تصاویر'));
  const imgInfo = el('div',{class:'muted', text:'تصاویر قبل از ذخیره، به صورت امن روی دستگاه رمزنگاری می‌شوند.'});
  const imgList = el('div',{class:'list'});
  const imgInput = el('input',{type:'file', accept:'image/*', multiple:true});
  imgInput.style.display = 'none';
  const btnAddImg = el('button',{class:'btn', text:'افزودن تصاویر'});
  btnAddImg.onclick = ()=> imgInput.click();

  imgInput.onchange = async ()=>{
    const files = Array.from(imgInput.files || []);
    if (!files.length) return;
    try{
      UI.showToast('در حال افزودن تصاویر…');
      for (const f of files){
        const rec = await storeImage({propertyId: p.id, file: f});
        p.images = p.images || [];
        p.images.push(rec.id);
      }
      await refreshImgList();
      UI.showToast('تصاویر اضافه شد');
    }catch(err){
      UI.showToast(err?.message || 'خطا در افزودن تصویر');
    }
    imgInput.value = '';
  };

  async function refreshImgList(){
    imgList.innerHTML = '';
    const imgs = await loadImagesForProperty(p.id);
    if (!imgs.length){
      imgList.appendChild(el('div',{class:'muted',text:'تصویری ثبت نشده است.'}));
      return;
    }
    for (const im of imgs){
      const row = el('div',{class:'item'}, [
        el('div',{class:'item__top'}, [
          el('div',{class:'item__title',text: im.name ? im.name : `تصویر ${im.id.slice(0,6)}`}),
          badge(`${toFaNumber(Math.round((im.size||0)/1024))} KB`)
        ]),
        el('div',{class:'btnRow'}, [
          el('button',{class:'btn danger', text:'حذف تصویر', onclick: async ()=>{
            const ok = await UI.confirmDialog({title:'حذف تصویر', message:'حذف شود؟', okText:'حذف', cancelText:'انصراف', danger:true});
            if (!ok) return;
            await DB.del('images', im.id);
            p.images = (p.images||[]).filter(x=>x!==im.id);
            await logActivity('IMAGE_DELETE', {propertyId:p.id, imageId:im.id});
            await refreshImgList();
          }})
        ])
      ]);
      imgList.appendChild(row);
    }
  }
  await refreshImgList();

  form.appendChild(imgInfo);
  form.appendChild(el('div',{class:'btnRow'}, [btnAddImg]));
  form.appendChild(imgInput);
  form.appendChild(imgList);

  // Action buttons
  const btnSave = el('button',{class:'btn primary', text:'ذخیره'});
  const btnCancel = el('a',{class:'btn', href: isEdit ? `#/property?id=${encodeURIComponent(p.id)}` : '#/properties'}, ['انصراف']);

  btnSave.onclick = async ()=>{
    try{
      btnSave.disabled = true;

      // read from fields
      p.fileCode = f_fileCode.value.trim();
      p.dealCategory = f_deal.value;
      p.propertyType = f_type.value;
      p.address = f_address.value.trim();
      p.area = f_area.value.trim();
      p.metrageTotal = f_m.value;
      p.bedrooms = f_beds.value;
      p.yearBuilt = f_year.value;
      p.orientation = f_orient.value;

      p.buildingFloors = f_buildFloors.value;
      p.floorNumber = f_floorNo.value;
      p.floorArea = f_floorArea.value;
      p.floorsCount = f_floorsCount.value;

      p.priceSale = f_price.value;
      p.deposit = f_dep.value;
      p.rent = f_rent.value;

      p.parkingCount = f_parkingCount.value;
      p.balconyCount = f_balconyCount.value;
      p.balconyArea = f_balconyArea.value;

      p.elevator = c_elevator._val();
      p.storage = c_storage._val();
      p.guard = c_guard._val();
      p.ventilation = c_vent._val();
      p.fireplace = c_fire._val();
      p.pool = c_pool._val();
      p.jacuzzi = c_jac._val();

      p.utilWater = c_w._val();
      p.utilElectric = c_e._val();
      p.utilGas = c_g._val();
      p.utilInternet = c_i._val();
      p.hvac = f_hvac.value;

      p.shopType = f_shopType.value;
      p.notes = f_notes.value;

      if (!p.fileCode) throw new Error('کد فایل الزامی است.');

      // Save
      await saveProperty(p);
      UI.showToast('ذخیره شد');
      navTo(`#/property?id=${encodeURIComponent(p.id)}`);
    }catch(err){
      UI.showToast(err?.message || 'خطا در ذخیره');
      btnSave.disabled = false;
    }
  };

  const shell = card(null, null, [
    el('div',{class:'btnRow'}, [btnSave, btnCancel]),
    divider(),
    form
  ]);
  main.appendChild(shell);
}

function input(label, value, placeholder=''){
  const inp = el('input', {class:'input', value: value ?? '', placeholder});
  inp.value = value ?? '';
  return Object.assign(inp, { _label: label });
}
function number(label, value){
  const inp = el('input', {class:'input', type:'number', value: value ?? '', placeholder:'—'});
  inp.value = value ?? '';
  return Object.assign(inp, { _label: label });
}
function textarea(label, value){
  const inp = el('textarea', {class:'textarea', placeholder:'…'});
  inp.value = value ?? '';
  return Object.assign(inp, { _label: label });
}
function select(label, options, value){
  const s = el('select', {class:'select'}, options.map(o=> el('option',{value:o.id, text:o.label})));
  s.value = value ?? options[0]?.id ?? '';
  return Object.assign(s, { _label: label });
}
function row2(children){
  const w = el('div', {class:'row2'});
  children.forEach(ch=>{
    if (!ch) return;
    const lbl = ch._label || '';
    const field = el('div',{class:'field'}, [
      el('div',{class:'label',text: lbl || ' '}),
      ch
    ]);
    w.appendChild(field);
  });
  return w;
}
function field1(ctrl){
  return el('div',{class:'field'}, [
    el('div',{class:'label',text: ctrl._label || ' '}),
    ctrl
  ]);
}
function toggle(label, initial=false){
  const inp = el('input',{type:'checkbox'});
  inp.checked = !!initial;
  const row = el('label', {class:'item', style:'flex-direction:row; align-items:center; justify-content:space-between; gap:12px; cursor:pointer;'}, [
    el('div',{text:label}),
    inp
  ]);
  row._val = ()=> inp.checked;
  return row;
}

/* ---------- Customers Pages ---------- */

async function renderCustomers(params){
  setPage({title:'مشتریان', subtitle:'خرید و اجاره', tab:'customers', showHeader:true, showBottom:true});
  clearMain();

  const kind = (params.kind || 'BUY').toUpperCase();
  const chipsKind = chips([{id:'BUY', label:'مشتری خرید'},{id:'RENT',label:'مشتری اجاره'}], kind, (v)=>{
    navTo(`#/customers?kind=${v||'BUY'}`);
  });

  const queryInput = el('input', {class:'input', placeholder:'جستجو (نام، تلفن، توضیحات)…'});
  const newBtn = can(state.user, PERMS.CUSTOMERS_CREATE)
    ? el('a', {class:'btn primary', href:`#/customer-new?kind=${kind}`}, ['ثبت مشتری جدید'])
    : null;

  const listBox = el('div', {class:'list'});

  main.appendChild(card(null,null,[
    sectionTitle('انتخاب نوع مشتری'),
    chipsKind,
    el('div',{class:'field'}, [el('div',{class:'label',text:'جستجو'}), queryInput]),
    el('div',{class:'btnRow'}, [newBtn].filter(Boolean)),
  ]));
  main.appendChild(listBox);

  const refresh = debounce(async ()=>{
    listBox.innerHTML = '';
    listBox.appendChild(el('div',{class:'muted',text:'در حال بارگذاری…'}));

    const q = (queryInput.value||'').trim().toLowerCase();
    const allCust = await getAllCustomersDecrypted(kind);
    const filtered = allCust.filter(c=>{
      if (q){
        const hay = `${c.name||''} ${c.phone||''} ${c.notes||''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    listBox.innerHTML = '';
    if (!filtered.length){
      listBox.appendChild(el('div',{class:'muted',text:'نتیجه‌ای یافت نشد.'}));
      return;
    }
    for (const c of filtered){
      listBox.appendChild(customerItem(c));
    }
  }, 250);

  queryInput.addEventListener('input', refresh);
  refresh();
}

function customerItem(c){
  const money = c.kind === 'BUY'
    ? `بودجه: ${formatMoneyIRR(c.budget)}`
    : `ودیعه: ${formatMoneyIRR(c.budgetDeposit)} / اجاره: ${formatMoneyIRR(c.budgetRent)}`;

  return el('a', {class:'item', href:`#/customer?id=${encodeURIComponent(c.id)}`}, [
    el('div', {class:'item__top'}, [
      el('div', {class:'item__title', text: c.name || 'بدون نام'}),
      badge(c.kind==='BUY'?'خرید':'اجاره', c.kind==='BUY'?'ok':'warn')
    ]),
    el('div', {class:'item__sub', text: `${c.phone||'—'} • ${money}`}),
    el('div', {class:'item__meta'}, [
      badge(`بروزرسانی: ${formatDateTime(c.updatedAt)}`)
    ])
  ]);
}

async function renderCustomerDetail(params){
  const id = params.id;
  if (!id) return navTo('#/customers');
  const c = await getCustomerById(id);
  if (!c){
    UI.showToast('مشتری پیدا نشد');
    return navTo('#/customers');
  }

  setPage({title:'پرونده مشتری', subtitle: c.kind==='BUY'?'خرید':'اجاره', tab:'customers', showHeader:true, showBottom:true});
  clearMain();

  const actions = el('div',{class:'btnRow'});
  if (can(state.user, PERMS.CUSTOMERS_EDIT)){
    actions.appendChild(el('a',{class:'btn primary', href:`#/customer-edit?id=${encodeURIComponent(c.id)}`}, ['ویرایش']));
  }
  if (can(state.user, PERMS.CUSTOMERS_EDIT)){
    actions.appendChild(el('button',{class:'btn danger', text:'حذف', onclick: async ()=>{
      const done = await deleteCustomerById(c.id);
      if (done) navTo(`#/customers?kind=${c.kind}`);
    }}));
  }

  const info = card('مشخصات', '', [
    kv('نام', c.name),
    kv('تلفن', c.phone),
    kv('تاریخ', c.date || '—'),
    divider(),
    c.kind === 'BUY'
      ? el('div', {}, [
          kv('بودجه', formatMoneyIRR(c.budget)),
          kv('شرایط خرید', c.purchaseConditions || '—'),
        ])
      : el('div', {}, [
          kv('حداکثر ودیعه', formatMoneyIRR(c.budgetDeposit)),
          kv('حداکثر اجاره', formatMoneyIRR(c.budgetRent)),
          kv('تعداد نفرات', c.peopleCount || '—'),
          kv('متعلقات', c.attachments || '—'),
        ]),
    divider(),
    kv('هدف مشتری', labelOf(CUSTOMER_GOALS, c.goal, '—')),
    kv('نوع مشتری', labelOf(CUSTOMER_TYPES, c.customerType, '—')),
    divider(),
    c.notes ? el('div', {}, [sectionTitle('یادداشت‌ها'), el('div',{class:'p',text:c.notes})]) : null,
    actions.children.length ? divider() : null,
    actions.children.length ? actions : null,
  ]);

  const followCard = card('پیگیری‌ها', 'کارمندان می‌توانند پیگیری اضافه کنند.', [
    el('div',{class:'btnRow'}, [
      can(state.user, PERMS.FOLLOWUPS_CREATE)
        ? el('button',{class:'btn primary', text:'افزودن پیگیری', onclick: ()=> openAddFollowup(c.id)})
        : null,
    ].filter(Boolean)),
    el('div',{id:'fups', class:'list'}),
  ]);

  main.appendChild(info);
  main.appendChild(followCard);

  await refreshFollowups(c.id);
}

async function openAddFollowup(customerId){
  const note = el('textarea',{class:'textarea', placeholder:'متن پیگیری…'});
  const status = el('select',{class:'select'}, [
    el('option',{value:'OPEN', text:'باز'}),
    el('option',{value:'DONE', text:'انجام شد'}),
    el('option',{value:'WAITING', text:'در انتظار'}),
  ]);
  const nextDate = el('input',{class:'input', type:'date'});

  const btn = el('button',{class:'btn primary', text:'ثبت پیگیری'});
  btn.onclick = async ()=>{
    try{
      btn.disabled = true;
      const n = note.value.trim();
      if (!n) throw new Error('متن پیگیری خالی است.');
      await addFollowup({customerId, note:n, status: status.value, nextDate: nextDate.value || null});
      UI.closeModal();
      UI.showToast('پیگیری ثبت شد');
      await refreshFollowups(customerId);
    }catch(err){
      UI.showToast(err?.message || 'خطا');
      btn.disabled = false;
    }
  };

  const box = el('div',{class:'card'}, [
    el('div',{class:'h1', text:'افزودن پیگیری'}),
    el('div',{class:'form'}, [
      el('div',{class:'field'}, [el('div',{class:'label',text:'متن'}), note]),
      el('div',{class:'row2'}, [
        el('div',{class:'field'}, [el('div',{class:'label',text:'وضعیت'}), status]),
        el('div',{class:'field'}, [el('div',{class:'label',text:'تاریخ اقدام بعدی'}), nextDate]),
      ]),
      el('div',{class:'btnRow'}, [
        btn,
        el('button',{class:'btn', text:'انصراف', onclick: ()=> UI.closeModal()}),
      ])
    ])
  ]);
  UI.showModal(box);
  note.focus();
}

async function refreshFollowups(customerId){
  const box = qs('#fups');
  if (!box) return;
  box.innerHTML = '';
  const fups = await getFollowups(customerId);
  if (!fups.length){
    box.appendChild(el('div',{class:'muted',text:'پیگیری ثبت نشده است.'}));
    return;
  }
  for (const f of fups){
    box.appendChild(el('div',{class:'item'}, [
      el('div',{class:'item__top'}, [
        el('div',{class:'item__title', text: f.status==='DONE'?'✅ انجام شد': (f.status==='WAITING'?'⏳ در انتظار':'🟦 باز')}),
        el('div',{class:'muted', text: formatDateTime(f.createdAt)}),
      ]),
      el('div',{class:'p', text: f.note}),
      f.nextDate ? el('div',{class:'muted', text:`اقدام بعدی: ${f.nextDate}`}) : null,
      el('div',{class:'muted', text:`ثبت توسط: ${f.createdBy}`}),
    ].filter(Boolean)));
  }
}

async function renderCustomerForm(params, mode){
  const isEdit = mode === 'edit';
  const canEdit = can(state.user, isEdit ? PERMS.CUSTOMERS_EDIT : PERMS.CUSTOMERS_CREATE);
  if (!canEdit){
    UI.showToast('اجازه دسترسی ندارید');
    return navTo('#/customers');
  }

  let c = null;
  if (isEdit){
    c = await getCustomerById(params.id);
    if (!c){
      UI.showToast('مشتری پیدا نشد');
      return navTo('#/customers');
    }
  } else {
    const kind = (params.kind || 'BUY').toUpperCase();
    c = {
      id: uuid(),
      kind,
      name:'',
      phone:'',
      date: '',
      goal:'CONSUMER',
      customerType:'UNKNOWN',
      budget:'',
      purchaseConditions:'',
      budgetDeposit:'',
      budgetRent:'',
      peopleCount:'',
      attachments:'',
      notes:'',
      requestedBedrooms:'',
      requestedMetrage:'',
      requestedAreas:'',
      requestedType:'',
    };
  }

  setPage({title: isEdit ? 'ویرایش مشتری' : 'ثبت مشتری', subtitle: c.kind==='BUY'?'مشتری خرید':'مشتری اجاره', tab:'customers', showHeader:true, showBottom:true});
  clearMain();

  const form = el('div',{class:'form'});

  form.appendChild(sectionTitle('مشخصات'));
  const f_name = input('نام', c.name, 'نام و نام خانوادگی');
  const f_phone = input('تلفن', c.phone, '09…');
  const f_date = el('input',{class:'input', type:'date', value: c.date||''}); f_date._label='تاریخ';
  const f_goal = select('هدف مشتری', CUSTOMER_GOALS, c.goal);
  const f_ct = select('نوع مشتری', CUSTOMER_TYPES, c.customerType);
  form.appendChild(row2([f_name, f_phone]));
  form.appendChild(row2([f_date, f_goal]));
  form.appendChild(f_ctWrap(f_ct));

  if (c.kind === 'BUY'){
    form.appendChild(sectionTitle('اطلاعات خرید'));
    const f_budget = number('بودجه (تومان)', c.budget);
    const f_cond = textarea('شرایط خرید', c.purchaseConditions);
    form.appendChild(f_budgetWrap(f_budget));
    form.appendChild(f_condWrap(f_cond));

    form.appendChild(sectionTitle('اولویت‌های ملک درخواستی'));
    const f_reqType = input('نوع ملک مدنظر', c.requestedType, 'مثلاً آپارتمان مسکونی');
    const f_reqAreas = input('مناطق مدنظر', c.requestedAreas, 'مثلاً نیاوران، زعفرانیه…');
    const f_reqBeds = number('حداقل خواب', c.requestedBedrooms);
    const f_reqM = input('بازه متراژ', c.requestedMetrage, 'مثلاً 90 تا 120');
    form.appendChild(row2([f_reqType, f_reqBeds]));
    form.appendChild(row2([f_reqAreas, f_reqM]));

    // store refs
    c._refs = {f_reqType, f_reqAreas, f_reqBeds, f_reqM};
    c._refs2 = {f_budget, f_cond};
  } else {
    form.appendChild(sectionTitle('اطلاعات اجاره'));
    const f_dep = number('حداکثر ودیعه (تومان)', c.budgetDeposit);
    const f_rent = number('حداکثر اجاره (تومان)', c.budgetRent);
    const f_people = number('تعداد نفرات', c.peopleCount);
    const f_att = input('متعلقات / شرایط', c.attachments, 'پارکینگ، آسانسور…');
    form.appendChild(row2([f_dep, f_rent]));
    form.appendChild(row2([f_people, f_att]));

    form.appendChild(sectionTitle('ملک درخواستی'));
    const f_reqType = input('نوع ملک مدنظر', c.requestedType, 'مثلاً آپارتمان');
    const f_reqAreas = input('مناطق مدنظر', c.requestedAreas, '…');
    const f_reqBeds = number('حداقل خواب', c.requestedBedrooms);
    const f_reqM = input('بازه متراژ', c.requestedMetrage, '…');
    form.appendChild(row2([f_reqType, f_reqBeds]));
    form.appendChild(row2([f_reqAreas, f_reqM]));

    c._refs = {f_reqType, f_reqAreas, f_reqBeds, f_reqM};
    c._refs2 = {f_dep, f_rent, f_people, f_att};
  }

  form.appendChild(sectionTitle('یادداشت'));
  const f_notes = textarea('یادداشت‌ها', c.notes);
  form.appendChild(f_notesWrap(f_notes));

  const btnSave = el('button',{class:'btn primary', text:'ذخیره'});
  const btnCancel = el('a',{class:'btn', href: isEdit ? `#/customer?id=${encodeURIComponent(c.id)}` : `#/customers?kind=${c.kind}`}, ['انصراف']);

  btnSave.onclick = async ()=>{
    try{
      btnSave.disabled = true;
      c.name = f_name.value.trim();
      c.phone = f_phone.value.trim();
      c.date = f_date.value || '';
      c.goal = f_goal.value;
      c.customerType = f_ct.value;
      c.notes = f_notes.value;

      if (!c.name) throw new Error('نام مشتری الزامی است.');
      if (!c.phone) throw new Error('تلفن الزامی است.');

      if (c.kind === 'BUY'){
        c.budget = c._refs2.f_budget.value;
        c.purchaseConditions = c._refs2.f_cond.value;
      } else {
        c.budgetDeposit = c._refs2.f_dep.value;
        c.budgetRent = c._refs2.f_rent.value;
        c.peopleCount = c._refs2.f_people.value;
        c.attachments = c._refs2.f_att.value;
      }
      c.requestedType = c._refs.f_reqType.value;
      c.requestedAreas = c._refs.f_reqAreas.value;
      c.requestedBedrooms = c._refs.f_reqBeds.value;
      c.requestedMetrage = c._refs.f_reqM.value;

      await saveCustomer(c);
      UI.showToast('ذخیره شد');
      navTo(`#/customer?id=${encodeURIComponent(c.id)}`);
    }catch(err){
      UI.showToast(err?.message || 'خطا');
      btnSave.disabled = false;
    }
  };

  main.appendChild(card(null,null,[
    el('div',{class:'btnRow'}, [btnSave, btnCancel]),
    divider(),
    form
  ]));
}

function f_ctWrap(sel){
  return el('div',{class:'field'}, [el('div',{class:'label',text: sel._label}), sel]);
}
function f_budgetWrap(inp){
  return el('div',{class:'field'}, [el('div',{class:'label',text: inp._label}), inp]);
}
function f_condWrap(inp){
  return el('div',{class:'field'}, [el('div',{class:'label',text: inp._label}), inp]);
}
function f_notesWrap(inp){
  return el('div',{class:'field'}, [el('div',{class:'label',text: inp._label}), inp]);
}

/* ---------- More / Settings / Backup / Admin ---------- */

async function renderMore(){
  setPage({title:'بیشتر', subtitle:'تنظیمات و ابزارها', tab:'more', showHeader:true, showBottom:true});
  clearMain();

  const list = el('div',{class:'list'});
  list.appendChild(el('a',{class:'item', href:'#/backup'}, [
    el('div',{class:'item__top'}, [el('div',{class:'item__title',text:'پشتیبان‌گیری'}), badge('مهم', 'warn')]),
    el('div',{class:'item__sub',text:'خروجی گرفتن از دیتابیس رمزنگاری‌شده و بازیابی'}),
  ]));
  list.appendChild(el('a',{class:'item', href:'#/settings'}, [
    el('div',{class:'item__top'}, [el('div',{class:'item__title',text:'تنظیمات'}), badge('امنیت')]),
    el('div',{class:'item__sub',text:'قفل خودکار، پاک‌سازی، …'}),
  ]));

  if (state.user.role === ROLES.ADMIN){
    list.appendChild(el('a',{class:'item', href:'#/users'}, [
      el('div',{class:'item__top'}, [el('div',{class:'item__title',text:'مدیریت کاربران'}), badge('Admin','ok')]),
      el('div',{class:'item__sub',text:'ساخت/غیرفعال/تغییر رمز کاربران'}),
    ]));
    list.appendChild(el('a',{class:'item', href:'#/activity'}, [
      el('div',{class:'item__top'}, [el('div',{class:'item__title',text:'گزارش فعالیت'}), badge('Audit','ok')]),
      el('div',{class:'item__sub',text:'ورودها، تغییرات، حذف‌ها و…'}),
    ]));
  }

  main.appendChild(card('ابزارها', 'برای استفاده حرفه‌ای از برنامه', [list]));
}

async function renderSettings(){
  setPage({title:'تنظیمات', subtitle:'امنیت و نگهداری', tab:'more', showHeader:true, showBottom:true});
  clearMain();

  const idleMin = await DB.kvGet('idleMinutes') ?? 3;
  const lockBg = await DB.kvGet('lockOnBackground');
  const idle = el('input',{class:'input', type:'number', min:'1', max:'60', step:'1', value: String(idleMin)});
  const lock = el('input',{type:'checkbox'});
  lock.checked = (typeof lockBg === 'boolean') ? lockBg : true;

  const btnSave = el('button',{class:'btn primary', text:'ذخیره تنظیمات'});
  btnSave.onclick = async ()=>{
    await DB.kvSet('idleMinutes', Math.max(1, Math.min(60, Number(idle.value||3))));
    await DB.kvSet('lockOnBackground', !!lock.checked);
    await loadSettings();
    await logActivity('SETTINGS_UPDATE', {idleMinutes: Number(idle.value||3), lockOnBackground: !!lock.checked});
    UI.showToast('ذخیره شد');
  };

  const changePwd = el('button',{class:'btn', text:'تغییر رمز عبور من'});
  changePwd.onclick = async ()=>{
    const userRec = await DB.get('users', state.user.username);
    if (!userRec) return;
    await forcePasswordChangeFlow(userRec);
  };

  const danger = el('button',{class:'btn danger', text:'پاک کردن کامل همه داده‌ها'});
  danger.onclick = async ()=>{
    const ok = await UI.confirmDialog({
      title:'پاک‌سازی کامل',
      message:'تمام داده‌های برنامه (املاک/مشتریان/تصاویر/کاربران) حذف می‌شود. این کار قابل برگشت نیست. ادامه؟',
      okText:'بله، پاک کن',
      cancelText:'انصراف',
      danger:true
    });
    if (!ok) return;
    await DB.resetAll();
    UI.showToast('همه داده‌ها پاک شد');
    navTo('#/setup');
  };

  const c = card('تنظیمات امنیتی', '', [
    el('div',{class:'form'}, [
      el('div',{class:'row2'}, [
        el('div',{class:'field'}, [el('div',{class:'label',text:'قفل خودکار بعد از (دقیقه)'}), idle]),
        el('div',{class:'item', style:'flex-direction:row; align-items:center; justify-content:space-between; gap:12px;'}, [
          el('div',{}, [
            el('div',{style:'font-weight:800', text:'قفل هنگام خروج از برنامه'}),
            el('div',{class:'muted',text:'پیشنهاد می‌شود روشن باشد.'})
          ]),
          lock
        ])
      ]),
      el('div',{class:'btnRow'}, [btnSave, changePwd]),
      divider(),
      state.user.role === ROLES.ADMIN ? danger : el('div',{class:'muted',text:'پاک‌سازی کامل فقط برای مدیر فعال است.'}),
    ])
  ]);

  main.appendChild(c);
}

async function renderBackup(){
  setPage({title:'پشتیبان‌گیری', subtitle:'خروجی و بازیابی امن', tab:'more', showHeader:true, showBottom:true});
  clearMain();

  const canExport = can(state.user, PERMS.BACKUP_EXPORT);
  const canImport = can(state.user, PERMS.BACKUP_IMPORT);

  const exportBtn = el('button',{class:'btn primary', text:'گرفتن فایل بکاپ'});
  if (!canExport) exportBtn.disabled = true;
  exportBtn.onclick = async ()=>{
    if (!canExport) { UI.showToast('اجازه خروجی بکاپ ندارید'); return; }
    try{
      exportBtn.disabled = true;
      const dump = await dumpAllStores();
      const blob = new Blob([JSON.stringify(dump)], {type:'application/json'});
      const url = URL.createObjectURL(blob);
      const a = el('a',{href:url, download:`saran-backup-${Date.now()}.json`});
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(()=> URL.revokeObjectURL(url), 3000);
      await logActivity('BACKUP_EXPORT', {bytes: blob.size});
      UI.showToast('بکاپ آماده شد');
    }catch(err){
      UI.showToast(err?.message || 'خطا در بکاپ');
    }finally{
      exportBtn.disabled = false;
    }
  };

  const importInput = el('input',{type:'file', accept:'application/json'});
  const importBtn = el('button',{class:'btn', text:'بازیابی از فایل بکاپ'});
  if (!canImport) importBtn.disabled = true;
  importBtn.onclick = ()=>{
    if (!canImport) { UI.showToast('اجازه بازیابی بکاپ ندارید'); return; }
    importInput.click();
  };

  importInput.onchange = async ()=>{
    if (!canImport) return;
    const file = importInput.files?.[0];
    if (!file) return;
    try{
      const text = await file.text();
      const data = JSON.parse(text);
      const ok = await UI.confirmDialog({
        title:'بازیابی بکاپ',
        message:'این کار داده‌های فعلی را پاک می‌کند و بکاپ را جایگزین می‌کند. ادامه؟',
        okText:'بازیابی',
        cancelText:'انصراف',
        danger:true
      });
      if (!ok) return;
      await restoreAllStores(data);
      UI.showToast('بکاپ بازیابی شد');
      // after restore, force login again
      lockApp();
    }catch(err){
      UI.showToast('فایل بکاپ معتبر نیست');
    }finally{
      importInput.value = '';
    }
  };

  main.appendChild(card('پشتیبان‌گیری آفلاین', 'بکاپ شامل همه داده‌های رمزنگاری‌شده (املاک/مشتریان/تصاویر/کاربران) است.', [
    el('div',{class:'btnRow'}, [exportBtn, importBtn, importInput]),
    el('div',{class:'muted', text:'برای امنیت، بکاپ را در جای امن نگهداری کنید.'})
  ]));
}

async function dumpAllStores(){
  const [users, kv, properties, customers, followups, activity, images] = await Promise.all([
    DB.all('users'),
    DB.all('kv'),
    DB.all('properties'),
    DB.all('customers'),
    DB.all('followups'),
    DB.all('activity'),
    DB.all('images'),
  ]);
  return {
    meta: {app:'SaranPWA', version:1, exportedAt: nowISO()},
    users, kv, properties, customers, followups, activity, images
  };
}

async function restoreAllStores(dump){
  // basic validation
  if (!dump || !dump.meta || !Array.isArray(dump.users)) throw new Error('Invalid dump');
  await DB.resetAll();
  await DB.openDB();
  // restore
  const puts = [];
  for (const u of dump.users) puts.push(DB.put('users', u));
  for (const k of (dump.kv||[])) puts.push(DB.put('kv', k));
  for (const x of (dump.properties||[])) puts.push(DB.put('properties', x));
  for (const x of (dump.customers||[])) puts.push(DB.put('customers', x));
  for (const x of (dump.followups||[])) puts.push(DB.put('followups', x));
  for (const x of (dump.activity||[])) puts.push(DB.put('activity', x));
  for (const x of (dump.images||[])) puts.push(DB.put('images', x));
  await Promise.all(puts);
}

/* ----- Admin pages ----- */

async function renderUsers(){
  if (state.user.role !== ROLES.ADMIN){
    UI.showToast('فقط مدیر');
    return navTo('#/home');
  }
  setPage({title:'مدیریت کاربران', subtitle:'ایجاد، تغییر رمز، غیرفعال‌سازی', tab:'more', showHeader:true, showBottom:true});
  clearMain();

  const list = el('div',{class:'list'});
  const users = await DB.all('users');
  users.sort((a,b)=> (a.username||'').localeCompare(b.username||''));

  main.appendChild(card(null,null,[
    el('div',{class:'muted', text:'این نسخه امکان افزودن کاربر جدید ندارد. فقط می‌توانید رمز را بازنشانی یا حساب را فعال/غیرفعال کنید.'})
  ]));
  main.appendChild(list);

  for (const u of users){
    const role = ROLE_LABEL[u.role] || u.role;
    const row = el('div',{class:'item'}, [
      el('div',{class:'item__top'}, [
        el('div',{class:'item__title', text: u.username}),
        badge(role, u.role===ROLES.ADMIN?'ok':'')
      ]),
      el('div',{class:'item__sub', text: u.disabled ? 'وضعیت: غیرفعال' : 'وضعیت: فعال'}),
      el('div',{class:'btnRow'}, [
        el('button',{class:'btn', text:'ریست رمز', onclick: ()=> openResetPassword(u.username)}),
        el('button',{class:'btn '+(u.disabled?'primary':'danger'), text: u.disabled?'فعال‌سازی':'غیرفعال‌سازی', onclick: async ()=>{
          const ok = await UI.confirmDialog({title:'تغییر وضعیت', message:`کاربر ${u.username} ${u.disabled?'فعال':'غیرفعال'} شود؟`, okText:'تأیید', cancelText:'انصراف', danger: !u.disabled});
          if (!ok) return;
          await DB.put('users', {...u, disabled: !u.disabled});
          await logActivity('USER_TOGGLE', {username:u.username, disabled: !u.disabled});
          navTo('#/users');
        }})
      ])
    ]);
    list.appendChild(row);
  }
}

async function openAddUser(){
  UI.showToast('در نسخه Saran امکان افزودن کاربر جدید وجود ندارد.');
  return false;
}


async function openResetPassword(username){
  const userRec = await DB.get('users', username);
  if (!userRec) return;
  return new Promise((resolve)=>{
    const p1 = el('input',{class:'input', type:'password', placeholder:'رمز جدید (حداقل ۸ کاراکتر)'});
    const p2 = el('input',{class:'input', type:'password', placeholder:'تکرار رمز جدید'});
    const btn = el('button',{class:'btn primary', text:'ثبت'});
    btn.onclick = async ()=>{
      try{
        btn.disabled = true;
        const pass = p1.value||'';
        if (pass.length < 8) throw new Error('حداقل ۸ کاراکتر.');
        if (pass !== (p2.value||'')) throw new Error('تکرار رمز یکسان نیست.');
        const wrap = await wrapMasterKey(state.masterKey, pass);
        await DB.put('users', {...userRec, ...wrap, failedAttempts:0, lockUntil:null, forcePasswordChange:false});
        await logActivity('USER_PASSWORD_RESET', {username});
        UI.closeModal();
        UI.showToast('رمز ریست شد');
        resolve(true);
      }catch(err){
        UI.showToast(err?.message || 'خطا');
        btn.disabled = false;
      }
    };
    const box = el('div',{class:'card'}, [
      el('div',{class:'h1',text:`ریست رمز: ${username}`}),
      el('div',{class:'form'}, [
        el('div',{class:'field'}, [el('div',{class:'label',text:'رمز جدید'}), p1]),
        el('div',{class:'field'}, [el('div',{class:'label',text:'تکرار رمز جدید'}), p2]),
        el('div',{class:'btnRow'}, [
          btn,
          el('button',{class:'btn', text:'انصراف', onclick: ()=>{ UI.closeModal(); resolve(false);} })
        ])
      ])
    ]);
    UI.showModal(box);
    p1.focus();
  });
}

async function renderActivity(){
  if (state.user.role !== ROLES.ADMIN){
    UI.showToast('فقط مدیر');
    return navTo('#/home');
  }
  setPage({title:'گزارش فعالیت', subtitle:'Audit log', tab:'more', showHeader:true, showBottom:true});
  clearMain();

  const raws = await DB.all('activity');
  const entries = [];
  for (const r of raws){
    try{
      const o = await decryptJSON(state.masterKey, r.iv, r.enc, 'activity:'+r.id);
      entries.push(o);
    }catch(err){}
  }
  entries.sort((a,b)=> (b.ts||'').localeCompare(a.ts||''));

  const table = el('table',{class:'table'});
  table.appendChild(el('thead',{},[
    el('tr',{},[
      el('th',{text:'زمان'}),
      el('th',{text:'کاربر'}),
      el('th',{text:'عملیات'}),
      el('th',{text:'جزئیات'}),
    ])
  ]));
  const tbody = el('tbody');
  for (const e of entries.slice(0, 400)){ // cap for performance
    tbody.appendChild(el('tr',{},[
      el('td',{text: formatDateTime(e.ts)}),
      el('td',{text: e.username}),
      el('td',{text: e.action}),
      el('td',{text: shortJson(e.payload)}),
    ]));
  }
  table.appendChild(tbody);

  main.appendChild(card('گزارش فعالیت', '۴۰۰ رکورد آخر نمایش داده می‌شود.', [table]));
}

function shortJson(o){
  try{
    const s = JSON.stringify(o||{});
    return s.length > 60 ? s.slice(0,57)+'…' : s;
  }catch{ return '—'; }
}

/* ---------- Router ---------- */

async function route(){
  await loadSettings();

  const {path, params} = parseHash();

  // First run: setup
  const anyUsers = await hasUsers();
  if (!anyUsers && path !== '/setup'){
    return navTo('#/setup');
  }

  // No auth: only login/setup
  if (!requireAuth()){
    if (path === '/setup') return renderSetup();
    return renderLogin();
  }

  // authenticated routes
  UI.setDrawerUser(state.user);

  if (path === '/' || path === '/home') return renderHome();
  if (path === '/properties') return renderPropertiesList(params);
  if (path === '/property') return renderPropertyDetail(params);
  if (path === '/property-new') return renderPropertyForm(params, 'new');
  if (path === '/property-edit') return renderPropertyForm(params, 'edit');
  if (path === '/customers') return renderCustomers(params);
  if (path === '/customer') return renderCustomerDetail(params);
  if (path === '/customer-new') return renderCustomerForm(params, 'new');
  if (path === '/customer-edit') return renderCustomerForm(params, 'edit');
  if (path === '/more') return renderMore();
  if (path === '/settings') return renderSettings();
  if (path === '/backup') return renderBackup();
  if (path === '/users') return renderUsers();
  if (path === '/activity') return renderActivity();

  // fallback
  navTo('#/home');
}

async function init(){
  // Service worker (برای آفلاین واقعی روی iOS باید سایت با HTTPS (یا روی کامپیوتر با localhost) اجرا شود)
  let swOk = false;
  if ('serviceWorker' in navigator){
    try{
      await navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' });
      swOk = true;
    }catch(err){
      // Not secure context (needs https) — still works but offline caching فعال نمی‌شود
      console.warn('SW register failed', err);
    }
  }

  await DB.openDB();
  await loadSettings();

  UI.initChrome({
    onBack: ()=> history.length>1 ? history.back() : navTo('#/home'),
    onLogout: async ()=>{
      await logActivity('LOGOUT', {});
      lockApp();
    }
  });

  // Hide splash
  splash.classList.add('hidden');

  if (!swOk){
    UI.showToast('برای آفلاین کامل: برنامه باید روی HTTPS (یا روی کامپیوتر با localhost) اجرا شود.');
  } else {
    // پیام کوتاه (فقط یکبار)
    setTimeout(()=> UI.showToast('حالت آفلاین فعال شد ✅'), 500);
  }

  // Show chrome if logged in
  UI.showHeader(false);
  UI.showBottomBar(false);

  // default route
  if (!location.hash) location.hash = '#/';

  await route();
  window.addEventListener('hashchange', ()=> route());
}

init();
