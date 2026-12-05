import {App, Modal, Notice, TFile, Vault} from "obsidian";
import {scan4sb} from "../4SB reader prototype/reader";
import type {RecordInfo} from "../4SB reader prototype/reader";
import {createSourceIdentity} from "./source-identity";

import {readPageMetadata, validateImportedText, validRotation, validImportedCrop} from "./4sb-page-metadata";
import type {ImportedPage} from "./4sb-page-metadata";

const assetFolder = "_4sb-assets";
const descriptorSuffix = ".4sb-raster.json";
interface ImportedRecord extends RecordInfo {
  destination?: string;
  association?: string;
}

export class Experimental4sbModal extends Modal {
  private controller = new AbortController();
  private running = false;

  onOpen(): void {
    this.titleEl.setText("Experimental forScore archive import");
    this.contentEl.createEl("p", {text: "Creates a new test folder inside BetterScore Imports. Raster placement is experimental; inspect the report before relying on it. No existing scores or backups are modified."});
    const picker = this.contentEl.createEl("input", {type: "file"});
    picker.accept = ".4sb";
    const status = this.contentEl.createEl("p");
    const start = this.contentEl.createEl("button", {text: "Import test copy"});
    const cancel = this.contentEl.createEl("button", {text: "Cancel"});
    cancel.onclick = () => this.close();
    start.onclick = async () => {
      const file = picker.files?.[0];
      if (!file || this.running) return;
      this.running = true;
      start.disabled = picker.disabled = true;
      try {
        const path = await importArchive(this.app, file, this.controller.signal, (message) => status.setText(message));
        new Notice(`4SB test import complete: ${path}/Import report.md`, 12000);
        this.close();
      } catch (error) {
        new Notice(`4SB test import stopped: ${error instanceof Error ? error.message : String(error)}`, 12000);
        this.close();
      }
    };
  }

  onClose(): void {
    this.controller.abort();
  }
}

function safeScoreStem(path: string): string {
  return path.split("/").at(-1)!.replace(/\.pdf$/i, "")
    .replace(/[^\p{L}\p{M}\p{N} ._-]/gu, "_").trim().replace(/\.+$/, "").slice(0, 70) || "Score";
}

function pngDimensions(payload: ArrayBuffer): [number, number] | null {
  if (payload.byteLength < 33) return null;
  const header = new DataView(payload);
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452) return null;
  const width = header.getUint32(16);
  const height = header.getUint32(20);
  return width > 0 && height > 0 && width * height <= 16_000_000 ? [width, height] : null;
}

