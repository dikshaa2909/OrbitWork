import { z } from "zod";
import { optionalImageFieldSchema } from "@/lib/upload";

export const createWorkspaceSchema = z.object({
  name: z.string().trim().min(1, "Required"),
  type: z.enum(["STARTUP", "COLLEGE"]).default("STARTUP"),
  batchName: z.string().trim().optional(),
  academicYear: z.string().trim().optional(),
  image: optionalImageFieldSchema,
});

export const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(1, "Must be 1 or more characters").optional(),
  type: z.enum(["STARTUP", "COLLEGE"]).optional(),
  image: optionalImageFieldSchema,
});
