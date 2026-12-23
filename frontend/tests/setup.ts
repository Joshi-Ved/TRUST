import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import path from "path";

// Import first: every test file gets its own empty data folder, never the app's.
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "trust-test-"));
process.env.RPC_URL = "http://127.0.0.1:1"; // nothing listens there, so tests do not depend on a running chain
for (const k of ["GEMINI_API_KEY", "OPENAI_API_KEY", "OPENAI_BASE_URL", "SESSION_SECRET"]) delete process.env[k];
