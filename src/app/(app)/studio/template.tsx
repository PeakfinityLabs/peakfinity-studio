/**
 * Templates remount on every navigation (layouts don't), so the Glass entrance
 * animation in globals.css (.studio-enter) replays each time a model opens.
 * Plain wrapper everywhere else.
 */
export default function StudioTemplate({ children }: { children: React.ReactNode }) {
  return <div className="studio-enter">{children}</div>;
}
