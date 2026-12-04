"use client";

import { SegmentError, type SegmentErrorProps } from "@/components/feedback/SegmentError";
import { CascaDaCasa } from "@/components/branding/CascaDaCasa";

export default function RootError(props: SegmentErrorProps) {
  return (
    <CascaDaCasa>
      <SegmentError {...props} segment="root" />
    </CascaDaCasa>
  );
}
