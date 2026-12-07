import JSZip from 'jszip';

export type PensionWorkbookChange = { sheet: string; address: string; value: string | number };

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const officeRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export async function fillPensionWorkbook(bytes: ArrayBuffer, changes: PensionWorkbookChange[]) {
  const zip = await JSZip.loadAsync(bytes);
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  const readXml = async (path: string) => {
    const file = zip.file(path);
    if (!file) throw new Error('Excel ಕಡತದ ರಚನೆ ಅಪೂರ್ಣವಾಗಿದೆ.');
    const doc = parser.parseFromString(await file.async('string'), 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('Excel XML ಓದಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ.');
    return doc;
  };
  const workbook = await readXml('xl/workbook.xml');
  const relationships = await readXml('xl/_rels/workbook.xml.rels');
  const sheets = Array.from(workbook.getElementsByTagNameNS(spreadsheet, 'sheet'));
  const links = Array.from(relationships.getElementsByTagNameNS('*', 'Relationship'));

  for (const name of new Set(changes.map(change => change.sheet))) {
    const sheet = sheets.find(item => item.getAttribute('name') === name);
    const relationId = sheet?.getAttributeNS(officeRelationships, 'id');
    const target = links.find(link => link.getAttribute('Id') === relationId)?.getAttribute('Target');
    if (!target) throw new Error('Excel ಶೀಟ್ ದೊರಕಲಿಲ್ಲ: ' + name);
    const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
    const document = await readXml(path);
    const sheetData = document.getElementsByTagNameNS(spreadsheet, 'sheetData')[0];
    const rows = new Map(Array.from(sheetData.children).map(row => [row.getAttribute('r'), row]));
    for (const change of changes.filter(item => item.sheet === name)) {
      const rowNumber = change.address.match(/\d+$/)?.[0];
      const row = rowNumber && rows.get(rowNumber);
      if (!row) throw new Error('Excel ಸಾಲು ದೊರಕಲಿಲ್ಲ: ' + change.address);
      const cells = Array.from(row.children);
      let cell = cells.find(item => item.getAttribute('r') === change.address);
      if (!cell) {
        if (change.value === '') continue;
        cell = document.createElementNS(spreadsheet, 'c');
        cell.setAttribute('r', change.address);
        const column = change.address.replace(/\d+$/, '');
        const next = cells.find(item => {
          const other = (item.getAttribute('r') || '').replace(/\d+$/, '');
          return other.length > column.length || (other.length === column.length && other > column);
        });
        row.insertBefore(cell, next ?? null);
      }
      if (cell.getElementsByTagNameNS(spreadsheet, 'f').length) {
        throw new Error('ಸೂತ್ರ ಇರುವ ಸೆಲ್ ಬದಲಾಯಿಸಲಾಗುವುದಿಲ್ಲ: ' + change.address);
      }
      cell.replaceChildren();
      cell.removeAttribute('t');
      if (typeof change.value === 'number') {
        const value = document.createElementNS(spreadsheet, 'v');
        value.textContent = String(change.value);
        cell.append(value);
      } else if (change.value !== '') {
        cell.setAttribute('t', 'inlineStr');
        const inline = document.createElementNS(spreadsheet, 'is');
        const value = document.createElementNS(spreadsheet, 't');
        value.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
        value.textContent = change.value;
        inline.append(value);
        cell.append(inline);
      }
    }
    zip.file(path, serializer.serializeToString(document));
  }

  let calc = workbook.getElementsByTagNameNS(spreadsheet, 'calcPr')[0];
  if (!calc) {
    calc = workbook.createElementNS(spreadsheet, 'calcPr');
    const later = Array.from(workbook.documentElement.children).find(child =>
      ['oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes',
        'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst'].includes(child.localName));
    workbook.documentElement.insertBefore(calc, later ?? null);
  }
  calc.setAttribute('calcMode', 'auto');
  calc.setAttribute('fullCalcOnLoad', '1');
  zip.file('xl/workbook.xml', serializer.serializeToString(workbook));
  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
