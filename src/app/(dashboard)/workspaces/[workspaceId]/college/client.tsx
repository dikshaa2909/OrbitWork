"use client";

import React, { useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useWorkspaceId } from "@/features/workspaces/hooks/use-workspace-id";
import { useWorkspaceContext } from "@/hooks/use-workspace-context";
import { BatchesView } from "@/features/college/components/batches-view";
import { DashboardSkeleton } from "@/features/workspaces/components/dashboard-skeleton";

export const CollegeClient = () => {
  const workspaceId = useWorkspaceId();
  const router = useRouter();
  const { isStudent, isTeamLead, isHod, isGuide, isReady } = useWorkspaceContext({ workspaceId });

  const isAnyStudent = (isStudent || isTeamLead) && !isHod && !isGuide;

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
