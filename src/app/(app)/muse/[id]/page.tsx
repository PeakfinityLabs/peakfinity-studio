import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/authz";
import { findOwnProject } from "@/lib/omni-server";
import { OmniWorkspace } from "@/components/omni/omni-workspace";

export const metadata = { title: "Muse project — Peakfinity Studio" };

export default async function MuseProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = (await getSessionUser())!;
  // Private to the owner, and only Muse projects open here.
  const project = await findOwnProject(me, id);
  if (!project || project.kind !== "muse") notFound();
  return <OmniWorkspace projectId={id} isAdmin={me.role === "ADMIN"} zone="muse" />;
}
