import { createFileRoute } from "@tanstack/react-router";
import { isTextAIConfigured, isVideoAIConfigured, json } from "@/lib/server/providers";

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => json({
        ok: true,
        time: new Date().toISOString(),
        providers: {
          text: isTextAIConfigured() ? "cloudflare-workers-ai" : "demo-parser",
          video: isVideoAIConfigured() ? "configured" : "not_configured",
          url_metadata: "open-graph",
        },
        limits: { upload_mb: 50, text_chars: 20000 },
      }),
    },
  },
});
