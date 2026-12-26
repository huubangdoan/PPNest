export type CellValue = string | number | boolean | null;

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder("utf-8");

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let bit = 0; bit < 8; bit++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function unescapeXml(text: string): string {
  return text.replace(
    /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g,
    (match, entity: string) => {
      if (entity === "amp") return "&";
      if (entity === "lt") return "<";
      if (entity === "gt") return ">";
      if (entity === "quot") return '"';
      if (entity === "apos") return "'";
      if (entity.startsWith("#x")) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      if (entity.startsWith("#")) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return match;
    }
  );
}

function columnLetters(index: number): string {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function columnIndexFromRef(cellRef: string): number | null {
  const match = /^([A-Za-z]+)/.exec(cellRef);
  if (!match) return null;
  let index = 0;
  const letters = match[1].toUpperCase();
  for (let i = 0; i < letters.length; i++) {
    index = index * 26 + (letters.charCodeAt(i) - 64);
  }
  return index - 1;
}

function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, " ").trim();
  return (cleaned || "Sheet1").slice(0, 31);
}

function buildZip(entries: { name: string; content: string }[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = UTF8_ENCODER.encode(entry.name);
    const dataBytes = UTF8_ENCODER.encode(entry.content);
    const checksum = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const localView = new DataView(localHeader.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, 0, true);
    localView.setUint16(12, 0, true);
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, dataBytes.length, true);
    localView.setUint32(22, dataBytes.length, true);
    localView.setUint16(26, nameBytes.length, true);
    localView.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const centralView = new DataView(centralHeader.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, 0, true);
    centralView.setUint16(14, 0, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, dataBytes.length, true);
    centralView.setUint32(24, dataBytes.length, true);
    centralView.setUint16(28, nameBytes.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const endRecord = new Uint8Array(22);
  const endView = new DataView(endRecord.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);

  const totalLength = offset + centralSize + endRecord.length;
  const output = new Uint8Array(totalLength);
  let cursor = 0;
  for (const part of localParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    output.set(part, cursor);
    cursor += part.length;
  }
  output.set(endRecord, cursor);
  return output;
}

function buildWorksheetXml(
  rows: CellValue[][],
  headerRowIndexes: number[]
): string {
  const headers = new Set(headerRowIndexes);
  const widths: number[] = [];
  for (const row of rows) {
    row.forEach((value, colIndex) => {
      const length = value === null ? 0 : String(value).length;
      widths[colIndex] = Math.max(widths[colIndex] ?? 0, length);
    });
  }
  const colsXml =
    widths.length > 0
      ? `<cols>${widths
          .map((maxLen, index) => {
            const width = Math.min(48, Math.max(12, maxLen + 4));
            return `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`;
          })
          .join("")}</cols>`
      : "";

  const rowsXml = rows
    .map((row, rowIndex) => {
      const excelRow = rowIndex + 1;
      const styleAttr = headers.has(rowIndex) ? ' s="1"' : "";
      const cellsXml = row
        .map((value, colIndex) => {
          if (value === null) return "";
          const ref = `${columnLetters(colIndex)}${excelRow}`;
          if (typeof value === "number" && Number.isFinite(value)) {
            return `<c r="${ref}"${styleAttr}><v>${value}</v></c>`;
          }
          if (typeof value === "boolean") {
            return `<c r="${ref}" t="b"${styleAttr}><v>${value ? 1 : 0}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(String(value))}</t></is></c>`;
        })
        .join("");
      return `<row r="${excelRow}">${cellsXml}</row>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${colsXml}<sheetData>${rowsXml}</sheetData></worksheet>`;
}

export function buildXlsxBytes(
  sheetName: string,
  rows: CellValue[][],
  headerRowIndexes: number[] = []
): Uint8Array {
  const safeName = escapeXml(sanitizeSheetName(sheetName));
  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    "</Types>";

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>";

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${safeName}" sheetId="1" r:id="rId1"/></sheets>` +
    "</workbook>";

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    "</Relationships>";

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><name val="Calibri"/></font>' +
    "</fonts>" +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFEEF2F6"/><bgColor indexed="64"/></patternFill></fill>' +
    "</fills>" +
    '<borders count="2">' +
    "<border><left/><right/><top/><bottom/><diagonal/></border>" +
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>' +
    "</borders>" +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +
    "</cellXfs>" +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    "</styleSheet>";

  return buildZip([
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rootRels },
    { name: "xl/workbook.xml", content: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", content: workbookRels },
    { name: "xl/styles.xml", content: stylesXml },
    {
      name: "xl/worksheets/sheet1.xml",
      content: buildWorksheetXml(rows, headerRowIndexes),
    },
  ]);
}

interface ZipEntry {
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

function findEocdOffset(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let offset = bytes.length - 22; offset >= minOffset; offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      return offset;
    }
  }
  return -1;
}

function parseZipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset < 0) {
    throw new Error("Tệp không phải định dạng Excel (.xlsx) hợp lệ");
  }
  const entryCount = view.getUint16(eocdOffset + 10, true);
  let cursor = view.getUint32(eocdOffset + 16, true);
  const entries = new Map<string, ZipEntry>();

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50) {
      break;
    }
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);
    const name = UTF8_DECODER.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLen)
    );
    entries.set(name.replace(/^\/+/, ""), {
      method,
      compressedSize,
      localHeaderOffset,
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

async function readZipEntryText(
  bytes: Uint8Array,
  entries: Map<string, ZipEntry>,
  targetName: string
): Promise<string | null> {
  const normalized = targetName.replace(/^\/+/, "");
  const entry = entries.get(normalized);
  if (!entry) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerOffset = entry.localHeaderOffset;
  if (
    headerOffset + 30 > bytes.length ||
    view.getUint32(headerOffset, true) !== 0x04034b50
  ) {
    throw new Error("Tệp Excel (.xlsx) bị hỏng ở phần nén ZIP");
  }
  const nameLen = view.getUint16(headerOffset + 26, true);
  const extraLen = view.getUint16(headerOffset + 28, true);
  const dataStart = headerOffset + 30 + nameLen + extraLen;
  const compressed = bytes.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) {
    return UTF8_DECODER.decode(compressed);
  }
  if (entry.method === 8) {
    const stream = new Blob([compressed.slice()])
      .stream()
      .pipeThrough(new DecompressionStream("deflate-raw"));
    const inflated = await new Response(stream).arrayBuffer();
    return UTF8_DECODER.decode(inflated);
  }
  throw new Error(`Phương thức nén ZIP (${entry.method}) trong tệp Excel chưa được hỗ trợ`);
}

function readAttr(attrs: string, name: string): string | null {
  const pattern = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
  const match = pattern.exec(attrs);
  return match ? unescapeXml(match[1] ?? match[2] ?? "") : null;
}

function extractTextRuns(xmlFragment: string): string {
  const withoutPhonetic = xmlFragment.replace(/<rPh[\s\S]*?<\/rPh>/g, "");
  let combined = "";
  const pattern = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(withoutPhonetic)) !== null) {
    combined += unescapeXml(match[1]);
  }
  return combined;
}

