// Self-hosted type (strict CSP: font-src 'self' data:)
//   Archivo (width axis)  — condensed display headlines
//   Geist / Geist Mono    — interface text and ledger data
//   Instrument Serif      — editorial italic accents
import "@fontsource-variable/archivo/wdth.css";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource/instrument-serif/400.css";
import "@fontsource/instrument-serif/400-italic.css";
// Base tokens first: commerce.css (imported by App) layers on top of them.
import "./styles.css";
import React from "react";
import ReactDOM from "react-dom/client";
import { App } from "./App";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
