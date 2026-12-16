import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { config } from "./config.ts";

/** Дані пишемо рядками JSON: дописуємо, нічого не переписуємо, нічого не губиться при збої. */
export const files = {
  observations: join(config.dataDir, "observations.jsonl"),
  results: join(config.dataDir, "results.jsonl"),
};

export function append(file: string, record: unknown) {
  mkdirSync(config.dataDir, { recursive: true });
  appendFileSync(file, JSON.stringify(record) + "\n");
}

export function readAll<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((l) => {
    try { return [JSON.parse(l) as T]; } catch { return []; } // обрізаний рядок після збою
  });
}
