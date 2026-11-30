/** The door has no site chrome: the whole screen is the scanner (plan 31). */
export default function DoorLayout({ children }: LayoutProps<"/">) {
  return <div className="flex min-h-dvh flex-1 flex-col bg-paper">{children}</div>;
}
