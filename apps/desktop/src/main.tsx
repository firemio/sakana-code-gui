import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { useApp } from "./store";
import "./styles.css";

// In development the store is within reach of the console and of tests.
if (import.meta.env.DEV) window.__sakana = useApp;

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
