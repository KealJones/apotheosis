"use client";

import { useState, useTransition } from "react";
import { Cpu, Sparkles } from "lucide-react";

import { setModelProviderAction } from "@/app/settings-actions";

const OPTIONS = [
  { value: "local", label: "Local", icon: Cpu, hint: "Local Ollama model. Nothing leaves this Mac." },
  { value: "claude", label: "Claude", icon: Sparkles, hint: "Your Claude subscription. Needed for lookups and research." },
] as const;

/** Which model runs summaries, classification and copilot cards (`model_provider`). */
export function ModelProviderToggle({ initial }: { initial: "local" | "claude" }) {
  const [provider, setProvider] = useState(initial);
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex flex-col gap-1.5 group-data-[collapsible=icon]:hidden">
      <span className="px-1 text-xs text-muted-foreground">Model</span>
      <div className="flex rounded-md border border-sidebar-border p-0.5" role="radiogroup" aria-label="Model provider">
        {OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={provider === o.value}
            title={o.hint}
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                setProvider(await setModelProviderAction(o.value));
              })
            }
            className={`flex flex-1 items-center justify-center gap-1.5 rounded px-2 py-1 text-sm transition-colors ${
              provider === o.value ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground" : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <o.icon className="size-3.5" />
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