async function importArchive(app: App, file: File, signal: AbortSignal, status: (text: string) => void) {
  const vault = app.vault;
  const imports = "BetterScore Imports";
  let root = `${imports}/4SB test import`;
  for (let i = 2; await vault.adapter.exists(root); i++) root = `${imports}/4SB test import ${i}`;
  signal.throwIfAborted();
  if (!await vault.adapter.exists(imports)) await vault.createFolder(imports);
  await vault.createFolder(root);
  const marker = await vault.create(`${root}/Incomplete import.md`,
    "This test import did not complete yet. Keep or remove this isolated folder manually after reviewing its contents. The original archive was not modified.");
  const metadata: {result?: ReturnType<typeof readPageMetadata>; failed?: boolean} = {};
  const records: ImportedRecord[] = [];
  const pdfs = new Map<string, Array<{path: string; fingerprint: string}>>();
  const overlays: Array<{row: ImportedRecord; key: string; page: number; name: string}> = [];
  try {
    await vault.createFolder(`${root}/${assetFolder}`);
    for await (const entry of scan4sb({
      size: file.size,
      read: async (offset, length) => new Uint8Array(await file.slice(offset, offset + length).arrayBuffer()),
    }, undefined, signal, {
      collect: () => true,
      visit: async (entry, payload) => {
        const row: ImportedRecord = {...entry};
        const doc = /^\{%DOCUMENTS_DIR%\}\/(.+\.pdf)$/i.exec(entry.name);
        const overlay = /^\{%AUX_DIR%\}\/(.+\.pdf)\|(\d+)\.png$/i.exec(entry.name);
        const ext = /\.(mp3|caf|mp4|4se|png)$/i.exec(entry.name)?.[1]?.toLowerCase();
        const id = String(entry.ordinal).padStart(4, "0");
        if (entry.ordinal === 1) {
          row.destination = "Source metadata.plist";
          row.association = "Preserved verbatim; setlists and track links are not applied.";
          try { metadata.result = readPageMetadata(payload); }
          catch { metadata.failed = true; }
        } else if (doc?.[1]) {
          row.destination = `${id} - ${safeScoreStem(doc[1])}.pdf`;
          const identity = await createSourceIdentity(row.destination, payload);
          const list = pdfs.get(doc[1]) ?? [];
          list.push({path: row.destination, fingerprint: identity.fingerprint});
          pdfs.set(doc[1], list);
        } else {
          // Unknown records are preserved as inert .bin, never written using archive paths.
          const name = `${id}.${ext === "png" && !pngDimensions(payload) ? "bin" : ext ?? "bin"}`;
          row.destination = `${assetFolder}/${name}`;
          if (overlay?.[1] && overlay[2] && name.endsWith(".png")) {
            overlays.push({row, key: overlay[1], page: Number(overlay[2]), name});
          } else {
            row.association = "Preserved without association or rendering.";
          }
        }
        signal.throwIfAborted();
        await vault.createBinary(`${root}/${row.destination}`, payload);
        records.push(row);
      },
    })) {
      status(`Read ${entry.ordinal} records (${Math.floor(100 * (entry.offset + entry.compressedBytes) / file.size)}%)…`);
    }
    const layers = new Map<string, {fingerprint: string; pages: Record<string, string>}>();
    const duplicates = new Set<string>();
    for (const {key, page, name, row} of overlays) {
      const candidates = pdfs.get(key);
      if (candidates?.length !== 1 || !Number.isSafeInteger(page) || page < 1) {
        row.association = "Not rendered: missing/ambiguous PDF or invalid page suffix.";
        continue;
      }
      const pdf = candidates[0]!;
      const layer = layers.get(pdf.path) ?? {fingerprint: pdf.fingerprint, pages: {}};
      const pageKey = JSON.stringify([pdf.path, page]);
      if (layer.pages[page] || duplicates.has(pageKey)) {
        delete layer.pages[page];
        duplicates.add(pageKey);
        row.association = "Not rendered: duplicate page overlay.";
      } else {
        layer.pages[page] = name;
        row.association = `Experimental candidate: ${pdf.path}, page ${page}; bounds checked on open.`;
      }
      layers.set(pdf.path, layer);
    }
    for (const {key, page, row} of overlays) {
      const pdf = pdfs.get(key)?.[0];
      if (pdf && duplicates.has(JSON.stringify([pdf.path, page]))) {
        row.association = "Not rendered: duplicate page overlay.";
      }
    }
    const pageSettings = new Map<string, Record<string, ImportedPage>>();
    const metadataReport: string[] = [];
    if (metadata.failed) metadataReport.push("Page metadata could not be decoded; source plist preserved.");
    if (metadata.result?.skipped) metadataReport.push("Unsupported page metadata fields skipped: " + metadata.result.skipped);
    for (const [key, pages] of metadata.result?.scores ?? []) {
      const candidates = pdfs.get(key);
      if (candidates?.length !== 1) {
        metadataReport.push("Page metadata unresolved (missing or ambiguous PDF): " + JSON.stringify(key));
        continue;
      }
      const pdf = candidates[0]!;
      if (!layers.has(pdf.path)) layers.set(pdf.path, {fingerprint: pdf.fingerprint, pages: {}});
      pageSettings.set(pdf.path, Object.fromEntries(pages));
    }
    for (const [path, layer] of layers) {
      signal.throwIfAborted();
      let descriptor = JSON.stringify({version: 1, ...layer, pageSettings: pageSettings.get(path)});
      if (new TextEncoder().encode(descriptor).length > 1024 * 1024) {
        descriptor = JSON.stringify({version: 1, ...layer});
        metadataReport.push("Page metadata skipped due to descriptor size limit: " + path);
      }
      await vault.create(`${root}/${path}${descriptorSuffix}`, descriptor);
    }
    signal.throwIfAborted();
    await vault.create(`${root}/Import report.md`, [
      "# Experimental 4SB import", "", `Archive: ${JSON.stringify(file.name)}`,
      `Records accounted for: ${records.length}`, "",
      "Raster placement, supported text, fine page rotation and proportional portrait crop rectangles are experimental. Other crop/layout overrides, full text styling and 4SE are not applied. Flattened export omits these adjustments and imported layers.",
      "", ...metadataReport, "", ...records.map(row => `- #${row.ordinal} ${JSON.stringify(row.name)} → ${row.destination}. ${row.association ?? "Original PDF preserved."}`),
    ].join("\n"));
    await app.fileManager.trashFile(marker);
    return root;
  } catch (error) {
    throw new Error(`${root} is incomplete; review or remove it manually. ${error instanceof Error ? error.message : String(error)}`, {cause: error});
  }
}