function parseSharedStrings(xml: string | null): string[] {
  if (!xml) return [];
  const items: string[] = [];
  const siPattern = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let match: RegExpExecArray | null;
  while ((match = siPattern.exec(xml)) !== null) {
    items.push(extractTextRuns(match[1]));
  }
  return items;
}

function resolveFirstSheetPath(
  workbookXml: string | null,
  relsXml: string | null
): string {
  if (workbookXml && relsXml) {
    const sheetMatch = /<sheet\b([^>]*)\/?>/.exec(workbookXml);
    const relId = sheetMatch ? readAttr(sheetMatch[1], "r:id") : null;
    if (relId) {
      const relPattern = /<Relationship\b([^>]*)\/?>/g;
      let match: RegExpExecArray | null;
      while ((match = relPattern.exec(relsXml)) !== null) {
        if (readAttr(match[1], "Id") === relId) {
          const target = readAttr(match[1], "Target");
          if (target) {
            if (target.startsWith("/")) return target.slice(1);
            return target.startsWith("xl/") ? target : `xl/${target}`;
          }
        }
      }
    }
  }
  return "xl/worksheets/sheet1.xml";
}

function parseCellValue(
  type: string | null,
  body: string,
  sharedStrings: string[]
): CellValue {
  if (type === "inlineStr") {
    const isMatch = /<is(?:\s[^>]*)?>([\s\S]*?)<\/is>/.exec(body);
    return isMatch ? extractTextRuns(isMatch[1]) : "";
  }
  const valueMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
  if (!valueMatch) return null;
  const raw = unescapeXml(valueMatch[1]);
  if (type === "s") {
    const index = Number.parseInt(raw, 10);
    return Number.isInteger(index) ? (sharedStrings[index] ?? "") : raw;
  }
  if (type === "str" || type === "e") return raw;
  if (type === "b") return raw === "1";
  const numeric = Number(raw);
  return raw.trim() !== "" && Number.isFinite(numeric) ? numeric : raw;
}

