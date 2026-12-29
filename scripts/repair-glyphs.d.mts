export interface GlyphRepair {
  id: string;
  topic: string;
  from: string;
  to: string;
}

export interface RepairResult {
  topics: number;
  ideas: number;
  updates: GlyphRepair[];
  statements: string[];
}

export function repair(file: string, options?: { sql?: string; apply?: boolean }): Promise<RepairResult>;
