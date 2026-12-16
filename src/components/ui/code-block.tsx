"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { SwapText } from "./swap-text";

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
            <span className="t-icon-swap ui-codeblock-icon" data-state={copied ? "b" : "a"} aria-hidden="true">
              <span className="t-icon" data-icon="a">
                <Copy size={13} />
              </span>
              <span className="t-icon" data-icon="b">
                <Check size={13} />
              </span>
            </span>
            <SwapText text={copied ? "Copied" : "Copy"} />
          </button>
        </div>
      ) : null}
      <pre className="ui-codeblock-pre">{code}</pre>
    </div>
  );
}
