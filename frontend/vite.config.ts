import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { createFormcutHandler } from "./server/formcut";
import { createNestingApi } from "./server/nestingApi";

const MAX_LOCAL_TIME_LIMIT_SEC = 7200;

function localServicesPlugin(): Plugin {
  return {
    name: "ppnest-local-services",
    configureServer(server) {
      const handleNestingApi = createNestingApi({
        maxTimeLimitSec: MAX_LOCAL_TIME_LIMIT_SEC,
      });
      const handleFormcut = createFormcutHandler({ demoOnly: false });
      server.middlewares.use((request, response, next) => {
        if (handleNestingApi(request, response) || handleFormcut(request, response)) {
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localServicesPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
