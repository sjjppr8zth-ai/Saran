import {qs, qsa, el} from './util.js';
import {ROLE_LABEL, ROLES} from './permissions.js';

const topbar = qs('#topbar');
const bottombar = qs('#bottombar');
const pageTitle = qs('#pageTitle');
const pageSubtitle = qs('#pageSubtitle');
const btnBack = qs('#btnBack');
const btnMenu = qs('#btnMenu');

const drawer = qs('#drawer');
const drawerOverlay = qs('#drawerOverlay');
const drawerUser = qs('#drawerUser');
const btnLogout = qs('#btnLogout');

const modal = qs('#modal');
const modalOverlay = qs('#modalOverlay');
const toast = qs('#toast');

let _onBack = null;
let _onLogout = null;

export function initChrome({onBack, onToggleDrawer, onLogout}){
  _onBack = onBack;
  _onLogout = onLogout;

  btnBack.addEventListener('click', ()=> _onBack && _onBack());
  btnMenu.addEventListener('click', ()=> toggleDrawer(true));
  drawerOverlay.addEventListener('click', ()=> toggleDrawer(false));

  // close drawer on link click
  qsa('a.drawer__item', drawer).forEach(a=>{
    a.addEventListener('click', ()=> toggleDrawer(false));
  });

  btnLogout.addEventListener('click', ()=>{
    toggleDrawer(false);
    _onLogout && _onLogout();
  });
}

export function setHeader(title, subtitle=''){
  pageTitle.textContent = title || 'Saran';
  pageSubtitle.textContent = subtitle || '';
}

export function showHeader(show){
  topbar.classList.toggle('hidden', !show);
}
export function showBottomBar(show){
  bottombar.classList.toggle('hidden', !show);
}

export function setActiveTab(tabName){
  qsa('.tab', bottombar).forEach(t=>{
    t.classList.toggle('active', t.dataset.tab === tabName);
  });
}

export function setDrawerUser(user){
  if (!user){
    drawerUser.textContent = '';
    qsa('.admin-only', drawer).forEach(x=>x.classList.add('hidden'));
    return;
  }
  drawerUser.innerHTML = `<div><b>${user.username}</b></div><div>${ROLE_LABEL[user.role] || user.role}</div>`;
  const isAdmin = user.role === ROLES.ADMIN;
  qsa('.admin-only', drawer).forEach(x=>x.classList.toggle('hidden', !isAdmin));
}

export function toggleDrawer(open){
  if (open){
    drawerOverlay.classList.remove('hidden');
    drawer.classList.remove('hidden');
    // next tick to animate
    requestAnimationFrame(()=> drawer.classList.add('show'));
  } else {
    drawer.classList.remove('show');
    setTimeout(()=>{
      drawerOverlay.classList.add('hidden');
      drawer.classList.add('hidden');
    }, 220);
  }
}

export function showToast(msg, ms=2200){
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(()=> toast.classList.add('hidden'), ms);
}

export function showModal(contentEl){
  modal.innerHTML = '';
  modal.appendChild(contentEl);
  modalOverlay.classList.remove('hidden');
  modal.classList.remove('hidden');
  requestAnimationFrame(()=> modal.classList.add('show'));
  modalOverlay.onclick = ()=> closeModal();
}

export function closeModal(){
  modal.classList.remove('show');
  setTimeout(()=>{
    modalOverlay.classList.add('hidden');
    modal.classList.add('hidden');
    modal.innerHTML = '';
  }, 200);
}

export function confirmDialog({title='تأیید', message='مطمئن هستید؟', okText='تأیید', cancelText='انصراف', danger=false}){
  return new Promise((resolve)=>{
    const box = el('div', {class:'card'}, [
      el('div', {class:'h1', text: title}),
      el('div', {class:'p', text: message}),
      el('div', {class:'btnRow'}, [
        el('button', {class:'btn '+(danger?'danger':''), text: okText, onclick: ()=>{ closeModal(); resolve(true); }}),
        el('button', {class:'btn', text: cancelText, onclick: ()=>{ closeModal(); resolve(false); }}),
      ])
    ]);
    showModal(box);
  });
}

export function infoDialog({title='اطلاع', message=''}){
  return new Promise((resolve)=>{
    const box = el('div', {class:'card'}, [
      el('div', {class:'h1', text: title}),
      el('div', {class:'p', text: message}),
      el('div', {class:'btnRow'}, [
        el('button', {class:'btn primary', text: 'باشه', onclick: ()=>{ closeModal(); resolve(true); }}),
      ])
    ]);
    showModal(box);
  });
}

export function inputField({label, type='text', value='', placeholder='', id='', attrs={}, oninput=null}){
  const input = el(type==='textarea'?'textarea':'input',
    {class: type==='textarea'?'textarea':'input', ...(type==='textarea'?{}:{type}), value, placeholder, id, ...attrs});
  if (oninput) input.addEventListener('input', oninput);
  return el('div', {class:'field'}, [
    el('div', {class:'label', text: label}),
    input
  ]);
}

export function selectField({label, options=[], value='', id='', attrs={}, onchange=null}){
  const s = el('select', {class:'select', id, ...attrs}, options.map(o=>
    el('option', {value:o.id, text:o.label})
  ));
  s.value = value ?? '';
  if (onchange) s.addEventListener('change', onchange);
  return el('div', {class:'field'}, [el('div', {class:'label', text: label}), s]);
}

export function checkboxField({label, checked=false, id='', onchange=null}){
  const inp = el('input', {type:'checkbox', id});
  inp.checked = !!checked;
  if (onchange) inp.addEventListener('change', onchange);
  const row = el('label', {class:'item', style:'flex-direction:row; align-items:center; justify-content:space-between; gap: 12px; cursor:pointer;'}, [
    el('div', {text: label}),
    inp
  ]);
  return row;
}
