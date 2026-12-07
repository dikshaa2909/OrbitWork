import { Hono } from "hono";

import personaRoute from "./routes/persona.route";
import batchesRoute from "./routes/batches.route";
import teamsRoute from "./routes/teams.route";
import milestonesRoute from "./routes/milestones.route";
import submissionsRoute from "./routes/submissions.route";
import verificationRoute from "./routes/verification.route";
import { CollegeGuardError } from "./services/auth-guards";

const app = new Hono()
  .onError((err, c) => {
    if (err instanceof CollegeGuardError) {
      return c.json({ error: err.message }, err.status);
    }
    console.error("[college-api] Unhandled error:", err);
    return c.json(
      { error: err instanceof Error ? err.message : "Internal server error" },
      500
    );
  })
  .route("/", personaRoute)
  .route("/", batchesRoute)
  .route("/", teamsRoute)
  .route("/", milestonesRoute)
  .route("/", submissionsRoute)
  .route("/", verificationRoute);

export default app;
