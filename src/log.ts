type Fields = Record<string, unknown>;
const write = (level: string, msg: string, f: Fields = {}) =>
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), level, msg, ...f }) + "\n");
export const log = {
  info: (m: string, f?: Fields) => write("info", m, f),
  warn: (m: string, f?: Fields) => write("warn", m, f),
  error: (m: string, f?: Fields) => write("error", m, f),
};
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
