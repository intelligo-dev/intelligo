import { recordAuditEvent } from "@intelligo-dev/audit";
import { withWorkspace } from "@intelligo-dev/next/route";

import { BASELINE_CAPABILITIES, mapToIntelligo } from "@/lib/ideas/build-map";
import { planFileName, planMarkdown } from "@/lib/ideas/export";
import { getIdea } from "@/lib/ideas/service";

/** GET: the idea as a PLAN.md download, for any member of its workspace. */
export const GET = withWorkspace<{ params: Promise<{ id: string }> }>(
  async (_request, { workspace, user }, { params }) => {
    const { id } = await params;
    const idea = await getIdea(workspace.id, id);
    if (!idea) return Response.json({ error: "not_found" }, { status: 404 });
    await recordAuditEvent({
      workspaceId: workspace.id,
      actorId: user.id,
      action: "idea.exported",
      resourceKind: "idea",
      resourceId: id,
    });
    const body = planMarkdown(
      idea.card,
      mapToIntelligo(BASELINE_CAPABILITIES, idea.title)
    );
    return new Response(body, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${planFileName(idea.title)}"`,
        "cache-control": "private, no-store",
      },
    });
  }
);
