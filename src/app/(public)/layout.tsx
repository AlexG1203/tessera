import { SiteChrome } from "@/components/shared/SiteChrome";

export default function PublicLayout({ children }: LayoutProps<"/">) {
  return <SiteChrome>{children}</SiteChrome>;
}
