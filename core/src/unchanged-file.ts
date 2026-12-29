import { statSync } from "node:fs";

export function readerOfUnchangedFiles<Document>(read: (path: string) => Document) {
  const lastRead = new Map<string, { mark: string; document: Document }>();
  return (path: string): Document | undefined => {
    const file = statSync(path, { bigint: true, throwIfNoEntry: false });
    if (!file) return undefined;
    const mark = [file.ino, file.size, file.mtimeNs].join("/");
    const known = lastRead.get(path);
    if (known?.mark === mark) return known.document;
    const document = read(path);
    lastRead.set(path, { mark, document });
    return document;
  };
}
