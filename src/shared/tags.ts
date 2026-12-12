// Hashtag extraction shared by the search index and the metadata
// dialog, so the tags the dialog offers for removal are exactly the
// tags the index lists. A hashtag is a # at the start of the text or
// after whitespace, followed by letters, numbers, underscores,
// dashes, or slashes; tags are stored lowercased, sorted, and unique.

export function extractHashtags(text: string): string[] {
  const tags = new Set<string>();
  for (const match of text.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu)) {
    tags.add(match[1].toLowerCase());
  }
  return [...tags].sort();
}
