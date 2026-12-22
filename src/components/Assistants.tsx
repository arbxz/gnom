import { Bot, Check, CircleAlert, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { didWhat, doing, headline, news, NOBODY } from "../lib/assistants";
import type { Assistants } from "../lib/types";
import { useStore } from "../state";

const POLL_MS = 2000;
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Looks every two seconds while the window is visible, and raises a card for what is new. */
function useAssistants(): Assistants {
  const { toast, showSavedScan } = useStore();
  const [state, setState] = useState<Assistants>(NOBODY);
  const last = useRef<Assistants | null>(null);
  const onChange = useRef((_: Assistants) => {});
  onChange.current = (next) => {
    const { joined, scans } = news(last.current, next);
    for (const name of joined) toast({ kind: "assistant", title: `${name} is connected`, body: "It can scan and read sizes. It can't delete anything." });
    for (const e of scans) toast({ kind: "assistant", title: `${e.client} finished a scan`, body: e.detail ?? undefined, action: { label: "Show results", icon: null, run: showSavedScan } });
    last.current = next;
    setState(next);
  };

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    let busy = false;
    const look = async () => {
      clearTimeout(timer);
      if (busy || gone || document.hidden) return;
      busy = true;
      const next = await api.assistants().catch(() => NOBODY);
      busy = false;
      if (gone) return;
      if (!last.current || JSON.stringify(next) !== JSON.stringify(last.current)) onChange.current(next);
      timer = setTimeout(look, POLL_MS);
    };
    document.addEventListener("visibilitychange", look);
    void look();
    return () => {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return state;
}

/** The title bar's cell for a connected assistant. It opens who is connected and what they did. */
export function AssistantStatus() {
  const assistants = useAssistants();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  }, []);
  // Kept while its panel is open, so the button that closes it stays put.
  if (!assistants.connected.length && !open) return null;
  const { who, work } = headline(assistants);
  const Icon = work ? LoaderCircle : Bot;
  return (
    <>
      <button
        ref={button}
        className="btn sm assistant"
        aria-expanded={open}
        aria-label={`${who}${assistants.connected.length ? " connected" : ""}. ${work ?? "Idle"}. Assistant activity`}
        title="Assistant activity"
        onClick={() => setOpen(!open)}
      >
        <Icon size={14} className={work ? "spin" : ""} aria-hidden="true" />
        <span className="truncate">{work ? `${who}: ${work}` : who}</span>
      </button>
      {open && <Activity assistants={assistants} button={button} onClose={close} />}
    </>
  );
}

// Drawn outside the title bar: everything inside it drags the window.
function Activity({ assistants, button, onClose }: { assistants: Assistants; button: React.RefObject<HTMLButtonElement | null>; onClose: (refocus: boolean) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose(true);
    const press = (e: PointerEvent) => {
      const at = e.target as Node;
      if (!panel.current?.contains(at) && !button.current?.contains(at)) onClose(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", press);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", press);
    };
  }, [button, onClose]);
  return createPortal(
    <div ref={panel} className="activity" role="region" aria-label="Assistant activity" tabIndex={-1}>
      <h3>Connected</h3>
      {assistants.connected.length === 0 && <p className="secondary">No assistant is connected right now.</p>}
      <ul>
        {assistants.connected.map((a) => (
          <li key={a.id}>
            <Bot size={15} aria-hidden="true" />
            <div className="body">
              <b>{a.client}</b>
              <small>{a.current.length ? a.current.map(doing).join(" · ") : "Idle"}</small>
            </div>
            <span className="mono secondary">since {clock(a.connectedAt)}</span>
          </li>
        ))}
      </ul>
      {assistants.recent.length > 0 && (
        <>
          <h3>Lately</h3>
          <ul>
            {assistants.recent.map((e) => (
              <li key={e.id}>
                {e.ok ? <Check size={15} aria-hidden="true" /> : <CircleAlert size={15} color="var(--warn)" aria-label="Failed" />}
                <div className="body">
                  {didWhat(e)}
                  {e.detail && <small>{e.detail}</small>}
                </div>
                <span className="mono secondary">
                  {e.client}, {clock(e.endedAt ?? e.startedAt)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="secondary">Assistants can scan and read sizes. Only you can delete, here in gnom.</p>
    </div>,
    document.body,
  );
}