export async function readExperimentalRasters(
  vault: Vault, pdf: TFile, fingerprint: string, pageCount: number,
): Promise<{urls: Map<number, string>; settings?: Map<number, ImportedPage>; warning?: string}> {
  const urls = new Map<number, string>();
  const descriptor = vault.getAbstractFileByPath(pdf.path + descriptorSuffix);
  if (!(descriptor instanceof TFile)) return {urls};
  if (pdf.parent && vault.getAbstractFileByPath(`${pdf.parent.path}/Incomplete import.md`)) {
    return {urls, warning: "4SB import is incomplete; imported layers were not loaded."};
  }
  if (descriptor.stat.size > 1024 * 1024) return {urls, warning: "4SB raster descriptor is too large."};
  const data: unknown = JSON.parse(await vault.read(descriptor));
  if (!isRecord(data) || data.version !== 1 || data.fingerprint !== fingerprint || !isRecord(data.pages)) {
    return {urls, warning: "4SB raster descriptor is unsupported or does not match this PDF."};
  }
  const folder = pdf.path.slice(0, pdf.path.lastIndexOf("/") + 1);
  let skipped = 0;
  for (const [key, name] of Object.entries(data.pages)) {
    const page = Number(key);
    if (!/^[1-9]\d*$/.test(key) || page > pageCount ||
        typeof name !== "string" || !/^\d{4,}\.png$/.test(name)) {
      skipped++;
      continue;
    }
    const asset = vault.getAbstractFileByPath(`${folder}${assetFolder}/${name}`);
    if (asset instanceof TFile) urls.set(page, vault.getResourcePath(asset));
    else skipped++;
  }
  const settings = new Map<number, ImportedPage>();
  if (isRecord(data.pageSettings)) {
    for (const [key, candidate] of Object.entries(data.pageSettings)) {
      const page = Number(key);
      if (!/^[1-9]\d*$/.test(key) || page > pageCount || !isRecord(candidate)) { skipped++; continue; }
      const entry: ImportedPage = {};
      if (validImportedCrop(candidate.crop)) entry.crop = candidate.crop;
      else if (candidate.crop !== undefined) skipped++;
      if (validRotation(candidate.rotation)) entry.rotation = candidate.rotation;
      else if (candidate.rotation !== undefined) skipped++;
      if (Array.isArray(candidate.text)) {
        entry.text = candidate.text.slice(0, 2000).filter(validateImportedText);
        skipped += candidate.text.length - entry.text.length;
      } else if (candidate.text !== undefined) skipped++;
      settings.set(page, entry);
    }
  }
  return {urls, settings, warning: skipped ? `${skipped} imported 4SB item(s) have missing files or invalid metadata.` : undefined};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
