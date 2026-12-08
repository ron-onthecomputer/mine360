import { ThemeProvider } from "@mine360/ui";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MovedPage } from "./app/moved-page";
import "./styles.css";

// ADD-37: the Supervisor app only points people to Management. It needs no API and no sign-in.
const container = document.getElementById("root");
if (!container) throw new Error("Root element #root not found");

createRoot(container).render(
  <StrictMode>
    <ThemeProvider defaultTheme="light">
      <MovedPage />
    </ThemeProvider>
  </StrictMode>,
);
