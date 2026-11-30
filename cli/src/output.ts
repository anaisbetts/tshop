const BYTES_PER_KIB = 1024;
const SIZE_UNITS = ["B", "KiB", "MiB", "GiB"] as const;

export interface OutputWriter {
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  json: boolean;
}

export function printResult<T>(
  output: OutputWriter,
  data: T,
  formatHuman: (value: T) => string | Array<string>,
): void {
  if (output.json) {
    output.stdout(JSON.stringify(data, null, 2));
    return;
  }
  const formatted = formatHuman(data);
  if (Array.isArray(formatted)) {
    for (const line of formatted) {
      output.stdout(line);
    }
    return;
  }
  if (formatted.length > 0) {
    output.stdout(formatted);
  }
}

export function formatTable(
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): Array<string> {
  if (rows.length === 0) {
    return [];
  }

  const widths = headers.map((header) => header.length);
  for (const row of rows) {
    for (let i = 0; i < headers.length; i++) {
      const cell = row[i] ?? "";
      if (cell.length > widths[i]) {
        widths[i] = cell.length;
      }
    }
  }

  const formatRow = (cells: ReadonlyArray<string>): string =>
    headers
      .map((_, index) => {
        const cell = cells[index] ?? "";
        return index === headers.length - 1 ? cell : cell.padEnd(widths[index]);
      })
      .join("  ");

  const separator = widths.map((width) => "-".repeat(width)).join("  ");
  return [formatRow(headers), separator, ...rows.map(formatRow)];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return `${bytes} B`;
  }
  let value = bytes;
  let unitIndex = 0;
  while (value >= BYTES_PER_KIB && unitIndex < SIZE_UNITS.length - 1) {
    value /= BYTES_PER_KIB;
    unitIndex++;
  }
  if (unitIndex === 0) {
    return `${Math.round(value)} ${SIZE_UNITS[unitIndex]}`;
  }
  return `${value.toFixed(1)} ${SIZE_UNITS[unitIndex]}`;
}
