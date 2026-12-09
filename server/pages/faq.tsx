import faqMarkdown from "../content/faq.md?raw";
import "../src/faq-ui/faq.css";
import { MarkdownPageView } from "../src/faq-ui/MarkdownPageView";
import { SITE_LINKS } from "../src/site-ui/siteConfig";

export default function FaqPage() {
  return (
    <MarkdownPageView
      activePage="faq"
      title="Frequently Asked Questions"
      subtitle="Common questions about installing, updating, and using tShop on Android handhelds."
      markdown={faqMarkdown}
      relatedLink={{
        label: "Security FAQ →",
        href: SITE_LINKS.securityFaq,
      }}
    />
  );
}
