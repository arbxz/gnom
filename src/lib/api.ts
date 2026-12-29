import type {
  Assistants,
  CleanOutcome,
  CleanProgress,
  DepReport,
  DockerActionKind,
  DockerReport,
  ScanOptions,
  ScanProgress,
  ScanResult,
  ScanSettings,
} from "./types";

/** True inside the Tauri shell; false in a plain browser, where demo data stands in. */
export const isNative = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

async function listen<T>(event: string, cb: (payload: T) => void): Promise<() => void> {
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (e) => cb(e.payload));
}

/** arbxz's other apps, which Settings links to. The Rust side knows the same names. */
export type OtherApp = "fujin" | "kodo";

const mock = () => import("./mock");
const DEMO_SCAN_KEY = "gnom.demo.lastScan";

export const api = {
  async defaultRoots(): Promise<string[]> {
    return isNative ? invoke("default_roots") : ["C:\\Users\\dev"];
  },

  /** The previous session's results, or null on first run. Demo mode keeps them in localStorage. */
  async lastScan(): Promise<ScanResult | null> {
    if (isNative) return invoke<ScanResult | null>("load_last_scan");
    try {
      const raw = localStorage.getItem(DEMO_SCAN_KEY);
      return raw ? (JSON.parse(raw) as ScanResult) : null;
    } catch {
      return null;
    }
  },

  async saveScan(result: ScanResult): Promise<void> {
    if (isNative) return invoke("save_scan", { result });
    try {
      localStorage.setItem(DEMO_SCAN_KEY, JSON.stringify(result));
    } catch {
      /* storage full or blocked: the demo just forgets */
    }
  },

  async scan(opts: ScanOptions, onProgress: (p: ScanProgress) => void): Promise<ScanResult> {
    if (!isNative) {
      const r = await (await mock()).mockScan(onProgress);
      await api.saveScan(r);
      return r;
    }
    const unlisten = await listen<ScanProgress>("scan-progress", onProgress);
    try {
      return await invoke<ScanResult>("start_scan", { opts });
    } finally {
      unlisten();
    }
  },

  async cancelScan(): Promise<void> {
    if (isNative) await invoke("cancel_scan");
    else (await mock()).cancelMock();
  },

  async clean(items: { path: string; size: number }[], toTrash: boolean, onProgress: (p: CleanProgress) => void): Promise<CleanOutcome[]> {
    if (!isNative) return (await mock()).mockClean(items, onProgress);
    const unlisten = await listen<CleanProgress>("clean-progress", onProgress);
    try {
      return await invoke<CleanOutcome[]>("clean_paths", { items, toTrash });
    } finally {
      unlisten();
    }
  },

  async runCacheCommand(id: string): Promise<string> {
    if (!isNative) return `(demo) ran clean command for ${id}`;
    return invoke("run_cache_command", { id });
  },

  async docker(): Promise<DockerReport> {
    return isNative ? invoke("docker_report") : (await mock()).mockDocker();
  },

  async dockerAction(kind: DockerActionKind, ids: string[] = []): Promise<string> {
    if (!isNative) return "(demo) done";
    return invoke("docker_action", { args: { kind, ids } });
  },

  async checkDeps(project: string): Promise<DepReport> {
    return isNative ? invoke("check_deps", { project }) : (await mock()).mockDeps();
  },

  async shareSettings(settings: ScanSettings): Promise<void> {
    if (isNative) await invoke("share_scan_settings", { settings });
  },

  async assistants(): Promise<Assistants> {
    return isNative ? invoke("connected_assistants") : (await mock()).mockAssistants();
  },

  /** Where this copy of gnom is installed, or null when that isn't known. */
  async programPath(): Promise<string | null> {
    return isNative ? invoke("program_path") : "C:\\Users\\dev\\AppData\\Local\\gnom\\gnom.exe";
  },

  async reveal(path: string): Promise<void> {
    if (isNative) await invoke("reveal", { path });
  },

  /** Opens the app's GitHub page in the browser. */
  async openAppPage(app: OtherApp): Promise<void> {
    if (isNative) await invoke("open_app_page", { app });
    else window.open(`https://github.com/arbxz/${app}`, "_blank", "noopener");
  },

  async window(action: "minimize" | "toggleMaximize" | "close"): Promise<void> {
    if (!isNative) return;
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow()[action]();
  },

  /** Calls `onChange` now and whenever the window is resized, maximized, made fullscreen or focused. */
  async watchWindow(onChange: (state: WindowState) => void): Promise<() => void> {
    if (!isNative) return () => {};
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const w = getCurrentWindow();
    const read = async () => {
      const [maximized, fullscreen, focused] = await Promise.all([w.isMaximized(), w.isFullscreen(), w.isFocused()]);
      onChange({ maximized, fullscreen, focused });
    };
    const offs = await Promise.all([w.onResized(read), w.onFocusChanged(read)]);
    await read();
    return () => offs.forEach((off) => off());
  },
};

export interface WindowState {
  maximized: boolean;
  fullscreen: boolean;
  focused: boolean;
}
