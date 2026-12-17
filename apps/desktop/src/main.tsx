import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { getLang } from "./i18n";
import { useApp } from "./store";
import "./styles.css";

// The document says which language the UI is in: fonts and screen readers ask.
document.documentElement.lang = getLang();

// In development the store is within reach of the console and of tests.
if (import.meta.env.DEV) window.__sakana = useApp;

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
