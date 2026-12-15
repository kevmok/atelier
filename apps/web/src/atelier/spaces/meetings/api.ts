import { QueueRequestError, request } from "../../queue/api";
import { readMeetingList, type SpaceMeeting } from "./meetings.logic";

export async function fetchSpaceMeetings(spaceId: string): Promise<ReadonlyArray<SpaceMeeting>> {
  const meetings = readMeetingList(
    await request(`/spaces/${encodeURIComponent(spaceId)}/meetings`),
  );
  if (meetings === null) {
    throw new QueueRequestError({
      reachable: true,
      status: null,
      detail: "The queue sent back an unreadable meeting list.",
    });
  }
  return meetings;
}
