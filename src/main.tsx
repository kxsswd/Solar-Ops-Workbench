import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { initializePlatformUrl } from "./services/privatePlatforms";
import { detectRuntimePlatform, isTauriRuntime } from "./utils/platform";

if (!isTauriRuntime() && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

void initializePlatformUrl(detectRuntimePlatform() === "windows").finally(() => {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
});
