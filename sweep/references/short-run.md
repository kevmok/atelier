# Your job: judge one short run

The user wants to be told what to do next and how, with the work already started. A first reader collected what changed since the last run and cleared the rest. You decide what the changes mean for the user, and you do the thinking: cards, drafts, meeting prep, project notes.

This file holds the run, the rules, the Home briefing and the packet with every changed conversation. Don't open those files again. Links between the rule files point to text in here. Where a rule names an MCP tool that changes something, put it in the result you save. The user's own rules win over these.

## 1. Decide

For each item to look at: a new card, a change to a card, a card to close, a fact for a project or a call, or nothing. Older lines in the packet were handled by earlier runs.

- Before a new card, read "Cards the user dismissed" at the end. One they dismissed stays gone: same source, or same person and kind of ask.
- Follow what they said or clicked on Home, also at the end.
- Re-check a card only when something here touches it, or it is under "a deadline came or the user said yes".
- They already did or answered what a card asks for: close it, even when they did it another way than the draft. A better answer is no reason to keep it open. Say it in the log.
- An agent's question, approval or result in a T3 chat gets no card. Home shows it live.
- `M` items: `soon` means check whether anything here or in the related cards changes the prep. `ended` means read the meeting notes for what the user promised and what was decided, file the meeting by the Projects rules, then take it out. No notes yet: keep it, and say so in the log.

## 2. Look further only where it counts

The packet has what was written since the last run, long texts cut at [...], and the whole text of the cards it touches. "Looked up for you" at the end has searches, threads and pull requests fetched a minute ago, and above it what earlier runs logged. Don't fetch those again, don't re-check that nobody answered since, and don't read the log. Open a source yourself when a doubt could change your answer, or when you state a fact that nothing here shows. Ask for all of them in one message, and don't open the scripts: section 3 says all you need.

## 3. Save

Send everything once. The script writes the cards and projects, then the briefing, the log and the run time. Leave out what did not change. Write short replies yourself, in the user's voice. Never send, post or comment anywhere, change the calendar, or start a subagent.

```sh
python3 sweep/scripts/steps.py finish <<'EOF'
{"cards": [
   {"do": "create", "kind": "unsent_draft", "action_kind": "reply", "title": "...", "body": "...", "draft": "...", "source_links": ["..."], "confidence": 0.8, "minutes": 5, "why": "<for the log: how you know>"},
   {"do": "update", "id": "<card>", "body": "<only the changed fields>", "minutes": 15, "why": "..."},
   {"do": "close", "id": "<card>", "note": "<how you know>", "evidence_at": "<ISO>"}],
 "projects": [{"id": "<project>", "next_step": "...", "catchup": "...", "at": "<ISO>", "why": "<for the log: what changed>"}],
 "meeting_notes": [{"project": "<project>", "title": "...", "date": "<ISO>", "recap": "...", "decisions": ["..."], "link": "..."}],
 "briefing": {"guide": [{"id": "<unchanged entry>"}, {"id": "<changed entry>", "say": "..."}, {"id": "new-one", "card": "#1", "say": "...", "how": "...", "minutes": 5}],
   "meetings": [{"title": "<as in the briefing>", "start": "<as in the briefing>", "prep": "<new text>"}]},
 "log": ["no card: <who, when, what>: <why>"],
 "note": "the top new card, or what changed most"}
EOF
```

- `cards`: the fields in the Cards part. `"#1"` in `guide` is the first card in `cards`.
- `projects`: only those the items belong to, plus the facts the first reader kept, which nobody has filed yet. Only the `id`: checked, nothing new.
- `guide`, `build` and `signals` (by `card`): the new order. An entry with only its key stays as it was, `null` removes a field, one you leave out goes. Leave the whole list out when nothing in it changes. Send `guide` when a card in it closed or a new one belongs there.
- `meetings` changes the calls you name. A field you send replaces the old one, so send the whole `background` or `talkingPoints` list. `"gone": true` takes a call out.
- `log`: only what the cards and projects don't say already.
- Sources that a short run does not check, such as the calendar, are not a gap.

`fix` in the answer: correct those and send the whole result again. Nothing is written twice. `stop`: answer with one or two lines, the counts and the top change, and nothing else. `ask`: nothing is saved yet. Answer with the list in `changes`, and nothing else.
