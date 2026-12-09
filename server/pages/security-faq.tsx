import securityMarkdown from "../content/security.md?raw";
import "../src/faq-ui/faq.css";
import { MarkdownPageView } from "../src/faq-ui/MarkdownPageView";
import { SITE_LINKS } from "../src/site-ui/siteConfig";

export default function SecurityFaqPage() {
  return (
    <MarkdownPageView
      activePage="security-faq"
      title="Security FAQ"
      subtitle="How tShop verifies APKs, handles updates, and protects your privacy."
      markdown={securityMarkdown}
      relatedLink={{
        label: "General FAQ →",
        href: SITE_LINKS.faq,
      }}
    />
  );
}
