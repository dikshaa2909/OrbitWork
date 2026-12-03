"use client";

import { useWorkspaceId } from "@/features/workspaces/hooks/use-workspace-id";
import { useWorkspaceContext } from "@/hooks/use-workspace-context";
import { Logo } from "./logo";
import { Projects } from "./projects";
import { Navigation } from "./navigation";
import { DottedSeparator } from "./dotted-separator";
import { WorkspaceSwitcher } from "./workspace-switcher";

export const Sidebar = () => {
  const workspaceId = useWorkspaceId();
  const { workspace, isReady, isCollege } = useWorkspaceContext({ workspaceId });

  const showProjects = isReady && Boolean(workspace) && !isCollege;

  return (
    <aside className="h-full bg-neutral-100 dark:bg-neutral-900 border-r border-border p-4 w-full">
      <div className="px-2 pt-1 pb-2">
        <Logo size="md" href="/" />
      </div>
      <DottedSeparator className="my-4" />
      <WorkspaceSwitcher />
      <DottedSeparator className="my-4" />
      <Navigation />
      {showProjects && (
        <>
          <DottedSeparator className="my-4" />
          <Projects />
        </>
      )}
    </aside>
  );
};
