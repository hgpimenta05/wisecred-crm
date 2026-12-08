// Cifra a base de regras do simulador: node scripts/cifrar-regras.mjs regras.json public/simulador/regras.bin <arquivo-da-chave>
// Gera a chave se o arquivo não existir. Depois crie supabase/functions/simulador/chave.ts (export const CHAVE = "<chave>") e publique a função.
import fs from 'fs'; import zlib from 'zlib'; import {webcrypto as c} from 'crypto';
const [src, out, keyFile] = process.argv.slice(2);
let keyB64 = fs.existsSync(keyFile) ? fs.readFileSync(keyFile,'utf8').trim() : Buffer.from(c.getRandomValues(new Uint8Array(32))).toString('base64');
fs.writeFileSync(keyFile, keyB64, {mode:0o600});
const key = await c.subtle.importKey('raw', Buffer.from(keyB64,'base64'), 'AES-GCM', false, ['encrypt']);
const iv = c.getRandomValues(new Uint8Array(12)); const z = zlib.gzipSync(fs.readFileSync(src));
const ct = new Uint8Array(await c.subtle.encrypt({name:'AES-GCM', iv}, key, z));
fs.writeFileSync(out, Buffer.concat([Buffer.from(iv), Buffer.from(ct)])); console.log('ok', z.length, ct.length);
