import type { FileType } from "../generated/FileType";
import type { Report } from "../generated/Report";
import type { Risk } from "../generated/Risk";
import type { Status } from "../generated/Status";

/** 50 MB, same limit as the Rust engine. Checked before bytes reach the worker. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export function allowsDownload(status: Status | null): boolean {
  return status === "PASS" || status === "PASS_WITH_WARNINGS";
}

export function statusLabel(status: Status | null): string {
  switch (status) {
    case "PASS":
      return "PASS — No known risky fields found by MetScar";
    case "PASS_WITH_WARNINGS":
      return "PASS WITH WARNINGS — No known removable risky fields found by MetScar (review warnings below)";
    case "FAIL":
      return "FAIL — Risky metadata fields are still present; download blocked";
    case "ERROR":
      return "ERROR — MetScar could not complete or verify this file; download blocked";
    default:
      return "Inspection complete — review findings below";
  }
}

export function riskWord(risk: Risk): string {
  switch (risk) {
    case "high":
      return "HIGH RISK";
    case "medium":
      return "MEDIUM RISK";
    case "low":
      return "LOW RISK";
  }
}

export function fileTypeLabel(ft: FileType): string {
  switch (ft) {
    case "jpeg":
      return "JPEG image";
    case "png":
      return "PNG image";
    case "pdf":
      return "PDF document";
    case "docx":
      return "Word document (DOCX)";
    case "text":
      return "Plain text";
    case "mp3":
      return "MP3 audio";
    case "m4a":
      return "M4A audio";
    case "wav":
      return "WAV audio";
    case "flac":
      return "FLAC audio";
    case "ogg":
      return "OGG / Opus audio";
    case "mp4":
      return "MP4 / MOV video";
    case "webm":
      return "WebM / MKV video";
    case "unknown":
      return "Unknown format";
  }
}

export function mimeForType(ft: FileType): string {
  switch (ft) {
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "pdf":
      return "application/pdf";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "text":
      return "text/plain;charset=utf-8";
    case "mp3":
      return "audio/mpeg";
    case "m4a":
      return "audio/mp4";
    case "wav":
      return "audio/wav";
    case "flac":
      return "audio/flac";
    case "ogg":
      return "audio/ogg";
    case "mp4":
      return "video/mp4";
    case "webm":
      return "video/webm";
    case "unknown":
      return "application/octet-stream";
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** A report for failures that happen outside the engine (crash, timeout...). */
export function errorReport(fileName: string, size: number, message: string): Report {
  return {
    file_name: fileName,
    file_type: "unknown",
    size,
    before: [],
    after: [],
    details_before: null,
    details_after: null,
    status: "ERROR",
    warnings: [],
    errors: [message],
  };
}

/** Basic shape check on JSON coming back from the worker. Bad shape becomes ERROR. */
export function parseReport(json: string, fileName: string, size: number): Report {
  try {
    const r = JSON.parse(json) as Partial<Report>;
    if (
      typeof r !== "object" ||
      r === null ||
      typeof r.file_type !== "string" ||
      !Array.isArray(r.before) ||
      !Array.isArray(r.after) ||
      !Array.isArray(r.warnings) ||
      !Array.isArray(r.errors)
    ) {
      return errorReport(fileName, size, "The engine returned an unreadable report.");
    }
    return r as Report;
  } catch {
    return errorReport(fileName, size, "The engine returned an unreadable report.");
  }
}
