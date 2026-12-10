/**
 * Is this a command, or a person talking?
 *
 * The owner's commands are terse: a verb, then a reference, an amount, a
 * number or nothing — `APPROVE WRHU 3000`, `PAID K3P9 500`, `RELEASE`,
 * `TAKE 0811234567`. Several of those verbs are also how sentences start:
 * "OK, you can reply to the customer", "Take over the conversation again",
 * "Hold on, I'm checking", "Got it", "Who is waiting?". Read as commands,
 * those approved an application, accepted an item category, put a release
 * on hold or marked an item as in the shop. Reading them as sentences sends
 * them to the assistant instead, which never decides anything.
 */

const FOLLOWERS = new Set([
  'it', 'him', 'her', 'them', 'the', 'a', 'an', 'over', 'on', 'up', 'off', 'that', 'this', 'these', 'those',
  'you', 'me', 'us', 'my', 'your', 'his', 'their', 'with', 'to', 'for', 'of', 'about', 'back', 'again', 'care',
  'going', 'then', 'from', 'what', 'when', 'how', 'why', 'who', 'is', 'are', 'was', 'if', 'and', 'but', 'so',
  'i', "i'll", "i'm", 'we', 'they', 'let', 'please', 'now', 'there', 'here', 'all', 'out', 'in', 'at', 'can',
  'could', 'would', 'should', 'will', 'just', 'still', 'as', 'any', 'some', 'everything', 'nothing', 'ahead',
  'away', 'well', 'thanks', 'thank', 'sure', 'fine', 'good', 'great', 'needs', 'has', 'have', 'wants', 'did',
  'does', 'do', 'else', 'one', 'customer', 'conversation', 'chat', 'reply', 'tell', 'ask', 'carry', 'continue',
]);

export function isNaturalSentence(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  // "OK, you can…", "Hold on, I'm…" — a verb with a comma after it is speech.
  if (/^[A-Za-z']+\s*[,;!]\s*\S/.test(trimmed)) return true;
  const typed = trimmed.split(/\s+/);
  if (typed.length < 2) return false;
  // `EXTEND THEN`, `APPROVE OVER 3000`: a reference typed in capitals is a
  // reference, even when its four letters happen to spell a word.
  if (/^[A-Z][A-Z2-9]{3}$/.test(typed[1]!)) return false;
  // `SAY 0811234567 hello?`, `APPROVE 3000`: a number second is a command.
  if (/^\+?\d/.test(typed[1]!)) return false;
  if (/\?\s*$/.test(trimmed)) return true;
  const words = trimmed.toLowerCase().replace(/[’]/g, "'").split(/\s+/);
  return FOLLOWERS.has(words[1]!.replace(/[^\p{L}']/gu, ''));
}
