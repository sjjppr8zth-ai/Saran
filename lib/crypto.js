const te = new TextEncoder();
const td = new TextDecoder();

export function utf8ToBytes(s){ return te.encode(s); }
export function bytesToUtf8(b){ return td.decode(b); }

export function randomBytes(n){
  const u = new Uint8Array(n);
  crypto.getRandomValues(u);
  return u;
}

export function bytesToB64(bytes){
  let bin = '';
  const chunk = 0x8000;
  for (let i=0; i<bytes.length; i+=chunk){
    bin += String.fromCharCode(...bytes.subarray(i, i+chunk));
  }
  return btoa(bin);
}

export function b64ToBytes(b64){
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i=0; i<bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function deriveAesKeyFromPassword(password, saltBytes, iterations){
  const baseKey = await crypto.subtle.importKey(
    'raw',
    utf8ToBytes(password),
    {name:'PBKDF2'},
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {name:'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256'},
    baseKey,
    {name:'AES-GCM', length: 256},
    false,
    ['encrypt','decrypt','wrapKey','unwrapKey']
  );
}

export async function encryptBytes(key, plainBytes, aadBytes=null){
  const iv = randomBytes(12);
  const alg = {name:'AES-GCM', iv};
  if (aadBytes) alg.additionalData = aadBytes;
  const cipherBuf = await crypto.subtle.encrypt(alg, key, plainBytes);
  return {
    ivB64: bytesToB64(iv),
    dataB64: bytesToB64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptBytes(key, ivB64, dataB64, aadBytes=null){
  const iv = b64ToBytes(ivB64);
  const data = b64ToBytes(dataB64);
  const alg = {name:'AES-GCM', iv};
  if (aadBytes) alg.additionalData = aadBytes;
  const plainBuf = await crypto.subtle.decrypt(alg, key, data);
  return new Uint8Array(plainBuf);
}

export async function generateMasterKey(){
  return crypto.subtle.generateKey(
    {name:'AES-GCM', length: 256},
    true,
    ['encrypt','decrypt','wrapKey','unwrapKey']
  );
}

export async function exportRawKey(key){
  const buf = await crypto.subtle.exportKey('raw', key);
  return new Uint8Array(buf);
}

export async function importRawAesKey(rawBytes, extractable=false){
  return crypto.subtle.importKey(
    'raw',
    rawBytes,
    {name:'AES-GCM', length: 256},
    extractable,
    ['encrypt','decrypt','wrapKey','unwrapKey']
  );
}

export async function wrapMasterKey(masterKey, password){
  const iterations = 210_000;
  const salt = randomBytes(16);
  const wrapIv = randomBytes(12);

  const wrapKey = await deriveAesKeyFromPassword(password, salt, iterations);

  // Safari (iOS) can be strict about wrapKey/unwrapKey support depending on key usages.
  // We try native wrapKey first, then fallback to exportKey + encrypt.
  let wrapMode = 'wrapKey';
  let wrappedBytes;
  try{
    const wrappedBuf = await crypto.subtle.wrapKey(
      'raw',
      masterKey,
      wrapKey,
      {name:'AES-GCM', iv: wrapIv},
    );
    wrappedBytes = new Uint8Array(wrappedBuf);
  }catch(err){
    wrapMode = 'encrypt';
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', masterKey));
    const cipherBuf = await crypto.subtle.encrypt({name:'AES-GCM', iv: wrapIv}, wrapKey, raw);
    wrappedBytes = new Uint8Array(cipherBuf);
  }

  return {
    v: 2,
    wrapMode,
    kdfSaltB64: bytesToB64(salt),
    kdfIterations: iterations,
    wrapIvB64: bytesToB64(wrapIv),
    wrappedMasterKeyB64: bytesToB64(wrappedBytes),
  };
}


export async function unwrapMasterKey(userRecord, password){
  const salt = b64ToBytes(userRecord.kdfSaltB64);
  const wrapIv = b64ToBytes(userRecord.wrapIvB64);
  const wrapped = b64ToBytes(userRecord.wrappedMasterKeyB64);
  const iterations = userRecord.kdfIterations || 210_000;
  const wrapMode = userRecord.wrapMode || 'wrapKey';

  const wrapKey = await deriveAesKeyFromPassword(password, salt, iterations);

  if (wrapMode === 'encrypt'){
    const rawBuf = await crypto.subtle.decrypt({name:'AES-GCM', iv: wrapIv}, wrapKey, wrapped);
    return crypto.subtle.importKey('raw', rawBuf, {name:'AES-GCM', length: 256}, true, ['encrypt','decrypt']);
  }

  // unwrapKey
  return crypto.subtle.unwrapKey(
    'raw',
    wrapped,
    wrapKey,
    {name:'AES-GCM', iv: wrapIv},
    {name:'AES-GCM', length: 256},
    true,
    ['encrypt','decrypt']
  );
}


export async function encryptJSON(key, obj, aadStr=''){
  const bytes = utf8ToBytes(JSON.stringify(obj));
  const aad = aadStr ? utf8ToBytes(aadStr) : null;
  return encryptBytes(key, bytes, aad);
}

export async function decryptJSON(key, ivB64, dataB64, aadStr=''){
  const aad = aadStr ? utf8ToBytes(aadStr) : null;
  const plain = await decryptBytes(key, ivB64, dataB64, aad);
  const s = bytesToUtf8(plain);
  return JSON.parse(s);
}

/**
 * ساده‌سازی: برای تأیید رمز عبور، ما فقط unwrap را تست می‌کنیم.
 * اگر رمز غلط باشد AES-GCM خطا می‌دهد.
 */
