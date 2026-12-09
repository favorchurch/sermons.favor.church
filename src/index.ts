// Cloudflare D1/R2 bindings and public vars are generated from Wrangler config
// with `wrangler types` before tsc. Secrets are read at runtime, never in git.
import { handleRequest } from './auth/app.ts';
import { queueNoteJob, sweepNoteJobs } from './jobs/note-jobs.ts';
import { noteJobs } from './sources/note-jobs.ts';

// Note creates hand their job to the table; the cron trigger below runs it.
noteJobs.enqueue = queueNoteJob;

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handleRequest(request, env);
  },
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(sweepNoteJobs(env));
  }
} satisfies ExportedHandler<Env>;
