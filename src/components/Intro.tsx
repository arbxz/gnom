import { ArrowLeft, ArrowRight, Clock, Plus, ShieldCheck, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { INTRO_STEPS, stepTo } from "../lib/intro";
import { CATEGORIES, CATEGORY } from "../lib/meta";
import { platform, trashName } from "../lib/platform";
import { useStore } from "../state";
import { Logo, Switch } from "./ui";

/**
 * The first-run steps: what gnom finds, where it looks, what it will never do
 * on its own, then the first scan. Opened once on a first run, and from
 * Settings after that.
 */
export function Intro() {
  const { introOpen, setIntroOpen, settings, updateSettings, startScan } = useStore();
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState("");
  const sheet = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!introOpen) return;
    opener.current = document.activeElement;
    setStep(0);
    sheet.current?.querySelector<HTMLElement>("[data-next]")?.focus();
  }, [introOpen]);

  if (!introOpen) return null;

  const close = (scan: boolean) => {
    setIntroOpen(false);
    if (!settings.introSeen) updateSettings({ introSeen: true });
    if (scan) startScan();
    else (opener.current as HTMLElement | null)?.focus?.();
  };
  const move = (by: number) => {
    setStep((s) => stepTo(s, by));
    // After React renders the new step.
    requestAnimationFrame(() => title.current?.focus());
  };
  const add = () => {
    const v = draft.trim().replace(/^"|"$/g, "");
    if (v && !settings.roots.includes(v)) updateSettings({ roots: [...settings.roots, v] });
    setDraft("");
  };

  // Keep Tab inside the sheet while it is open.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") return close(false);
    if (e.key !== "Tab" || !sheet.current) return;
    const items = [...sheet.current.querySelectorAll<HTMLElement>("button:not(:disabled), input, [tabindex='0']")];
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const last = step === INTRO_STEPS - 1;
  const noRoots = settings.roots.length === 0;

  return (
    <div className="scrim">
      <div ref={sheet} className="sheet glass intro" role="dialog" aria-modal="true" aria-labelledby="intro-title" onKeyDown={onKeyDown}>
        <div className="intro-top">
          <span className="secondary">
            {step + 1} of {INTRO_STEPS}
          </span>
          <button className="btn sm" onClick={() => close(false)}>
            Skip
          </button>
        </div>

        <div className="intro-body">
          {step === 0 && (
            <>
              <Logo size={56} />
              <h2 id="intro-title" ref={title} tabIndex={-1}>
                Meet gnom
              </h2>
              <p>gnom finds the space your builds and tools leave behind, and clears what you pick. It looks for:</p>
              <ul className="intro-list">
                {CATEGORIES.map((c) => (
                  <li key={c}>
                    <span className="dot" style={{ background: CATEGORY[c].color }} />
                    <span>
                      <b>{CATEGORY[c].label}</b> <span className="secondary">{CATEGORY[c].hint}</span>
                    </span>
                  </li>
                ))}
              </ul>
              <p className="secondary">Docker images and volumes have their own page.</p>
            </>
          )}

          {step === 1 && (
            <>
              <h2 id="intro-title" ref={title} tabIndex={-1}>
                Where to look
              </h2>
              <p>gnom scans these folders and everything inside them. Add the ones where you keep code.</p>
              <div className="roots" aria-label="Folders to scan">
                {settings.roots.map((r) => (
                  <span key={r} className="root-chip">
                    {r}
                    <button aria-label={`Remove ${r}`} onClick={() => updateSettings({ roots: settings.roots.filter((x) => x !== r) })}>
                      <X size={12} />
                    </button>
                  </span>
                ))}
              </div>
              <form
                className="intro-add"
                onSubmit={(e) => {
                  e.preventDefault();
                  add();
                }}
              >
                <input className="field mono" placeholder={`Add a folder by its full path, e.g. ${platform === "mac" ? "/Users/you/code" : "D:\\dev"}`} aria-label="Folder to add" value={draft} onChange={(e) => setDraft(e.target.value)} />
                <button className="btn" type="submit" disabled={!draft.trim()}>
                  <Plus size={15} /> Add
                </button>
              </form>
              <p className="secondary">You can change them later in Settings, and skip folders under Never scan.</p>
            </>
          )}

          {step === 2 && (
            <>
              <h2 id="intro-title" ref={title} tabIndex={-1}>
                Nothing goes without asking
              </h2>
              <ul className="intro-points">
                <li>
                  <ShieldCheck size={18} aria-hidden="true" />
                  <span>A scan only measures. You tick what to clean, and a summary asks before anything is deleted.</span>
                </li>
                <li>
                  <Undo2 size={18} aria-hidden="true" />
                  <span>Dependencies and builds come back with the restore command gnom shows. Heavy files don't, so they are marked.</span>
                </li>
                <li>
                  <Clock size={18} aria-hidden="true" />
                  <span>Projects untouched for {settings.staleDays} days are flagged stale: the safest things to clear.</span>
                </li>
              </ul>
              <div className="intro-switch">
                <span>
                  Use {trashName}
                  <small>Safer, but slow for huge folders, and space is freed only once you empty it.</small>
                </span>
                <Switch label={`Use ${trashName}`} on={settings.toTrash} onChange={(v) => updateSettings({ toTrash: v })} />
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <h2 id="intro-title" ref={title} tabIndex={-1}>
                Ready when you are
              </h2>
              <p>The first scan can take a minute or two on a big folder. Results stay until the next scan, so gnom opens straight to them.</p>
              {noRoots && <p style={{ color: "var(--warn-text)" }}>Add a folder to scan first, in step 2.</p>}
              <p className="secondary">This introduction is in Settings, under About, if you want it again.</p>
            </>
          )}
        </div>

        <div className="intro-foot">
          <div className="dots" aria-hidden="true">
            {Array.from({ length: INTRO_STEPS }, (_, i) => (
              <i key={i} className={i === step ? "on" : ""} />
            ))}
          </div>
          <span className="grow" />
          {step > 0 && (
            <button className="btn sm" onClick={() => move(-1)}>
              <ArrowLeft size={14} /> Back
            </button>
          )}
          {last ? (
            <>
              <button className="btn sm" onClick={() => close(false)}>
                Later
              </button>
              <button className="btn sm primary" data-next onClick={() => close(true)} disabled={noRoots} autoFocus>
                Scan now
              </button>
            </>
          ) : (
            <button className="btn sm primary" data-next onClick={() => move(1)}>
              Next <ArrowRight size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
