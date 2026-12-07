import React, { useState } from 'react';
import { read, utils, SSF, type WorkBook } from 'xlsx';
import type { PensionCaseRecord } from '../types';
import { fillPensionWorkbook, type PensionWorkbookChange } from '../utils/pensionWorkbook';

const inputs = [
  { name: 'ನೌಕರರ ಪಟ್ಟಿ', lastRow: 53 },
  { name: 'ಶಾಲಾ ಸೇವಾ ವಿವರ', lastRow: 153 },
  { name: 'ಗಳಿಕೆ ರಜೆ ವಿವರ', lastRow: 253 },
  { name: 'ಕುಟುಂಬ ಸದಸ್ಯರ ವಿವರ', lastRow: 153 },
];
const selectorSheet = 'ಮಾಹಿತಿ ಭರ್ತಿ';
const printSheets = ['ಪತ್ರ_1', 'ಪತ್ರ_2', 'ಕಡತ', 'ಟಿಪ್ಪಣಿ', 'PENSION-STATE'];

const fieldClass = 'mt-1 w-full rounded-md border border-stone-300 bg-white px-2 py-1.5';
const cellKey = (sheet: string, address: string) => sheet + '!' + address;
const toSerial = (iso: string, date1904: boolean) =>
  (Date.parse(iso + 'T00:00:00Z') - Date.UTC(1899, 11, 30)) / 86400000 - (date1904 ? 1462 : 0);
const toIso = (serial: number, date1904: boolean) => {
  const date = SSF.parse_date_code(serial, { date1904 });
  return date ? [String(date.y).padStart(4, '0'), String(date.m).padStart(2, '0'), String(date.d).padStart(2, '0')].join('-') : '';
};

