// Whether an agent's last message leaves the next move with the user. T3 only knows when an agent
// used its ask tool; one that ends its turn with a typed question looks finished there. These rules
// read the message's closing lines, so they run the moment a turn ends and cost nothing.

/** What an agent's last message asks, and how many questions it closes with. */
export interface ClosingAsk {
  readonly text: string;
  readonly count: number;
}

/** How far from the end a question still counts as the message's closing. */
const CLOSING_CHARS = 700;
/** Questions this close together are one list; the card shows its first. */
const CLUSTER_GAP_CHARS = 600;

/** The agent holds its work for an answer without a question mark. */
const HOLDS = [
  /\btell me (?:which|what you|once|when|if i (?:can|should)|whether|where|the)\b/i,
  /\blet me know (?:which|once|when|if i (?:can|should)|whether|what you)\b/i,
  /\b(?:once|until|after) you(?:'ve| have)? (?:ok|okay|approve|pick|choose|confirm|decide|answer|say)\b/i,
  /\bneeds? your (?:ok|okay|approval|go-ahead|answer|decision|call)\b/i,
  /\b(?:waiting|blocked) on your?\b/i,
  /\byour go-ahead\b/i,
  /\breply (?:ok|okay|yes|["“'])/i,
  /\bdrop (?:that|the) \w+ if you'd rather\b/i,
];
/** An offer to redo or extend finished work is not a wait. */
const OPTIONAL = /^(?:if|and if|or if) (?:you|that|it|any|she|he|they)\b/i;

/** The message without the parts that quote someone else: code, drafts, tables and link targets. */
function ownWords(message: string): string {
  return message
    .replace(/```[\s\S]*?(?:```|$)/g, "\n")
    .replace(/^[ \t]*>.*$/gm, "")
    .replace(/^[ \t]*\|.*$/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/["“][^"”\n]*\?["”]/g, "")
    .replace(/(^|\s)\*[^*\n]+\?\*(?=\s|$)/g, "$1")
    .replace(/[*`]+/g, "")
    .replace(/^[ \t]*#+[ \t]+.*$/gm, "");
}

interface Sentence {
  readonly text: string;
  readonly start: number;
  /** Where its line starts: a list item with a follow-up question is still one thing to answer. */
  readonly line: number;
}

function sentences(text: string): Sentence[] {
  const found: Sentence[] = [];
  for (const line of text.matchAll(/[^\n]+/g)) {
    // A list marker is not part of the question. "1." would also end a sentence.
    const marker = /^\s*(?:[-•]|\d+[.)])\s+/.exec(line[0])?.[0].length ?? 0;
    for (const part of line[0]
      .slice(marker)
      .matchAll(/.+?(?:(?:[?!]+|(?<!\b\d{1,2})\.)(?=\s|\)|$)|$)/g)) {
      const value = part[0].trim();
      if (value)
        found.push({ text: value, start: line.index + marker + part.index, line: line.index });
    }
  }
  return found;
}

const isQuestion = (sentence: Sentence) => sentence.text.endsWith("?");

export function readClosingAsk(message: string): ClosingAsk | null {
  const text = ownWords(message).trimEnd();
  const all = sentences(text);
  const closing = all.filter((entry) => entry.start >= text.length - CLOSING_CHARS);
  const last = closing.findLast(isQuestion);
  if (last) {
    const questions = all.filter(isQuestion);
    let first = questions.indexOf(last);
    while (
      first > 0 &&
      questions[first]!.start - questions[first - 1]!.start <= CLUSTER_GAP_CHARS
    ) {
      first -= 1;
    }
    const cluster = questions.slice(first, questions.indexOf(last) + 1);
    return { text: cluster[0]!.text, count: new Set(cluster.map((entry) => entry.line)).size };
  }
  const hold = closing.find(
    (entry) => !OPTIONAL.test(entry.text) && HOLDS.some((rule) => rule.test(entry.text)),
  );
  return hold ? { text: hold.text, count: 1 } : null;
}
