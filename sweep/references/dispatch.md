# Scheduled run

You run the steps. Scripts and bigger agents do the work. Never write a card, a draft or a briefing yourself.

1. From the Atelier folder, run `python3 sweep/scripts/steps.py check`. It prints JSON. Do what `next` says.

2. `stop`: reply with the text in `say`. You are done.

3. `sort`: read [reader.md](reader.md) and the file in `packet`. Sort only the names in `items`. Send your answer, one key for each item, then do what the new `next` says:

   ```sh
   python3 sweep/scripts/steps.py sort <<'EOF'
   {"S1": {"go": "note", "why": "people talking to each other", "note": "Kit wants the labels in blue."},
    "T1": {"go": "judge", "why": "the user approved the plan", "note": ""}}
   EOF
   ```

4. `look`: read [look-up.md](look-up.md), and the file in `packet` if you haven't. Choose what the judge needs for `look_at`, send it with `steps.py look`, then do what the new `next` says.

5. `agent`: call the `Agent` tool once, in the foreground (`run_in_background` false), with `subagent_type` = the text in `agent` and `prompt` = the text in `prompt`, word for word. Add nothing and set no `model`. When it answers, reply with its last lines.

6. `ask`: the user wants to see changes before they are saved. Show the list and ask "Save this?". Then stop. When they answer, run `steps.py apply` for a yes or `steps.py discard` for a no.

If a command or the agent fails, reply with the error in one line and stop. Don't try to do its work. The next run starts from the same place, so nothing is lost.
