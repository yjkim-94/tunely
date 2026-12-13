export type SortTrack = { id: string; title: string; artist: string; added: number };
export type PlayStats = Record<string, { count: number; last: number } | undefined>;
export const SORTS = ["new", "old", "title", "artist", "most", "recent"];
/** Sorts in place (like Array.sort). In a playlist (`listOrder`) the playlist's own order wins. */
export function sortTracks<T extends SortTrack>(
  list: T[],
  sort: string,
  plays: PlayStats,
  listOrder?: string[],
) {
  return list.sort((a, b) =>
    listOrder
      ? listOrder.indexOf(a.id) - listOrder.indexOf(b.id)
      : sort === "title"
        ? a.title.localeCompare(b.title, "ko")
        : sort === "old"
          ? a.added - b.added
          : sort === "artist"
            ? a.artist.localeCompare(b.artist, "ko") ||
              a.title.localeCompare(b.title, "ko")
            : sort === "most"
              ? (plays[b.id]?.count || 0) - (plays[a.id]?.count || 0) ||
                b.added - a.added
              : sort === "recent"
                ? (plays[b.id]?.last || 0) - (plays[a.id]?.last || 0) ||
                  b.added - a.added
                : b.added - a.added,
  );
}
/** 아티스트순: consecutive songs of one artist form a block; `offset` is the first song's index. */
export function artistGroups<T extends { artist: string }>(visible: T[]) {
  const groups: { artist: string; items: T[]; offset: number }[] = [];
  let offset = 0;
  for (const t of visible) {
    const g = groups[groups.length - 1];
    if (g && g.artist === t.artist) g.items.push(t);
    else groups.push({ artist: t.artist, items: [t], offset });
    offset++;
  }
  return groups;
}
