/* Editing pubspec.yaml through the yaml library's document model, which keeps
   comments and formatting. Pure, so it can be unit tested. */
import { isMap, isSeq, parseDocument, type Document } from "yaml";

export function editYaml(text: string, change: (doc: Document) => void): string {
  const doc = parseDocument(text);
  if (doc.errors.length) {
    throw new Error(`pubspec.yaml can't be read: ${doc.errors[0].message}`);
  }
  change(doc);
  return doc.toString({ lineWidth: 0 });
}

/** Adds entries to flutter: assets:, skipping ones already there. */
export function addAssetEntries(text: string, entries: string[]): string {
  return editYaml(text, (doc) => {
    const existing = doc.getIn(["flutter", "assets"]);
    if (isSeq(existing)) {
      const have = new Set(existing.items.map((item) => String((item as { value?: unknown }).value ?? item)));
      for (const entry of entries) {
        if (!have.has(entry)) {
          existing.add(doc.createNode(entry));
        }
      }
    } else if (!isMap(doc.get("flutter"))) {
      doc.set("flutter", doc.createNode({ assets: entries }));
    } else {
      doc.setIn(["flutter", "assets"], doc.createNode(entries));
    }
  });
}