export function PensionWorkbookPanel({ pensionCase }: { pensionCase?: PensionCaseRecord }) {
  const [source, setSource] = useState<{ workbook: WorkBook; bytes: ArrayBuffer }>();
  const [changes, setChanges] = useState<Record<string, PensionWorkbookChange>>({});
  const [sheetIndex, setSheetIndex] = useState(0);
  const [row, setRow] = useState(4);
  const [employeeNumber, setEmployeeNumber] = useState<number>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sheet = inputs[sheetIndex];
  const current = source?.workbook.Sheets[sheet.name];
  const employeeSheet = source?.workbook.Sheets[inputs[0].name];
  const date1904 = Boolean(source?.workbook.Workbook?.WBProps?.date1904);

  const getValue = (name: string, address: string): string | number => {
    const value = changes[cellKey(name, address)]?.value ?? source?.workbook.Sheets[name]?.[address]?.v;
    return typeof value === 'number' || typeof value === 'string' ? value : '';
  };

  const update = (sheet: string, address: string, value: string | number) =>
    setChanges(previous => ({ ...previous, [cellKey(sheet, address)]: { sheet, address, value } }));

  const employees = employeeSheet ? Array.from({ length: inputs[0].lastRow - 3 }, (_, index) => {
    const employeeRow = index + 4;
    return { employeeRow, number: Number(getValue(inputs[0].name, 'A' + employeeRow)), name: getValue(inputs[0].name, 'C' + employeeRow) };
  }).filter(employee => Number.isInteger(employee.number) && employee.number > 0) : [];

  const load = async (file: File) => {
    setBusy(true);
    setError('');
    try {
      const bytes = await file.arrayBuffer();
      const workbook = read(bytes, { type: 'array', cellNF: true, sheetStubs: true });
      const missing = [...inputs.map(input => input.name), selectorSheet, ...printSheets]
        .filter(name => !workbook.Sheets[name]);
      if (missing.length) throw new Error('ಅಗತ್ಯ ಶೀಟ್‌ಗಳು ಇಲ್ಲ: ' + missing.join(', '));
      setSource({ bytes, workbook });
      setChanges({});
      setSheetIndex(0);
      setRow(4);
      const selected = Number(workbook.Sheets[selectorSheet].C3?.v);
      setEmployeeNumber(selected > 0 ? selected : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel ತೆರೆಯಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ.');
    } finally {
      setBusy(false);
    }
  };

  const copyCase = () => {
    if (!pensionCase || !employeeNumber) return;
    const employee = employees.find(item => item.number === employeeNumber);
    if (!employee) return;
    const existingName = String(employee.name).trim();
    if (existingName && existingName !== pensionCase.employeeName.trim()) {
      setError('ಈ ಸಾಲಿನಲ್ಲಿ ಬೇರೊಬ್ಬ ನೌಕರರ ಹೆಸರು ಇದೆ. ಖಾಲಿ ಸಾಲನ್ನು ಅಥವಾ ಸರಿಯಾದ ನೌಕರರನ್ನು ಆಯ್ಕೆ ಮಾಡಿ.');
      return;
    }
    const values = {
      C: pensionCase.employeeName, I: pensionCase.designation, M: pensionCase.officeOrSchool,
      T: pensionCase.lastBasicPay,
      F: toSerial(pensionCase.dob, date1904), G: toSerial(pensionCase.doa, date1904),
      H: toSerial(pensionCase.dor, date1904),
    };
    const additions: Record<string, PensionWorkbookChange> = {};
    for (const [column, value] of Object.entries(values)) {
      if (value === '' || value == null || (typeof value === 'number' && !Number.isFinite(value))) continue;
      const address = column + employee.employeeRow;
      additions[cellKey(inputs[0].name, address)] = { sheet: inputs[0].name, address, value };
    }
    setChanges(previous => ({ ...previous, ...additions }));
    setSheetIndex(0);
    setRow(employee.employeeRow);
    setError('');
  };

  const download = async () => {
    if (!source || !employees.some(employee => employee.number === employeeNumber)) return;
    setBusy(true);
    setError('');
    try {
      const blob = await fillPensionWorkbook(source.bytes, [
        ...Object.values(changes),
        { sheet: selectorSheet, address: 'C3', value: employeeNumber! },
      ]);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'PENSION-STATE-Proposal.xlsx';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Excel ಉಳಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ.');
    } finally {
      setBusy(false);
    }
  };

  const headers = current?.['!ref'] ? Array.from(
    { length: utils.decode_range(current['!ref']).e.c + 1 },
    (_, index) => {
      const column = utils.encode_col(index);
      return { column, label: current[column + '3']?.v, address: column + row };
    },
  ).filter(field => typeof field.label === 'string' && field.label.trim() &&
    !current[field.address]?.f && !field.label.includes('[Auto]') &&
    !(sheetIndex === 0 && field.column === 'A')) : [];

  return (
    <details className="rounded-xl border border-stone-200 bg-white p-4 text-sm text-stone-800">
      <summary className="cursor-pointer font-bold">Excel ಮಾದರಿಯ ಪಿಂಚಣಿ ಪ್ರಸ್ತಾವನೆ ಮತ್ತು ಭರ್ತಿ</summary>
      <p className="my-2">ಮೂಲ .xlsx ಆಯ್ಕೆ ಮಾಡಿ. ನಮೂದಿಸಿದ ಮಾಹಿತಿಯನ್ನು ಒಳಗೊಂಡ ಹೊಸ ಪ್ರತಿಯನ್ನು ಡೌನ್‌ಲೋಡ್ ಮಾಡಿ. ಕಡತವು ಈ ಬ್ರೌಸರ್‌ನಲ್ಲೇ ತೆರೆಯುತ್ತದೆ.</p>
      <label className="block font-semibold">ಪಿಂಚಣಿ Excel ಮಾದರಿ
        <input type="file" accept=".xlsx" className={fieldClass} disabled={busy}
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void load(file);
          }} />
      </label>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      {source && <div className="mt-3 space-y-3">
        <label className="block font-semibold">ಪ್ರಸ್ತಾವನೆಗೆ ನೌಕರರ ಕ್ರ.ಸಂ.
          <select className={fieldClass} value={employeeNumber ?? ''} onChange={event => {
            const number = Number(event.target.value);
            setEmployeeNumber(number || undefined);
            const match = employees.find(employee => employee.number === number);
            if (match) { setSheetIndex(0); setRow(match.employeeRow); }
          }}>
            <option value="">ಆಯ್ಕೆ ಮಾಡಿ</option>
            {employees.map(employee => <option key={employee.employeeRow} value={employee.number}>
              {employee.number} · {employee.name || 'ಖಾಲಿ ನಮೂದು'}
            </option>)}
          </select>
        </label>
        {pensionCase && <button type="button" className="rounded-md border border-stone-300 px-3 py-2"
          disabled={busy || !employeeNumber} onClick={copyCase}>
          ಆಯ್ದ ಪಿಂಚಣಿ ಪ್ರಕರಣದ ಮೂಲ ವಿವರಗಳನ್ನು ಭರ್ತಿ ಮಾಡಿ
        </button>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label>ಭರ್ತಿ ಮಾಡುವ ಶೀಟ್
            <select className={fieldClass} value={sheetIndex} onChange={event => {
              const index = Number(event.target.value);
              setSheetIndex(index);
              setRow(index === 0 ? employees.find(employee => employee.number === employeeNumber)?.employeeRow ?? 4 : 4);
            }}>
              {inputs.map((input, index) => <option key={input.name} value={index}>{input.name}</option>)}
            </select>
          </label>
          <label>Excel ಸಾಲು
            <select className={fieldClass} value={row} onChange={event => setRow(Number(event.target.value))}>
              {Array.from({ length: sheet.lastRow - 3 }, (_, index) => index + 4).map(line =>
                <option key={line} value={line}>{line}{getValue(sheet.name, 'A' + line) ? ' · ಕ್ರ.ಸಂ. ' + getValue(sheet.name, 'A' + line) : ''}</option>)}
            </select>
          </label>
        </div>
        {sheetIndex > 0 && employeeNumber && <button type="button" className="rounded-md border border-stone-300 px-3 py-1.5"
          disabled={busy || Boolean(getValue(sheet.name, 'A' + row))}
          onClick={() => update(sheet.name, 'A' + row, employeeNumber)}>
          ಖಾಲಿ ಸಾಲನ್ನು ಆಯ್ದ ನೌಕರರಿಗೆ ಜೋಡಿಸಿ
        </button>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {headers.map(({ label, address }) => {
            const cell = current?.[address];
            const value = getValue(sheet.name, address);
            const date = Boolean(cell?.z && SSF.is_date(cell.z));
            const numeric = !date && (cell?.t === 'n' || /ಕ್ರ\.ಸಂ|ಮೊಬಲಗು|ಮೂಲ ವೇತನ|Basic Pay/i.test(label));
            return <label key={address}>{label}
              <input className={fieldClass} type={date ? 'date' : numeric ? 'number' : 'text'}
                step={numeric ? 'any' : undefined}
                value={date && typeof value === 'number' ? toIso(value, date1904) : value}
                onChange={event => {
                  const input = event.target.value;
                  update(sheet.name, address, input && date ? toSerial(input, date1904) : input && numeric ? Number(input) : input);
                }} />
            </label>;
          })}
        </div>
        <button type="button" onClick={() => void download()} disabled={busy || !employees.some(item => item.number === employeeNumber)}
          className="rounded-md bg-stone-900 px-4 py-2 font-bold text-white disabled:opacity-50">
          ಭರ್ತಿ ಮಾಡಿದ Excel ಡೌನ್‌ಲೋಡ್
        </button>
        <p>ಪ್ರತಿಯನ್ನು Excelನಲ್ಲಿ ತೆರೆದು ಸೂತ್ರಗಳು ಮರುಲೆಕ್ಕವಾದ ನಂತರ ಪತ್ರ_1, ಪತ್ರ_2, ಕಡತ, ಟಿಪ್ಪಣಿ, ಅಗತ್ಯವಿರುವ 1–16ರ ನಮೂನೆಗಳು ಮತ್ತು PENSION-STATE ಶೀಟ್‌ಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ಮುದ್ರಿಸಿ.</p>
      </div>}
    </details>
  );
}
