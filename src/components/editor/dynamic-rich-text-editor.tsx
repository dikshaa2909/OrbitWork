"use client";

import dynamic from "next/dynamic";

export const DynamicRichTextEditor = dynamic(
  () =>
    import("@/components/editor/rich-text-editor").then(
      (mod) => mod.RichTextEditor
    ),
  {
    ssr: false,
    loading: () => (
      <div className="h-28 w-full bg-muted/20 border rounded-md animate-pulse p-4 text-xs text-muted-foreground flex items-center justify-center">
        Loading editor...
      </div>
    ),
  }
);
