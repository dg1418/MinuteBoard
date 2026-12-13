export type ChatMessage = {
  authorId?: string;
  id: string;
  author: string;
  text: string;
  createdAt: string | null;
};

export type ChatCommand =
  | { action: 'send'; id: string; author: string; text: string }
  | { action: 'edit'; id: string; original: string; text: string }
  | { action: 'delete'; id: string; original: string };

export function parseCommand(value: unknown): ChatCommand | undefined {
  if (!value || typeof value !== 'object') return;
  const input = value as Record<string, unknown>;
  const { action, id, author, text, original } = input;
  if (typeof id !== 'string' || !id.trim() || id.length > 120) return;
  if (action === 'delete' && typeof original === 'string')
    return { action, id, original };
  if (typeof text !== 'string' || !text.trim() || text.length > 15000) return;
  if (action === 'edit' && typeof original === 'string')
    return { action, id, original, text: text.trim() };
  if (
    action === 'send' &&
    typeof author === 'string' &&
    author.trim() &&
    author.length <= 40
  ) {
    return { action, id, author: author.trim(), text: text.trim() };
  }
}
