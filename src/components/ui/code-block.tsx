"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

export default function CodeBlock({ code, label }: { code: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = code;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand("copy");
      } catch {
        /* clipboard unavailable */
      }
      textarea.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="ui-codeblock">
      {label ? (
        <div className="ui-codeblock-head">
          <span>{label}</span>
          <button type="button" className="ui-codeblock-copy" onClick={copy} aria-label="Copy code">
            <span key={copied ? "check" : "copy"} className="ui-codeblock-icon" aria-hidden="true">
              {copied ? <Check size={13} /> : <Copy size={13} />}
            </span>
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      ) : null}
      <pre className="ui-codeblock-pre">{code}</pre>
    </div>
  );
}
