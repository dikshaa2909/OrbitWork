"use client";

import { useEffect } from "react";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Bug, CheckSquare, Bookmark, Zap, Loader2 } from "lucide-react";

import { MemberAvatar } from "@/features/members/components/member-avatar";
import { ProjectAvatar } from "@/features/projects/components/project-avatar";
import { useWorkspaceId } from "@/features/workspaces/hooks/use-workspace-id";
import { useGetSprints } from "@/features/sprints/api/use-get-sprints";

import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { DatePicker } from "@/components/date-picker";
import { DottedSeparator } from "@/components/dotted-separator";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import { Task, TaskPriority, TaskStatus, TaskType } from "../types";
import { createTaskSchema } from "../schemas";
import { useCreateTask } from "../api/use-create-task";
import { useUpdateTask } from "../api/use-update-task";

interface TaskFormProps {
  mode: "create" | "edit";
  onCancel?: () => void;
  projectOptions: { id: string; name: string; imageUrl?: string }[];
  memberOptions: { id: string; name: string }[];
  isCollegeGroupMode?: boolean;
  collegeGroupTitle?: string;
  defaultProjectId?: string;
  initialValues?: Task;
}

export const TaskForm = ({
  mode,
  onCancel,
  projectOptions,
  memberOptions,
  isCollegeGroupMode = false,
  defaultProjectId,
  initialValues,
}: TaskFormProps) => {
  const workspaceId = useWorkspaceId();
  const { mutate: createTask, isPending: isCreating } = useCreateTask();
  const { mutate: updateTask, isPending: isUpdating } = useUpdateTask();
  const isPending = mode === "create" ? isCreating : isUpdating;

  const { data: sprintsData } = useGetSprints({ workspaceId });
  const sprints = sprintsData?.documents || [];

  const initialProjectId =
    initialValues?.projectId || defaultProjectId || projectOptions[0]?.id || "";

  const form = useForm<z.infer<typeof createTaskSchema>>({
    resolver: zodResolver(createTaskSchema.omit({ workspaceId: true })),
    defaultValues:
      mode === "edit" && initialValues
        ? {
            ...initialValues,
            type: initialValues.type || TaskType.TASK,
            priority: initialValues.priority || TaskPriority.MEDIUM,
            storyPoints: initialValues.storyPoints || undefined,
            estimatedHours: initialValues.estimatedHours || undefined,
            sprintId: initialValues.sprintId || undefined,
            description: initialValues.description || "",
            dueDate: initialValues.dueDate
              ? new Date(initialValues.dueDate)
              : undefined,
          }
        : {
            workspaceId,
            projectId: initialProjectId,
            type: TaskType.TASK,
            priority: TaskPriority.MEDIUM,
            status: TaskStatus.TODO,
            assigneeId: memberOptions[0]?.id || "",
            dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          },
  });

  useEffect(() => {
    if (mode === "create" && !form.getValues("assigneeId") && memberOptions[0]?.id) {
      form.setValue("assigneeId", memberOptions[0].id);
    }
  }, [mode, memberOptions, form]);

  useEffect(() => {
    if (mode === "create" && !form.getValues("projectId") && initialProjectId) {
      form.setValue("projectId", initialProjectId);
    }
  }, [mode, initialProjectId, form]);

  const onSubmit = (values: z.infer<typeof createTaskSchema>) => {
    if (mode === "edit" && initialValues) {
      updateTask(
        {
          json: values,
          param: { taskId: initialValues.$id || initialValues.id },
        },
        {
          onSuccess: () => {
            form.reset();
            onCancel?.();
          },
        }
      );
      return;
    }

    const finalProjectId = values.projectId || initialProjectId;
    createTask(
      {
        json: {
          ...values,
          workspaceId,
          projectId: finalProjectId,
          dueDate: values.dueDate
            ? values.dueDate instanceof Date
              ? values.dueDate
              : new Date(values.dueDate)
            : null,
        },
      },
      {
        onSuccess: () => {
          form.reset();
          onCancel?.();
        },
      }
    );
  };

  return (
    <Card className="w-full h-full border-none shadow-none">
      <CardHeader className="flex p-7">
        <CardTitle className="text-xl font-bold">
          {mode === "create" ? "Create a new task" : "Edit Task"}
        </CardTitle>
      </CardHeader>
      <div className="px-7">
        <DottedSeparator />
      </div>
      <CardContent className="p-7">
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)}>
            <div className="flex flex-col gap-y-4">
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Task Name</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder="Enter task summary" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="type"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Issue Type</FormLabel>
                      <Select
                        defaultValue={field.value}
                        onValueChange={field.onChange}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select type" />
                          </SelectTrigger>
                        </FormControl>
                        <FormMessage />
                        <SelectContent>
                          <SelectItem value={TaskType.TASK}>
                            <div className="flex items-center gap-x-2">
                              <CheckSquare className="size-4 text-blue-500" />
                              Task
                            </div>
                          </SelectItem>
                          <SelectItem value={TaskType.BUG}>
                            <div className="flex items-center gap-x-2">
                              <Bug className="size-4 text-rose-500" />
                              Bug
                            </div>
                          </SelectItem>
                          <SelectItem value={TaskType.STORY}>
                            <div className="flex items-center gap-x-2">
                              <Bookmark className="size-4 text-emerald-500" />
                              Story
                            </div>
                          </SelectItem>
                          <SelectItem value={TaskType.EPIC}>
                            <div className="flex items-center gap-x-2">
                              <Zap className="size-4 text-purple-500" />
                              Epic
                            </div>
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="priority"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Priority</FormLabel>
                      <Select
                        defaultValue={field.value}
                        onValueChange={field.onChange}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select priority" />
                          </SelectTrigger>
                        </FormControl>
                        <FormMessage />
                        <SelectContent>
                          <SelectItem value={TaskPriority.URGENT}>
                            <span className="text-rose-600 font-medium">🔴 Urgent</span>
                          </SelectItem>
                          <SelectItem value={TaskPriority.HIGH}>
                            <span className="text-amber-600 font-medium">🟠 High</span>
                          </SelectItem>
                          <SelectItem value={TaskPriority.MEDIUM}>
                            <span className="text-blue-600 font-medium">🔵 Medium</span>
                          </SelectItem>
                          <SelectItem value={TaskPriority.LOW}>
                            <span className="text-emerald-600 font-medium">🟢 Low</span>
                          </SelectItem>
                          <SelectItem value={TaskPriority.NONE}>
                            <span className="text-muted-foreground">⚪ None</span>
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="dueDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Due Date</FormLabel>
                      <FormControl>
                        <DatePicker {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="status"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Status</FormLabel>
                      <Select
                        defaultValue={field.value}
                        onValueChange={field.onChange}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select status" />
                          </SelectTrigger>
                        </FormControl>
                        <FormMessage />
                        <SelectContent>
                          <SelectItem value={TaskStatus.BACKLOG}>Backlog</SelectItem>
                          <SelectItem value={TaskStatus.TODO}>Todo</SelectItem>
                          <SelectItem value={TaskStatus.IN_PROGRESS}>In Progress</SelectItem>
                          <SelectItem value={TaskStatus.IN_REVIEW}>In Review</SelectItem>
                          <SelectItem value={TaskStatus.DONE}>Done</SelectItem>
                        </SelectContent>
                      </Select>
                    </FormItem>
                  )}
                />
              </div>

              <div
                className={cn(
                  "grid gap-4",
                  isCollegeGroupMode ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
                )}
              >
                <FormField
                  control={form.control}
                  name="assigneeId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Assignee</FormLabel>
                      <Select
                        defaultValue={field.value}
                        onValueChange={field.onChange}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select assignee" />
                          </SelectTrigger>
                        </FormControl>
                        <FormMessage />
                        <SelectContent>
                          {memberOptions.map((member) => (
                            <SelectItem key={member.id} value={member.id}>
                              <div className="flex items-center gap-x-2">
                                <MemberAvatar className="size-6" name={member.name} />
                                {member.name}
                              </div>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormItem>
                  )}
                />

                {!isCollegeGroupMode && (
                  <FormField
                    control={form.control}
                    name="projectId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Project</FormLabel>
                        <Select
                          defaultValue={field.value}
                          onValueChange={field.onChange}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select project" />
                            </SelectTrigger>
                          </FormControl>
                          <FormMessage />
                          <SelectContent>
                            {projectOptions.map((project) => (
                              <SelectItem key={project.id} value={project.id}>
                                <div className="flex items-center gap-x-2">
                                  <ProjectAvatar
                                    className="size-6"
                                    name={project.name}
                                    image={project.imageUrl}
                                  />
                                  {project.name}
                                </div>
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FormItem>
                    )}
                  />
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {sprints.length > 0 && (
                  <FormField
                    control={form.control}
                    name="sprintId"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Sprint</FormLabel>
                        <Select
                          defaultValue={field.value || undefined}
                          onValueChange={field.onChange}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select sprint (optional)" />
                            </SelectTrigger>
                          </FormControl>
                          <FormMessage />
                          <SelectContent>
                            {sprints.map((sprint) => (
                              <SelectItem
                                key={sprint.$id || sprint.id}
                                value={sprint.$id || sprint.id}
                              >
                                {sprint.name} ({sprint.status})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </FormItem>
                    )}
                  />
                )}

                <FormField
                  control={form.control}
                  name="storyPoints"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Story Points</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          placeholder="e.g. 3, 5, 8"
                          value={field.value ?? ""}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value === "" ? undefined : Number(e.target.value)
                            )
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="estimatedHours"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Est. Hours</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          placeholder="e.g. 4.5"
                          value={field.value ?? ""}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value === "" ? undefined : Number(e.target.value)
                            )
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Description</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        placeholder={
                          mode === "create"
                            ? "Provide details, acceptance criteria, or technical specs..."
                            : "Provide details or specifications..."
                        }
                        rows={3}
                        className="resize-none text-sm"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <DottedSeparator className="py-7" />
            <div className="flex items-center justify-between">
              <Button
                type="button"
                size="lg"
                variant="secondary"
                onClick={onCancel}
                disabled={isPending}
                className={cn(!onCancel && "invisible")}
              >
                Cancel
              </Button>
              <Button disabled={isPending} type="submit" size="lg">
                {isPending && <Loader2 className="mr-2 size-4 animate-spin" />}
                {mode === "create"
                  ? isPending
                    ? "Creating..."
                    : "Create Task"
                  : isPending
                  ? "Saving..."
                  : "Save Changes"}
              </Button>
            </div>
          </form>
        </Form>
      </CardContent>
    </Card>
  );
};
