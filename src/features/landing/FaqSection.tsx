"use client";

import { useId, useState } from "react";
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

function FaqItem({ question, answer }: { question: string; answer: string }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div className="landing-faq-item t-acc" data-open={open ? "true" : "false"}>
      <button
        type="button"
        className="landing-faq-summary"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span>{question}</span>
        <span className="t-acc-chevron landing-faq-chevron" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 6L8 10L12 6" vectorEffect="non-scaling-stroke" />
          </svg>
        </span>
      </button>
      <div id={panelId} className="t-acc-panel landing-faq-panel" aria-hidden={!open}>
        <div className="t-acc-panel-inner">
          <p className="landing-faq-answer">{answer}</p>
        </div>
      </div>
    </div>
  );
}

export default function FaqSection() {
  return (
    <section id="faq" className="landing-faq" aria-labelledby="faq-title">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }} />
      <div className="landing-wrap landing-faq-inner">
        <div className="landing-faq-grid">
          <div className="landing-faq-head">
            <span className="landing-eyebrow">Good to know</span>
            <h2 id="faq-title">FAQ</h2>
          </div>

          <div className="landing-faq-list">
            {FAQS.map((faq) => (
              <FaqItem key={faq.q} question={faq.q} answer={faq.a} />
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
