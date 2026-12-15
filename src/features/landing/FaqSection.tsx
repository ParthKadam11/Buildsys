import { Plus } from "lucide-react";
import { FAQS } from "./faqData";

const faqSchema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQS.map((faq) => ({
    "@type": "Question",
    name: faq.q,
    acceptedAnswer: { "@type": "Answer", text: faq.a },
  })),
};

export default function FaqSection() {
  return (
    <section id="faq" className="landing-faq" aria-labelledby="faq-title">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
      <div className="landing-wrap landing-faq-inner">
        <div className="landing-faq-grid">
          <div className="landing-faq-head">
            <span className="landing-eyebrow">More questions on Buildsys?</span>
            <h2 id="faq-title">FAQ</h2>
          </div>

          <div className="landing-faq-list">
            {FAQS.map((faq) => (
              <details key={faq.q} className="landing-faq-item">
                <summary className="landing-faq-summary">
                  <span>{faq.q}</span>
                  <Plus size={16} aria-hidden="true" className="landing-faq-icon" />
                </summary>
                <p className="landing-faq-answer">{faq.a}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
