"use client";

import { AlertCircle, Check, Info, X } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Toaster as SonnerToaster, toast } from "sonner";
import { getServerThemeSnapshot, getThemeSnapshot, subscribeTheme } from "../../lib/theme";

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
      <div className="ui-toast-actions">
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
    </div>
  );
}

export function notify({ title, description, tone = "neutral", action }: ToastMessage) {
  /* One at a time, always temporary: a new toast replaces any showing, and
     every toast auto-dismisses in a short window (errors included - they
     are also recorded in the activity panel). */
  toast.dismiss();
  return toast.custom(
    (id) => <ToastCard id={id} title={title} description={description} tone={tone} action={action} />,
    { duration: action ? 4000 : 3000 },
  );
}

export function BuildsysToaster() {
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);
  return (
    <SonnerToaster
      theme={theme}
      position="bottom-center"
      expand={false}
      visibleToasts={1}
      gap={6}
      swipeDirections={["bottom"]}
      offset={16}
      mobileOffset={16}
      closeButton={false}
      toastOptions={{ unstyled: true }}
      className="ui-toast-region"
      containerAriaLabel="Workspace notifications"
    />
  );
}
