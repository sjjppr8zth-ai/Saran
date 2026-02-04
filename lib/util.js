export const qs = (sel, root=document) => root.querySelector(sel);
export const qsa = (sel, root=document) => Array.from(root.querySelectorAll(sel));

export function el(tag, attrs={}, children=[]) {
  const e = document.createElement(tag);
  for (const [k,v] of Object.entries(attrs||{})) {
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'dataset') { for (const [dk,dv] of Object.entries(v)) e.dataset[dk]=dv; }
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (v === false || v === null || v === undefined) {}
    else e.setAttribute(k, String(v));
  }
  for (const c of (children||[])) {
    if (c === null || c === undefined) continue;
    if (typeof c === 'string') e.appendChild(document.createTextNode(c));
    else e.appendChild(c);
  }
  return e;
}

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  // fallback
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const s = [...b].map(x=>x.toString(16).padStart(2,'0')).join('');
  return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`;
}

export function nowISO() {
  return new Date().toISOString();
}

export function toFaNumber(n) {
  try { return new Intl.NumberFormat('fa-IR').format(n); } catch { return String(n); }
}

export function formatMoneyIRR(amount) {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return String(amount);
  return `${toFaNumber(n)} تومان`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  try {
    return new Intl.DateTimeFormat('fa-IR', {dateStyle:'medium', timeStyle:'short'}).format(d);
  } catch {
    return d.toLocaleString();
  }
}

export function safeJsonParse(s, fallback=null) {
  try { return JSON.parse(s); } catch { return fallback; }
}

export function clamp(n, a, b){ return Math.max(a, Math.min(b, n)); }

export function debounce(fn, ms=250){
  let t=null;
  return (...args)=>{
    clearTimeout(t);
    t=setTimeout(()=>fn(...args), ms);
  }
}
