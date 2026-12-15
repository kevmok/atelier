# Put a meeting on Home

Enable `meetings` in your profile. Run `node atelier.mjs prompt meetings`, review the text, and give it to Desk with an agenda. For example,

> Tomorrow from 10 to 10:30 in my time zone we’re reviewing two signup flows. We need to pick one for the pilot. What should I ask? Show me what you’d add to Home first.

If you have approved a calendar tool, Desk can also use upcoming and in-progress meetings. With no connected calendar, give the title, time zone, start, end, and decision to make. If the time is ambiguous, Desk should ask.

## How the agent updates Home

1. Use `get_home_brief` on the verified `atelier-portable` MCP server. Check `list_decisions` for work that directly relates to the meeting.
2. Show the proposed meetings and any removals. Include one objective and two or three questions per meeting. Keep private events, raw invites, transcripts, access codes, and call links out.
3. After approval, recheck the current list. If it has changed, reconcile and confirm any new removals. Call `update_home_brief` with the complete approved `meetings` list. Omitted sections stay untouched. An empty list clears the section.
4. Verify the result with `get_home_brief`. Home refreshes from the local queue. Do not write briefing files into a work project.

This example shows the arguments for a single meeting in an otherwise empty list. Replace the sample dates and offset with the actual times.

```json
{
  "meetings": [
    {
      "title": "Signup pilot",
      "start": "2030-04-08T10:00:00+02:00",
      "end": "2030-04-08T10:30:00+02:00",
      "prep": "Choose a signup flow for the pilot.",
      "talkingPoints": [
        "Which step caused the most dropouts in testing?",
        "What result would make us switch to the other flow?"
      ]
    }
  ]
}
```

Include `cardIds` only for matching queue cards. For a calendar outage, keep existing meetings and report `calendarUnavailable` as true. Send false when the calendar recovers. A meeting needs an end time to stay visible while in progress.

In **Home → Meeting prep**, choose a meeting to see its questions and take notes. **Hide from prep** hides that occurrence. It doesn't cancel the event. **Discuss in T3** opens an editable draft. Remove any notes you want to keep private before starting the thread.
