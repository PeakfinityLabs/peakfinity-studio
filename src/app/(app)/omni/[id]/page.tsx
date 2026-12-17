import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/authz";
import { findOwnProject } from "@/lib/omni-server";
import { OmniWorkspace } from "@/components/omni/omni-workspace";

export const metadata = { title: "Omni project — Peakfinity Studio" };

export default async function OmniProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = (await getSessionUser())!;
  // Projects are private to their owner — anyone else (admins included) gets a 404.
  const project = await findOwnProject(me, id);
  if (!project) notFound();
  if (project.kind === "muse") redirect(`/muse/${id}`);
  // Admins can delete any avatar, so their picker shows the delete button on all.
  return <OmniWorkspace projectId={id} isAdmin={me.role === "ADMIN"} />;
}
