import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, "..");

test("fix-guides.json contains verified nginx, Apache, Caddy/Go, and CDN guides", () => {
  const raw = fs.readFileSync(path.join(EXT_DIR, "data", "fix-guides.json"), "utf8");
  const data = JSON.parse(raw);

  assert.equal(data.version, 1);
  assert.ok(typeof data.verifyNote === "string" && data.verifyNote.toLowerCase().includes("verify"));
  const ids = data.guides.map((g) => g.id);
  assert.deepEqual(ids, ["nginx", "apache", "caddy_go", "cdn"]);

  for (const g of data.guides) {
    assert.ok(typeof g.label === "string" && g.label.length > 0);
    assert.ok(typeof g.title === "string" && g.title.length > 0);
    assert.ok(typeof g.snippet === "string" && g.snippet.includes("X25519MLKEM768") || g.snippet.includes("x25519mlkem768"));
  }
});

test("every user-visible locale string and fix-guide adheres to docs/13 forbidden claims", () => {
  const messages = JSON.parse(
    fs.readFileSync(path.join(EXT_DIR, "_locales", "en", "messages.json"), "utf8")
  );
  const guides = fs.readFileSync(path.join(EXT_DIR, "data", "fix-guides.json"), "utf8");

  const forbidden = [
    "quantum-safe",
    "quantum-proof",
    "quantum-secure",
    "unhackable",
    "military-grade",
    "guaranteed",
    "protects you from quantum computers",
    "makes your browsing pq",
    "secure site",
    "insecure site",
    "ai will break https",
  ];

  for (const [key, entry] of Object.entries(messages)) {
    const lower = String(entry.message || "").toLowerCase();
    for (const phrase of forbidden) {
      assert.equal(
        lower.includes(phrase),
        false,
        `messages.json key "${key}" contains forbidden phrase "${phrase}"`
      );
    }
  }

  const guidesLower = guides.toLowerCase();
  for (const phrase of forbidden) {
    assert.equal(
      guidesLower.includes(phrase),
      false,
      `fix-guides.json contains forbidden phrase "${phrase}"`
    );
  }
});
