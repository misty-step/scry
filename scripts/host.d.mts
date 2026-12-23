export const root: string;
export function dist(): string;
export function stateDir(): string;
export interface Hosted { mf: unknown; db(): Promise<D1Database>; files(): Promise<R2Bucket>; reload(code: string): Promise<void>; stop(): Promise<void> }
export function host(o: { port: number; script: string; assets?: string; mounts: string; env?: Record<string, string>; state?: string; quiet?: boolean }): Promise<Hosted>;
export function migrate(db: D1Database): Promise<void>;
