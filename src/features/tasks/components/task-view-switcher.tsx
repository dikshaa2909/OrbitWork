"use client";

import { useCallback } from "react";
import { useQueryState } from "nuqs";
import { Loader, PlusIcon } from "lucide-react";

import { useProjectId } from "@/features/projects/hooks/use-project-id";
import { useWorkspaceId } from "@/features/workspaces/hooks/use-workspace-id";

import { Button } from "@/components/ui/button";
import { DottedSeparator } from "@/components/dotted-separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { DataFilters } from "./data-filters";

import dynamic from "next/dynamic";
import { columns } from "./columns";
import { DataTable } from "./data-table";

const DataKanban = dynamic(
  () => import("./data-kanban").then((mod) => mod.DataKanban),
  {
    ssr: false,
    loading: () => (
      <div className="w-full border rounded-lg h-[340px] flex items-center justify-center">
        <Loader className="size-5 animate-spin text-muted-foreground" />
      </div>
    ),
  }
);

const DataCalendar = dynamic(
  () => import("./data-calendar").then((mod) => mod.DataCalendar),
  {
    ssr: false,
    loading: () => (
      <div className="w-full border rounded-lg h-[340px] flex items-center justify-center">
        <Loader className="size-5 animate-spin text-muted-foreground" />
      </div>
    ),
  }
);

import { TaskStatus } from "../types";
import { useGetTasks } from "../api/use-get-tasks";
import { useTaskFilters } from "../hooks/use-task-filters";
import { useCreateTaskModal } from "../hooks/use-create-task-modal";
import { useBulkUpdateTasks } from "../api/use-bulk-update-tasks";
import { usePermissions } from "@/hooks/use-permissions";
import { useWorkspaceContext } from "@/hooks/use-workspace-context";

const SprintList = dynamic(
  () => import("@/features/sprints/components/sprint-list").then((m) => m.SprintList),
  { ssr: false }
);
import { GuardedAction } from "@/components/guarded-action";

interface TaskViewSwitcherProps {
  hideProjectFilter?: boolean;
};

export const TaskViewSwitcher = ({ hideProjectFilter }: TaskViewSwitcherProps) => {
  const [{
    status,
    assigneeId,
    projectId,
    dueDate
  }] = useTaskFilters();
  const [view, setView] = useQueryState("task-view", {
    defaultValue: "table",
  });

  const workspaceId = useWorkspaceId();
  const paramProjectId = useProjectId();
  const { open } = useCreateTaskModal();
  const { canManageSprints } = usePermissions(workspaceId);
  const { isReady, isCollege } = useWorkspaceContext({ workspaceId });

  const { mutate: bulkUpdate } = useBulkUpdateTasks();

  const { 
    data: tasks, 
    isLoading: isLoadingTasks
  } = useGetTasks({
    workspaceId,
    projectId: paramProjectId || projectId,
    assigneeId,
    status,
    dueDate,
  });

  const onKanbanChange = useCallback((
    tasks: { $id: string; status: TaskStatus; position: number }[]
  ) => {
    if (!isReady) return;
    bulkUpdate({
      json: { tasks },
    });
  }, [bulkUpdate, isReady]);

  return (
    <Tabs
      defaultValue={view}
      onValueChange={setView}
      className="flex-1 w-full border rounded-lg"
    >
      <div className="h-full flex flex-col overflow-auto p-4">
        <div className="flex flex-col gap-y-2 lg:flex-row justify-between items-center">
          <TabsList className="w-full lg:w-auto">
            <TabsTrigger
              className="h-8 w-full lg:w-auto"
              value="table"
            >
              Table
            </TabsTrigger>
            <TabsTrigger
              className="h-8 w-full lg:w-auto"
              value="kanban"
            >
              Kanban
            </TabsTrigger>
            <TabsTrigger
              className="h-8 w-full lg:w-auto"
              value="calendar"
            >
              Calendar
            </TabsTrigger>
            {isReady && !isCollege && canManageSprints && (
              <TabsTrigger
                className="h-8 w-full lg:w-auto"
                value="sprints"
              >
                Sprints
              </TabsTrigger>
            )}
          </TabsList>
          <GuardedAction permission="tasks:create">
            <Button
              onClick={open}
              size="sm"
              className="w-full lg:w-auto"
            >
              <PlusIcon className="size-4 mr-2" />
              New
            </Button>
          </GuardedAction>
        </div>
        <DottedSeparator className="my-4" />
          <DataFilters hideProjectFilter={hideProjectFilter} />
        <DottedSeparator className="my-4" />
        {isLoadingTasks ? (
          <div className="w-full border rounded-lg h-[200px] flex flex-col items-center justify-center">
            <Loader className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <>
            <TabsContent value="table" className="mt-0">
              <DataTable columns={columns} data={tasks?.documents ?? []} />
            </TabsContent>  
            <TabsContent value="kanban" className="mt-0">
              <DataKanban onChange={onKanbanChange} data={tasks?.documents ?? []} />
            </TabsContent>  
            <TabsContent value="calendar" className="mt-0 h-full pb-4">
              <DataCalendar data={tasks?.documents ?? []} />
            </TabsContent>
            {isReady && !isCollege && (
              <TabsContent value="sprints" className="mt-0">
                <SprintList projectId={paramProjectId || projectId} />
              </TabsContent>
            )}
          </>
        )}
      </div>
    </Tabs>
  );
};
