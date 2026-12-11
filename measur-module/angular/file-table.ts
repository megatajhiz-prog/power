import { ParsedTable, parseDelimited } from '../core/series';
import { gridToTable } from '../core/dataset';

/** Read a user-chosen .xlsx/.xls/.csv/.txt into the common table shape. Excel dates stay raw serials (cellDates:false) so the browser time zone cannot shift them. */
export async function readTableFromFile(f: File): Promise<ParsedTable> {
  if (/\.xlsx?$/i.test(f.name)) {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: false });
    const grid = XLSX.utils.sheet_to_json<Array<string | number | null>>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: null });
    return gridToTable(grid, 0);
  }
  return parseDelimited(await f.text());
}
