import { SpaceMeetings } from "./meetings/SpaceMeetings";

export interface SpaceMeetingsTabProps {
  /** Queue server Space id; meetings come from GET /spaces/:id/meetings. */
  readonly spaceId: string;
}

export function SpaceMeetingsTab(props: SpaceMeetingsTabProps) {
  return <SpaceMeetings spaceId={props.spaceId} />;
}
