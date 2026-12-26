export const FORMAT: string;
export const FORMAT_VERSION: number;
export const SIGN_DOMAIN: string;
export const GENESIS_HASH: string;
export function canonicalize(value: unknown): string;
export function keyIdOf(publicKey: import('node:crypto').KeyObject): string;
export interface Head { version: number; hash: string }
export function parseHead(text: string): Head | undefined;
export function verifyBytes(
  bytes: Buffer,
  options?: { expectedKeyId?: string; heads?: Head[] },
): {
  code: 0 | 1 | 2 | 3;
  failures: string[];
  unknown: string[];
  gaps: string[];
  facts: {
    entries: number; citations: number; unverifiable: number; verdicts: Record<string, number>;
    signed: boolean; headHash: string; keyId?: string; confirmed?: number;
  };
};
export function run(argv: string[], out?: (line: string) => void): number;
