import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, start } from "./app";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
void start();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
