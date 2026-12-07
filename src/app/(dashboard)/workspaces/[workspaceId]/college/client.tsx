"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import dynamic from "next/dynamic";
import { useWorkspaceId } from "@/features/workspaces/hooks/use-workspace-id";
import { useWorkspaceContext } from "@/hooks/use-workspace-context";
import { DashboardSkeleton } from "@/features/workspaces/components/dashboard-skeleton";

const BatchesView = dynamic(
  () => import("@/features/college/components/batches-view").then((m) => m.BatchesView),
  { ssr: false, loading: () => <DashboardSkeleton /> }
);

export const CollegeClient = () => {
  const workspaceId = useWorkspaceId();
  const router = useRouter();
  const {
    isStudent,
    isOfficialLead,
    isHod,
    isFacultyGuide,
    isReady,
  } = useWorkspaceContext({ workspaceId });

  const isAnyStudent = (isStudent || isOfficialLead) && !isHod && !isFacultyGuide;

  useEffect(() => {
    if (isReady && isAnyStudent) {
      toast.error("Students manage project deliverables directly from their Group Workspace.");
      router.replace(`/workspaces/${workspaceId}`);
    }
  }, [isReady, isAnyStudent, router, workspaceId]);

  if (!isReady || isAnyStudent) {
    return <DashboardSkeleton />;
  }

  return (
    <div className="w-full max-w-7xl mx-auto animate-fade-in">
      <BatchesView workspaceId={workspaceId} />
    </div>
  );
};
