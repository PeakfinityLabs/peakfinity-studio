import { StudioRail } from "@/components/studio/studio-rail";

/**
 * Shell for every Studio route. The rail is always mounted (so it doesn't
 * re-animate when you switch models) but only the Glass theme lays it out;
 * Default and Jarvis get the same single-column page as before.
 */
export default function StudioLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="studio-shell">
      <StudioRail />
      <div className="studio-main">{children}</div>
    </div>
  );
}
