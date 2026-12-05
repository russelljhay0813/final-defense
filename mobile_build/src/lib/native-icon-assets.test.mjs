import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const here = path.dirname(fileURLToPath(import.meta.url));
const iconPackage = path.resolve(here, "..", "..", "node_modules", "@expo", "vector-icons");
const glyphMapPath = path.join(
  iconPackage,
  "build",
  "vendor",
  "react-native-vector-icons",
  "glyphmaps",
  "MaterialCommunityIcons.json",
);
const fontPath = path.join(
  iconPackage,
  "build",
  "vendor",
  "react-native-vector-icons",
  "Fonts",
  "MaterialCommunityIcons.ttf",
);

test("native Material Community icon font and all app glyphs are available", async () => {
  const glyphMap = JSON.parse(await readFile(glyphMapPath, "utf8"));
  const usedGlyphs = [
    "home-outline",
    "book-outline",
    "clipboard-check-outline",
    "account-outline",
    "magnify",
    "calendar-search",
    "calendar",
    "check-circle-outline",
    "clock-outline",
    "close-circle-outline",
    "information-outline",
    "chevron-right",
    "alert-circle-outline",
    "arrow-left",
    "refresh",
    "close",
    "chevron-left",
  ];

  await access(fontPath);
  for (const name of usedGlyphs) {
    assert.ok(Object.hasOwn(glyphMap, name), `Missing Material Community glyph: ${name}`);
  }
});
