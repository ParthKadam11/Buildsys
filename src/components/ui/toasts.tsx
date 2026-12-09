"use client";

import { AlertCircle, Check, Info, X } from "lucide-react";
import { Toaster as SonnerToaster, toast } from "sonner";

export type ToastTone = "neutral" | "success" | "error";

interface ToastMessage {
  title: string;
  description?: string;
  tone?: ToastTone;
  action?: { label: string; onClick: () => void };
}

function ToastCard({
  id,
  title,
  description,
  tone,
  action,
}: ToastMessage & { id: string | number }) {
  const Icon = tone === "success" ? Check : tone === "error" ? AlertCircle : Info;

  return (
    <div className="ui-toast" data-tone={tone} role={tone === "error" ? "alert" : "status"}>
      <Icon className="ui-toast-icon" aria-hidden="true" />
      <div className="ui-toast-copy">
        <p className="ui-toast-title">{title}</p>
        {description ? <p className="ui-toast-description">{description}</p> : null}
      </div>
      {action ? (
        <button
          className="ui-toast-action"
          type="button"
          onClick={() => {
            action.onClick();
            toast.dismiss(id);
          }}
        >
          {action.label}
        </button>
      ) : null}
      <button
        className="ui-toast-close"
        type="button"
        aria-label={`Dismiss ${title}`}
        onClick={() => toast.dismiss(id)}
      >
        <X aria-hidden="true" />
      </button>
    </div>
  );
}

export function notify({ title, description, tone = "neutral", action }: ToastMessage) {
  return toast.custom(
    (id) => <ToastCard id={id} title={title} description={description} tone={tone} action={action} />,
    { duration: tone === "error" || action ? Number.POSITIVE_INFINITY : 4500 },
  );
}

export function ArchflowToaster() {
  return (
    <SonnerToaster
      theme="dark"
      position="bottom-right"
      expand={false}
      visibleToasts={3}
      offset={16}
      mobileOffset={16}
      closeButton={false}
      toastOptions={{ unstyled: true }}
      className="ui-toast-region"
      containerAriaLabel="Workspace notifications"
    />
  );
}
