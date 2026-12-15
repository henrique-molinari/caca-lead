import { EXPORT_COLUMNS, leadToExportRow, type Lead } from '@caca-lead/shared';
import { neutralizeCell } from './neutralize.js';

const BOM = '\uFEFF';
const SEP = ';';
const EOL = '\r\n';

function field(value: string): string {
  const v = neutralizeCell(value);
  return /[;"\r\n]/.test(v) || v !== v.trim() ? `"${v.replaceAll('"', '""')}"` : v;
}

/** CSV UTF-8 com BOM, separador ";", CRLF, aspas escapadas e fórmulas neutralizadas. */
export function leadsToCsv(leads: readonly Lead[]): string {
  const rows: string[][] = [[...EXPORT_COLUMNS], ...leads.map(leadToExportRow)];
  return BOM + rows.map((r) => r.map(field).join(SEP)).join(EOL) + EOL;
}
