import { prisma } from "@/lib/db";
import type { CreativeStatus } from "@/generated/prisma/enums";

/**
 * Keep the Studio's Creative Tracker ("the tracking sheet") in step with Ad
 * Factory events: submitted → Editing, uploaded to Frame.io → Needs Review with
 * the Frame project URL, revisions pushed → Needs Revision, Completed → Ready.
 *
 * Rows are matched by title: the tracker's Title is the concept — the last
 * segment of the ad name (Video_J1217_Tincture_…_New Statin Reversal).
 */
export async function syncCreative(input: {
  title: string;
  editor?: string | null;
  status: CreativeStatus;
  videoLink?: string;
  by?: { name?: string | null };
}) {
  const concept = input.title.trim().split("_").pop()?.trim() || input.title.trim();
  const month = new Date().toISOString().slice(0, 7);
  const editor = input.editor ? input.editor.replace(/_/g, " ").split(" ").pop() : undefined;

  const rows = await prisma.creative.findMany({
    where: { archivedAt: null, month },
    select: { id: true, title: true, editor: true, status: true, videoLink: true },
  });
  const hit =
    rows.find((r) => r.title.toLowerCase() === concept.toLowerCase()) ??
    rows.find((r) => concept.length > 8 && concept.toLowerCase().includes(r.title.toLowerCase()));

  if (hit) {
    const data: { status: CreativeStatus; editor?: string; videoLink?: string } = {
      status: input.status,
    };
    if (editor && !hit.editor) data.editor = editor;
    if (input.videoLink) data.videoLink = input.videoLink;
    await prisma.creative.update({ where: { id: hit.id }, data });
    return { row: hit.id, created: false, title: hit.title };
  }

  const created = await prisma.creative.create({
    data: {
      month,
      title: concept,
      editor: editor ?? null,
      status: input.status,
      videoLink: input.videoLink ?? null,
      createdByName: input.by?.name ?? null,
    },
  });
  return { row: created.id, created: true, title: concept };
}
