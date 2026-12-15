import writeExcelFile from 'write-excel-file/node';
import { EXPORT_COLUMNS, leadToExportRow, type Lead } from '@caca-lead/shared';
import { neutralizeCell } from './neutralize.js';

/** XLSX com as 7 colunas; todas as células são texto (type String) e neutralizadas. */
export async function leadsToXlsx(leads: readonly Lead[]): Promise<Buffer> {
  const header = EXPORT_COLUMNS.map((value) => ({ type: String, value: String(value), fontWeight: 'bold' as const }));
  const rows = leads.map((l) => leadToExportRow(l).map((value) => ({ type: String, value: neutralizeCell(value) })));
  const widths = [24, 22, 50, 28, 20, 40, 24];
  const out = await writeExcelFile([header, ...rows], { sheet: 'Leads', columns: widths.map((width) => ({ width })) }).toBuffer();
  return Buffer.from(out);
}
