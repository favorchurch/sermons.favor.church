export type ImportDetails = { raw_date: string; city?: string; country?: string; scripture?: string[]; series?: string; link?: string };
export type ImportRow = { id: string; source_tab: string; source_row: number; raw: string[]; proposed_date: string | null; proposed_title: string | null; proposed_place: string | null; details: ImportDetails | null; flags: string[] };
export const TEMPLATE_HEADERS: string[];
export function inspectHistory(text: string, options?: { tab?: string }): { summary: { source_sha256: string }; rows: ImportRow[] };
export function titleKey(title: string | null | undefined): string;
