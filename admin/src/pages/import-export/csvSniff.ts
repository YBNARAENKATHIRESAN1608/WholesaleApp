export type Delimiter = "comma" | "semicolon" | "tab";

/**
 * Which separator a CSV's first line uses. Excel in many regions saves "CSV" with semicolons, and a
 * tab-separated file is also common. A line with a comma is taken as a normal CSV, and a line with
 * none of them is left for the server's header check to explain.
 */
export function sniffDelimiter(firstLine: string): Delimiter {
  if (firstLine.includes(",")) return "comma";
  if (firstLine.includes(";")) return "semicolon";
  if (firstLine.includes("\t")) return "tab";
  return "comma";
}

/** Reading more than this to find the first line would be wasted work. */
const SNIFF_BYTES = 64 * 1024;

/** The first line of the file (at most the first 64 KB is read), without a byte order mark. */
export async function readFirstLine(file: Blob): Promise<string> {
  const text = await file.slice(0, SNIFF_BYTES).text();
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const end = withoutBom.search(/[\r\n]/);
  return end === -1 ? withoutBom : withoutBom.slice(0, end);
}
