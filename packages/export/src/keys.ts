/** Chave de assinatura: Ed25519, privada SEMPRE cifrada com palavra-passe, fora do repositório e da base de dados. */
import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { keyIdOf } from '../verificar.mjs';

export const MIN_PASSPHRASE = 12;

export function generateSigningKey(passphrase: string): { privatePem: string; publicPem: string; keyId: string } {
  if (Array.from(passphrase).length < MIN_PASSPHRASE) {
    throw new Error(`a palavra-passe precisa de pelo menos ${MIN_PASSPHRASE} caracteres`);
  }
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase }) as string,
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }) as string,
    keyId: keyIdOf(publicKey),
  };
}

export function loadSigningKey(pem: string, passphrase: string): KeyObject {
  if (!pem.includes('BEGIN ENCRYPTED PRIVATE KEY')) throw new Error('a chave privada tem de estar cifrada');
  let key: KeyObject;
  try {
    key = createPrivateKey({ key: pem, format: 'pem', passphrase });
  } catch {
    throw new Error('palavra-passe errada ou chave danificada');
  }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('a chave tem de ser Ed25519');
  return key;
}

/** Lê a chave do ficheiro indicado em `SIFT_SIGNING_KEY_FILE`. A palavra-passe é sempre pedida a quem exporta. */
export function loadSigningKeyFile(env: Record<string, string | undefined>, passphrase: string): KeyObject {
  const path = env['SIFT_SIGNING_KEY_FILE'];
  if (!path) throw new Error('falta SIFT_SIGNING_KEY_FILE');
  return loadSigningKey(readFileSync(path, 'utf8'), passphrase);
}

const insideRepository = (dir: string): boolean => {
  for (let d = resolve(dir); ; d = dirname(d)) {
    if (existsSync(join(d, '.git'))) return true;
    if (dirname(d) === d) return false;
  }
};

/** Grava o par em `dir`. Recusa dentro de um repositório git e nunca escreve por cima de uma chave. */
export function writeSigningKey(dir: string, passphrase: string): { keyId: string; privateFile: string; publicFile: string } {
  if (insideRepository(dir)) throw new Error('a chave não pode ficar dentro de um repositório git');
  const privateFile = join(dir, 'sift-chave-privada.pem');
  const publicFile = join(dir, 'sift-chave-publica.pem');
  if (existsSync(privateFile) || existsSync(publicFile)) throw new Error('já há uma chave nesta pasta');
  const k = generateSigningKey(passphrase);
  writeFileSync(privateFile, k.privatePem, { flag: 'wx', mode: 0o600 });
  writeFileSync(publicFile, k.publicPem, { flag: 'wx' });
  return { keyId: k.keyId, privateFile, publicFile };
}
