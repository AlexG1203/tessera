import { SiteChrome } from "@/components/shared/SiteChrome";

/** Signed-in attendee pages: checkout, orders, wallet. The proxy sends signed-out visitors to /login first. */
export default function AccountLayout({ children }: LayoutProps<"/">) {
  return <SiteChrome>{children}</SiteChrome>;
}
