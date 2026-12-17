/** The title a new election carries until someone names it (mirrors UNNAMED_ELECTION_TITLE on the server). */
export const UNNAMED_ELECTION_TITLE = 'Untitled election';

export function isUnnamed(title?: string | null): boolean {
  const t = title?.trim();
  return !t || t === UNNAMED_ELECTION_TITLE;
}
