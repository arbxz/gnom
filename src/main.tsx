import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { isNative } from "./lib/api";
// Self-hosted: the app must work offline.
import "@fontsource-variable/familjen-grotesk";
import "@fontsource-variable/geist-mono";
import "./styles.css";

// The desktop app has no browser chrome; block the stock context menu outside text fields.
if (isNative) document.addEventListener("contextmenu", (e) => (e.target as HTMLElement).closest("input, textarea, pre") || e.preventDefault());


ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
