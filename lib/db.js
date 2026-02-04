const DB_NAME = 'saran_pwa';
const DB_VERSION = 1;

let _dbPromise = null;

export function openDB(){
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject)=>{
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
  const db = req.result;
  const tx = req.transaction;

  const ensureStore = (name, opts) => {
    if (!db.objectStoreNames.contains(name)) return db.createObjectStore(name, opts);
    return tx.objectStore(name);
  };

  // Users
  const users = ensureStore('users', { keyPath: 'username' });
  if (!users.indexNames.contains('role')) users.createIndex('role', 'role', { unique: false });

  // Properties
  const properties = ensureStore('properties', { keyPath: 'id' });
  if (!properties.indexNames.contains('type')) properties.createIndex('type', 'type', { unique: false });
  if (!properties.indexNames.contains('status')) properties.createIndex('status', 'status', { unique: false });
  if (!properties.indexNames.contains('updatedAt')) properties.createIndex('updatedAt', 'updatedAt', { unique: false });

  // Customers
  const customers = ensureStore('customers', { keyPath: 'id' });
  if (!customers.indexNames.contains('phone')) customers.createIndex('phone', 'phone', { unique: false });
  if (!customers.indexNames.contains('updatedAt')) customers.createIndex('updatedAt', 'updatedAt', { unique: false });

  // Activity log
  const activity = ensureStore('activity', { keyPath: 'id' });
  if (!activity.indexNames.contains('createdAt')) activity.createIndex('createdAt', 'createdAt', { unique: false });
  if (!activity.indexNames.contains('actor')) activity.createIndex('actor', 'actor', { unique: false });

  // Images
  const images = ensureStore('images', { keyPath: 'id' });
  if (!images.indexNames.contains('propertyId')) images.createIndex('propertyId', 'propertyId', { unique: false });

  // Follow-ups
  const followups = ensureStore('followups', { keyPath: 'id' });
  if (!followups.indexNames.contains('customerId')) followups.createIndex('customerId', 'customerId', { unique: false });

  // Key/Value stores
  ensureStore('kv', { keyPath: 'key' });
  ensureStore('settings', { keyPath: 'key' });

  // Ledger / accounting
  const ledger = ensureStore('ledger', { keyPath: 'id' });
  if (!ledger.indexNames.contains('type')) ledger.createIndex('type', 'type', { unique: false });
  if (!ledger.indexNames.contains('createdAt')) ledger.createIndex('createdAt', 'createdAt', { unique: false });
};

    req.onsuccess = ()=> resolve(req.result);
    req.onerror = ()=> reject(req.error);
  });
  return _dbPromise;
}

function reqToPromise(req){
  return new Promise((resolve, reject)=>{
    req.onsuccess = ()=> resolve(req.result);
    req.onerror = ()=> reject(req.error);
  });
}

export async function tx(storeName, mode, fn){
  const db = await openDB();
  return new Promise((resolve, reject)=>{
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    let out;
    Promise.resolve().then(()=>fn(store)).then((r)=>{ out=r; }).catch(reject);
    t.oncomplete = ()=> resolve(out);
    t.onerror = ()=> reject(t.error || new Error('Transaction error'));
    t.onabort = ()=> reject(t.error || new Error('Transaction aborted'));
  });
}

export async function get(store, key){
  return tx(store, 'readonly', (s)=> reqToPromise(s.get(key)));
}

export async function put(store, value){
  return tx(store, 'readwrite', (s)=> reqToPromise(s.put(value)));
}

export async function del(store, key){
  return tx(store, 'readwrite', (s)=> reqToPromise(s.delete(key)));
}

export async function all(store){
  return tx(store, 'readonly', (s)=> reqToPromise(s.getAll()));
}

export async function byIndex(store, indexName, query){
  return tx(store, 'readonly', (s)=> reqToPromise(s.index(indexName).getAll(query)));
}

export async function kvGet(key){
  const r = await get('kv', key);
  return r ? r.value : null;
}

export async function kvSet(key, value){
  return put('kv', {key, value});
}

export async function kvDel(key){
  return del('kv', key);
}

export async function resetAll(){
  const db = await openDB();
  db.close();
  await new Promise((resolve, reject)=>{
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = ()=> resolve(true);
    req.onerror = ()=> reject(req.error);
    req.onblocked = ()=> reject(new Error('Delete blocked'));
  });
  _dbPromise = null;
}

export const DB_META = {DB_NAME, DB_VERSION};
