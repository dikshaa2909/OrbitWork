import React from "react";
import { Bookmark, Bug, CheckSquare, Zap } from "lucide-react";

import { cn } from "@/lib/utils";
import { TaskPriority, TaskType } from "../types";

export const TaskTypeIcon: React.FC<{
  type?: TaskType;
  className?: string;
}> = ({ type, className = "size-4 mr-1.5 shrink-0" }) => {
  switch (type) {
    case TaskType.BUG:
      return <Bug className={cn("text-rose-500", className)} />;
    case TaskType.STORY:
      return <Bookmark className={cn("text-emerald-500", className)} />;
    case TaskType.EPIC:
      return <Zap className={cn("text-purple-500", className)} />;
    default:
      return <CheckSquare className={cn("text-blue-500", className)} />;
  }
};

export function getPriorityBadgeClass(priority?: TaskPriority): string {
  switch (priority) {
    case TaskPriority.URGENT:
      return "bg-rose-500/15 text-rose-600 border-rose-300 dark:border-rose-800";
    case TaskPriority.HIGH:
      return "bg-amber-500/15 text-amber-600 border-amber-300 dark:border-amber-800";
    case TaskPriority.MEDIUM:
      return "bg-blue-500/15 text-blue-600 border-blue-300 dark:border-blue-800";
    case TaskPriority.LOW:
      return "bg-emerald-500/15 text-emerald-600 border-emerald-300 dark:border-emerald-800";
    default:
      return "bg-slate-500/15 text-slate-600 border-slate-300 dark:border-slate-800";
  }
}

export function getPriorityLabel(priority?: TaskPriority): string {
  switch (priority) {
    case TaskPriority.URGENT:
      return "Urgent";
    case TaskPriority.HIGH:
      return "High";
    case TaskPriority.LOW:
      return "Low";
    case TaskPriority.NONE:
      return "None";
    default:
      return "Medium";
  }
}

export const TaskPriorityBadge: React.FC<{
  priority?: TaskPriority;
  className?: string;
}> = ({ priority, className }) => {
  return (
    <span
      className={cn(
        "text-xs px-2 py-0.5 rounded-full font-medium border",
        getPriorityBadgeClass(priority),
        className
      )}
    >
      {getPriorityLabel(priority)}
    </span>
  );
};

export const TaskPriorityDot: React.FC<{ priority?: TaskPriority }> = ({
  priority,
}) => {
  switch (priority) {
    case TaskPriority.URGENT:
      return <span className="size-2 rounded-full bg-rose-500" title="Urgent" />;
    case TaskPriority.HIGH:
      return <span className="size-2 rounded-full bg-amber-500" title="High" />;
    case TaskPriority.LOW:
      return <span className="size-2 rounded-full bg-emerald-500" title="Low" />;
    default:
      return <span className="size-2 rounded-full bg-blue-500" title="Medium" />;
  }
};
