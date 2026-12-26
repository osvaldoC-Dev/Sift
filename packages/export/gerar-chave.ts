/** Comando explícito: `npx vite-node packages/export/gerar-chave.ts <pasta fora do repositório>`. */
import { writeSigningKey } from './src/keys';

function ask(prompt: string): Promise<string> {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) throw new Error('preciso de um terminal interativo (no Git Bash: usa o PowerShell, ou `winpty`)');
  stderr.write(prompt);
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');
  stdin.resume();
  return new Promise((resolve, reject) => {
    let typed = '';
    const onData = (chunk: string): void => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') {
          stdin.off('data', onData);
          stdin.setRawMode(false);
          stdin.pause();
          stderr.write('\n');
          return resolve(typed);
        }
        if (c === '\u0003') {
          stdin.setRawMode(false);
          return reject(new Error('cancelado'));
        }
        typed = c === '\u007f' || c === '\b' ? typed.slice(0, -1) : typed + c;
      }
    };
    stdin.on('data', onData);
  });
}

async function main(): Promise<void> {
  const dir = process.argv.at(-1)!;
  if (process.argv.length < 3 || dir.endsWith('gerar-chave.ts')) throw new Error('indica a pasta onde guardar a chave');
  const first = await ask('Palavra-passe (não aparece): ');
  if (first !== (await ask('Outra vez: '))) throw new Error('as palavras-passe não são iguais');
  const k = writeSigningKey(dir, first);
  console.log(`privada: ${k.privateFile}\npública: ${k.publicFile}\nkeyId:   ${k.keyId}`);
  console.log('Guarda uma cópia cifrada da privada noutro sítio. Sem ela ou sem a palavra-passe não assinas mais com esta chave.');
}

main().catch((e: Error) => {
  console.error(e.message);
  process.exitCode = 1;
});
