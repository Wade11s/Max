import { defineConfig } from "mygo-cli";

export default defineConfig({
  name: "Max Reader",
  slug: "max-reader",
  identifier: "com.max.reader",
  version: "0.1.0",
  main: "./cmd/reader",
  devUrl: "http://localhost:5173",
  devCommand: "bun run dev:web",
  buildCommand: "bun run build:web",
  frontendDist: "frontend/dist",
  bindings: "frontend/src/mygo.ts",
  out: "build",
});
