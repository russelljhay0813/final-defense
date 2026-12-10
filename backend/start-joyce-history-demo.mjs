import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";

const backendDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(backendDir, "..");
const demoDatabase = path.join(
  root,
  "database",
  "piat-joyce-cruz-teaching-history-demo.sqlite",
);
process.env.PIAT_DB_PATH = demoDatabase;
await import("./index.js");
