import { lazy, Suspense } from "react";
import { create } from "zustand";

const LazyCaptureDialog = lazy(() =>
  import("./CaptureDialog").then((module) => ({ default: module.CaptureDialog })),
);

interface CaptureRequest {
  /** Each request mounts a fresh dialog. */
  readonly id: number;
  readonly text: string;
  readonly spaceId: string | null;
}

const useCaptureRequest = create<{
  readonly request: CaptureRequest | null;
  readonly open: boolean;
}>()(() => ({ request: null, open: false }));

let nextRequestId = 0;

/** Opens quick capture from anywhere (the command palette's "Capture task"). */
export function openCapture(input: { readonly text?: string; readonly spaceId?: string } = {}) {
  nextRequestId += 1;
  useCaptureRequest.setState({
    request: { id: nextRequestId, text: input.text ?? "", spaceId: input.spaceId ?? null },
    open: true,
  });
}

/** Hosted once beside the command palette; loads the dialog the first time it opens. */
export function CaptureDialogHost() {
  const request = useCaptureRequest((state) => state.request);
  const open = useCaptureRequest((state) => state.open);
  if (request === null) return null;
  return (
    <Suspense fallback={null}>
      <LazyCaptureDialog
        key={request.id}
        open={open}
        onOpenChange={(next) => useCaptureRequest.setState({ open: next })}
        onClosed={() =>
          useCaptureRequest.setState((state) =>
            state.request?.id === request.id && !state.open ? { request: null } : state,
          )
        }
        initialText={request.text}
        initialSpaceId={request.spaceId}
      />
    </Suspense>
  );
}