function parseWorksheetRows(
  xml: string,
  sharedStrings: string[]
): CellValue[][] {
  const rows: CellValue[][] = [];
  const rowPattern = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowPattern.exec(xml)) !== null) {
    const rowAttrs = rowMatch[1];
    const rowBody = rowMatch[2];
    const rowNumRaw = readAttr(rowAttrs, "r");
    const rowIndex = rowNumRaw ? Number.parseInt(rowNumRaw, 10) - 1 : rows.length;
    if (!Number.isInteger(rowIndex) || rowIndex < 0) continue;
    const row: CellValue[] = [];
    const cellPattern = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    let fallbackCol = 0;
    while ((cellMatch = cellPattern.exec(rowBody)) !== null) {
      const attrs = cellMatch[1];
      const body = cellMatch[2] ?? "";
      const ref = readAttr(attrs, "r");
      const colIndex = (ref ? columnIndexFromRef(ref) : null) ?? fallbackCol;
      const type = readAttr(attrs, "t");
      while (row.length < colIndex) row.push(null);
      row[colIndex] = parseCellValue(type, body, sharedStrings);
      fallbackCol = colIndex + 1;
    }
    while (rows.length < rowIndex) rows.push([]);
    rows[rowIndex] = row;
  }
  return rows;
}

export async function readXlsxRows(buffer: ArrayBuffer): Promise<CellValue[][]> {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 4) {
    throw new Error("Tệp Excel trống hoặc bị hỏng");
  }
  if (
    bytes[0] === 0xd0 &&
    bytes[1] === 0xcf &&
    bytes[2] === 0x11 &&
    bytes[3] === 0xe0
  ) {
    throw new Error(
      "Tệp định dạng .xls cũ chưa được hỗ trợ. Vui lòng lưu lại dưới dạng .xlsx trong Excel."
    );
  }
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("Tệp không phải định dạng Excel (.xlsx) hợp lệ");
  }

  const entries = parseZipEntries(bytes);
  const workbookXml = await readZipEntryText(bytes, entries, "xl/workbook.xml");
  const relsXml = await readZipEntryText(
    bytes,
    entries,
    "xl/_rels/workbook.xml.rels"
  );
  let sheetPath = resolveFirstSheetPath(workbookXml, relsXml);
  if (!entries.has(sheetPath)) {
    const firstFound = [...entries.keys()].find((name) =>
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(name)
    );
    if (!firstFound) {
      throw new Error("Không tìm thấy trang tính nào trong tệp Excel");
    }
    sheetPath = firstFound;
  }

  const sharedStringsXml = await readZipEntryText(
    bytes,
    entries,
    "xl/sharedStrings.xml"
  );
  const sheetXml = await readZipEntryText(bytes, entries, sheetPath);
  if (!sheetXml) {
    throw new Error("Không đọc được nội dung trang tính trong tệp Excel");
  }
  return parseWorksheetRows(sheetXml, parseSharedStrings(sharedStringsXml));
}
