import { Clock, Hash, PencilIcon } from "lucide-react";

import { MemberAvatar } from "@/features/members/components/member-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { snakeCaseToTitleCase } from "@/lib/utils";
import { DottedSeparator } from "@/components/dotted-separator";

import { TaskDate } from "./task-date";
import { TaskPriorityBadge, TaskTypeIcon } from "./task-badges";
import { OverviewProperty } from "./overview-property";

import { Task } from "../types";
import { useEditTaskModal } from "../hooks/use-edit-task-modal";
import { usePermissions } from "@/hooks/use-permissions";

interface TaskOverviewProps {
  task: Task;
}

export const TaskOverview = ({ task }: TaskOverviewProps) => {
  const { open } = useEditTaskModal();
  const { can } = usePermissions(task.workspaceId);
  const canEdit = can("edit_task", {
    reporterId: task.reporterId,
    assigneeId: task.assigneeId,
  });

  return (
    <div className="flex flex-col gap-y-4 col-span-1">
      <div className="bg-muted rounded-lg p-4">
        <div className="flex items-center justify-between">
          <p className="text-lg font-semibold">Overview</p>
          {canEdit && (
            <Button
              onClick={() => open(task.$id || task.id)}
              size="sm"
              variant="secondary"
            >
              <PencilIcon className="size-4 mr-2" />
              Edit
            </Button>
          )}
        </div>
        <DottedSeparator className="my-4" />
        <div className="flex flex-col gap-y-4">
          <OverviewProperty label="Issue Type">
            <div className="flex items-center text-sm font-medium">
              <TaskTypeIcon type={task.type} className="size-3.5 mr-1 shrink-0" />
              <span>{task.type || "TASK"}</span>
            </div>
          </OverviewProperty>

          <OverviewProperty label="Priority">
            <TaskPriorityBadge
              priority={task.priority}
              className="px-2.5 font-semibold"
            />
          </OverviewProperty>

          <OverviewProperty label="Assignee">
            <MemberAvatar name={task.assignee.name} className="size-6" />
            <p className="text-sm font-medium">{task.assignee.name}</p>
          </OverviewProperty>

          {task.reporter && (
            <OverviewProperty label="Reporter">
              <MemberAvatar name={task.reporter.name} className="size-6" />
              <p className="text-sm font-medium">{task.reporter.name}</p>
            </OverviewProperty>
          )}

          <OverviewProperty label="Due Date">
            <TaskDate value={task.dueDate} className="text-sm font-medium" />
          </OverviewProperty>

          <OverviewProperty label="Status">
            <Badge variant={task.status}>
              {snakeCaseToTitleCase(task.status)}
            </Badge>
          </OverviewProperty>

          {task.storyPoints !== null && task.storyPoints !== undefined && (
            <OverviewProperty label="Story Points">
              <div className="flex items-center text-sm font-medium">
                <Hash className="size-3.5 mr-1 text-muted-foreground" />
                {task.storyPoints} pts
              </div>
            </OverviewProperty>
          )}

          {task.estimatedHours !== null && task.estimatedHours !== undefined && (
            <OverviewProperty label="Est. Hours">
              <div className="flex items-center text-sm font-medium">
                <Clock className="size-3.5 mr-1 text-muted-foreground" />
                {task.estimatedHours} hrs
              </div>
            </OverviewProperty>
          )}
        </div>
      </div>
    </div>
  );
};
