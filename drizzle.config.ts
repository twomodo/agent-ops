import { defineConfig } from "drizzle-kit"

export default defineConfig({
  schema: "./src/adapters/persistence/postgres/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://agentops:agentops@localhost:5432/agentops",
  },
})
