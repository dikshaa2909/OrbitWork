import { z } from "zod";
import { optionalImageFieldSchema } from "@/lib/upload";

export const createProjectSchema = z.object({
  name: z.string().trim().min(1, "Required"),
  image: optionalImageFieldSchema,
  workspaceId: z.string(),
});

export const updateProjectSchema = z.object({
  name: z.string().trim().min(1, "Minimum 1 character required").optional(),
  image: optionalImageFieldSchema,
});
