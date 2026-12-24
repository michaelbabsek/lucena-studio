import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App, fonts } from "./app";
import { load } from "./workspace/session";
import "./styles.css";

const element = document.getElementById("root");
if (!element) throw new Error("missing #root");
const root = createRoot(element);
void load();
void fonts().then(() =>
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
