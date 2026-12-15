import { describe, expect, it } from "vite-plus/test";

import {
  formatMeetingDate,
  meetingDecision,
  meetingLinkHost,
  readMeetingList,
  sortMeetingsNewestFirst,
  type SpaceMeeting,
} from "./meetings.logic";

// Thursday 2026-12-10, 12:00 Central (CST, UTC-6).
const NOW = Date.parse("2026-12-10T18:00:00.000Z");

const meeting = (id: number, date: string, title = `Meeting ${id}`): SpaceMeeting => ({
  id,
  title,
  date,
  recap: null,
  decisions: [],
  link: null,
});

describe("formatMeetingDate", () => {
  it("shows an instant in Central time, whatever offset it came with", () => {
    expect(formatMeetingDate("2026-12-10T20:30:00Z", NOW, "en-US")).toBe(
      "Thu, Dec 10, 2:30 PM CST",
    );
    // 03:00 UTC on the 11th is still the evening of the 10th in Chicago.
    expect(formatMeetingDate("2026-12-11T03:00:00Z", NOW, "en-US")).toBe(
      "Thu, Dec 10, 9:00 PM CST",
    );
    expect(formatMeetingDate("2026-12-10T09:00:00-08:00", NOW, "en-US")).toBe(
      "Thu, Dec 10, 11:00 AM CST",
    );
  });

  it("follows daylight saving time", () => {
    expect(formatMeetingDate("2026-07-14T15:00:00Z", NOW, "en-US")).toBe(
      "Tue, Jul 14, 10:00 AM CDT",
    );
  });

  it("reads a datetime without an offset as Central wall time, like the queue", () => {
    expect(formatMeetingDate("2026-12-09T14:00", NOW, "en-US")).toBe("Wed, Dec 9, 2:00 PM CST");
  });

  it("keeps a date-only meeting on its day, with no time", () => {
    expect(formatMeetingDate("2026-12-08", NOW, "en-US")).toBe("Tue, Dec 8");
  });

  it("adds the year only for another year", () => {
    expect(formatMeetingDate("2025-12-30", NOW, "en-US")).toBe("Tue, Dec 30, 2025");
    expect(formatMeetingDate("2025-12-30T22:00:00Z", NOW, "en-US")).toBe(
      "Tue, Dec 30, 2025, 4:00 PM CST",
    );
  });

  it("returns an unreadable date as written", () => {
    expect(formatMeetingDate("next Tuesday", NOW, "en-US")).toBe("next Tuesday");
  });
});

describe("sortMeetingsNewestFirst", () => {
  it("orders by when the meeting happened, not by the date string", () => {
    const sorted = sortMeetingsNewestFirst([
      meeting(1, "2026-12-08"),
      meeting(2, "2026-12-10T15:00:00Z"),
      meeting(3, "2026-12-09T16:00"),
      meeting(4, "garbled"),
      meeting(5, "2026-12-10T21:00:00Z"),
    ]);
    expect(sorted.map((entry) => entry.id)).toEqual([5, 2, 3, 1, 4]);
  });

  it("puts the one stored last first on a tie", () => {
    expect(
      sortMeetingsNewestFirst([meeting(7, "2026-12-10"), meeting(9, "2026-12-10")]).map(
        (entry) => entry.id,
      ),
    ).toEqual([9, 7]);
  });
});

describe("readMeetingList", () => {
  it("reads the queue's response and drops rows it cannot use", () => {
    expect(
      readMeetingList({
        meetings: [
          {
            id: 1,
            space_id: "atlas",
            title: "Dashboard feedback",
            date: "2026-12-09",
            recap: "  ",
            decisions: ["Ship it", 3, ""],
            link: "https://notes.example.invalid/shared/abc",
            created_at: "2026-12-09T20:00:00Z",
            updated_at: "2026-12-09T20:00:00Z",
          },
          { id: "2", title: "bad id", date: "2026-12-09" },
        ],
      }),
    ).toEqual([
      {
        id: 1,
        title: "Dashboard feedback",
        date: "2026-12-09",
        recap: null,
        decisions: ["Ship it"],
        link: "https://notes.example.invalid/shared/abc",
      },
    ]);
    expect(readMeetingList({ error: "nope" })).toBeNull();
    expect(readMeetingList(null)).toBeNull();
  });
});

describe("meetingLinkHost", () => {
  it("names the site of an http link and refuses other schemes", () => {
    expect(meetingLinkHost("https://www.docs.example.invalid/x")).toBe("docs.example.invalid");
    expect(meetingLinkHost("javascript:alert(1)")).toBeNull();
    expect(meetingLinkHost("not a url")).toBeNull();
  });
});

describe("meetingDecision", () => {
  it("reads an owner before a colon", () => {
    expect(meetingDecision("Taylor: send the traffic CSV by Friday")).toEqual({
      person: "Taylor",
      text: "send the traffic CSV by Friday",
    });
    expect(meetingDecision("Maya Reed: share the mobile export")).toEqual({
      person: "Maya Reed",
      text: "share the mobile export",
    });
  });

  it("reads an owner in trailing parentheses or after a dash", () => {
    expect(meetingDecision("Send the web report to Maya (Alex)")).toEqual({
      person: "Alex",
      text: "Send the web report to Maya",
    });
    expect(meetingDecision("Book the follow-up \u2014 Sam")).toEqual({
      person: "Sam",
      text: "Book the follow-up",
    });
  });

  it("leaves a decision with no owner as it is", () => {
    expect(meetingDecision("Keep both charts in the mobile report")).toEqual({
      person: null,
      text: "Keep both charts in the mobile report",
    });
    expect(meetingDecision("Decision: ship Friday")).toEqual({
      person: null,
      text: "Decision: ship Friday",
    });
    expect(meetingDecision("Send web report to Maya (by Friday)")).toEqual({
      person: null,
      text: "Send web report to Maya (by Friday)",
    });
  });
});
