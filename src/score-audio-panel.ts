import {App, FuzzySuggestModal, Menu, Modal, Setting, TFile, setIcon} from "obsidian";
import {
  audioSidecarSuffix, isAudioPath, maxAudioSidecarBytes, parseScoreAudio,
  relativeAudioPath, resolveAudioPath, serializeScoreAudio,
} from "./score-audio-model";
import type {AudioMarker, ScoreAudioDocument, ScoreTrack} from "./score-audio-model";

class TrackPicker extends FuzzySuggestModal<TFile> {
  constructor(private readonly host: App, private readonly choose: (file: TFile) => void) {
    super(host);
    this.setPlaceholder("Choose an audio file in this vault");
  }
  getItems(): TFile[] { return this.host.vault.getFiles().filter(file => isAudioPath(file.path)); }
  getItemText(file: TFile): string { return file.path; }
  onChooseItem(file: TFile): void { this.choose(file); }
}

class TrackNameModal extends Modal {
  constructor(app: App, private readonly initial: string, private readonly submit: (label: string) => void, private readonly heading = "Name audio track") {
    super(app);
  }
  onOpen(): void {
    this.titleEl.setText(this.heading);
    const form = this.contentEl.createEl("form");
    const name = form.createEl("input", {type: "text", attr: {"aria-label": this.heading, maxlength: "120", required: ""}});
    name.value = this.initial;
    form.createEl("button", {text: "Save name", attr: {type: "submit"}});
    form.onsubmit = event => {
      event.preventDefault();
      const label = name.value.trim();
      if (!label) return;
      this.close();
      this.submit(label);
    };
    name.focus();
    name.select();
  }
}

class MarkerManager extends Modal {
  constructor(app: App, private readonly markers: AudioMarker[], private readonly remove: (marker: AudioMarker) => void) {
    super(app);
  }

  onOpen(): void {
    this.titleEl.setText("Manage audio markers");
    for (const marker of this.markers) {
      new Setting(this.contentEl).setName(marker.label).setDesc(formatTime(marker.seconds))
        .addButton(button => button.setButtonText("Remove").onClick(() => {
          this.close();
          this.remove(marker);
        }));
    }
  }
}

const rates = [0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];

export interface MarkerPlaybackPreference {
  get(): boolean;
  set(enabled: boolean): void;
}

export class ScoreAudioPanel {
  private readonly panel: HTMLElement;
  private readonly trackTitle: HTMLButtonElement;
  private readonly titleText: HTMLElement;
  private readonly play: HTMLButtonElement;
  private readonly seek: HTMLInputElement;
  private readonly time: HTMLElement;
  private readonly player: HTMLAudioElement;
  private readonly bookmarks: HTMLButtonElement;
  private readonly speed: HTMLButtonElement;
  private rate = 1;
  private readonly status: HTMLElement;
  private readonly scorePath: string;
  private data: ScoreAudioDocument;
  private selected = -1;
  private disposed = false;
  private busy = false;
  private editable = false;
  private modal: Modal | null = null;

  constructor(parent: HTMLElement, private readonly app: App, private readonly score: TFile, private readonly fingerprint: string,
    private readonly markerPlayback: MarkerPlaybackPreference,
  ) {
    this.scorePath = score.path;
    this.data = this.emptyDocument();
    this.panel = parent;
    this.panel.hidden = true;
    const controls = this.panel.createDiv({cls: "betterscore-audio-controls"});
    this.play = controls.createEl("button", {cls: "clickable-icon betterscore-audio-play", attr: {type: "button"}});
    this.trackTitle = controls.createEl("button", {
      cls: "betterscore-audio-title", attr: {type: "button", "aria-haspopup": "menu"},
    });
    this.titleText = this.trackTitle.createSpan();
    setIcon(this.trackTitle.createSpan({cls: "betterscore-audio-chevron"}), "chevron-down");
    this.trackTitle.onclick = () => {
      if (this.data.tracks.length) this.showActions();
      else this.pick();
    };
    this.seek = controls.createEl("input", {
      cls: "betterscore-audio-seek", type: "range", attr: {min: "0", max: "0", step: "0.1", "aria-label": "Playback position"},
    });
    this.time = controls.createSpan({cls: "betterscore-audio-time"});
    this.speed = controls.createEl("button", {
      cls: "betterscore-audio-speed", text: "100%",
      attr: {type: "button", "aria-label": "Playback speed: 100%", "aria-haspopup": "menu"},
    });
    this.speed.onclick = () => this.showSpeeds();
    this.bookmarks = controls.createEl("button", {
      cls: "clickable-icon", attr: {type: "button", "aria-label": "Audio markers", title: "Audio markers", "aria-haspopup": "menu"},
    });
    setIcon(this.bookmarks, "bookmark");
    this.bookmarks.onclick = () => this.showMarkers();
    this.player = this.panel.createEl("audio", {attr: {preload: "metadata", hidden: ""}});
    this.player.preservesPitch = true;
    // Older WebKit versions expose the prefixed pitch control.
    const webkit = this.player as HTMLAudioElement & {webkitPreservesPitch?: boolean};
    if ("webkitPreservesPitch" in webkit) webkit.webkitPreservesPitch = true;
    this.status = this.panel.createDiv({cls: "betterscore-audio-status", attr: {role: "status"}});
    this.player.onerror = () => {
      if (this.player.hasAttribute("src")) this.status.setText("Could not play this file. Check that it has synced and that this device supports its format.");
      this.updateTransport();
    };
    this.play.onclick = () => {
      if (!this.player.paused) {
        this.player.pause();
        return;
      }
      this.startPlayback();
    };
    this.seek.oninput = () => {
      if (!this.seek.disabled) this.player.currentTime = Number(this.seek.value);
      this.updateTransport();
    };
    this.player.onloadedmetadata = () => { this.applyRate(); this.updateTransport(); };
    for (const event of ["timeupdate", "durationchange", "play", "pause", "ended", "emptied"]) {
      this.player.addEventListener(event, () => this.updateTransport());
    }
    this.render();
    void this.load();
  }

  toggle(): boolean {
    if (this.disposed) return false;
    this.panel.hidden = !this.panel.hidden;
    if (!this.panel.hidden && !this.player.hasAttribute("src")) this.select(this.selected);
    return !this.panel.hidden;
  }

  private showActions(): void {
    const track = this.data.tracks[this.selected];
    const menu = new Menu();
    this.data.tracks.forEach((entry, index) => {
      menu.addItem(item => item.setTitle(entry.label).setChecked(index === this.selected).onClick(() => {
        if (this.selected !== index) this.select(index);
      }));
    });
    if (this.data.tracks.length) menu.addSeparator();
    menu.addItem(item => item.setTitle("Add track").setIcon("plus").onClick(() => this.pick()));
    if (track) {
      menu.addItem(item => item.setTitle("Rename track").setIcon("pencil").onClick(() => this.renameTrack()));
      menu.addItem(item => item.setTitle("Unlink track (keep audio file)").setIcon("unlink").onClick(() => {
        void this.edit(tracks => {
          tracks.splice(this.findTrack(tracks, track), 1);
          return -1;
        });
      }));
    }
    const rect = this.trackTitle.getBoundingClientRect();
    menu.showAtPosition({x: rect.left, y: rect.bottom}, this.trackTitle.ownerDocument);
  }

  private startPlayback(): void {
    if (this.disposed || !this.player.hasAttribute("src")) return;
    const path = this.player.src;
    void this.player.play().catch((error: unknown) => {
      const aborted = error !== null && typeof error === "object" && "name" in error && error.name === "AbortError";
      if (!this.disposed && this.player.src === path && !aborted) {
        this.status.setText("Could not start playback. Check the audio file and try again.");
      }
    });
  }

  private showMarkers(): void {
    const track = this.data.tracks[this.selected];
    if (!track) return;
    const menu = new Menu();
    const markers = [...(track.markers ?? [])].sort((a, b) => a.seconds - b.seconds);
    for (const marker of markers) {
      menu.addItem(item => item.setTitle(formatTime(marker.seconds) + " · " + marker.label)
        .setDisabled(this.seek.disabled || marker.seconds > this.player.duration).onClick(() => {
          if (this.data.tracks[this.selected]?.path !== track.path || this.seek.disabled) return;
          this.player.currentTime = Math.min(marker.seconds, this.player.duration);
          if (this.markerPlayback.get() && this.player.paused) this.startPlayback();
          this.updateTransport();
        }));
    }
    if (markers.length) menu.addSeparator();
    const markTime = this.player.currentTime;
    menu.addItem(item => item.setTitle("Mark " + formatTime(markTime)).setIcon("bookmark-plus")
      .setDisabled(!this.editable || this.busy || this.seek.disabled || markers.length >= 100).onClick(() => {
        const modal = new TrackNameModal(this.app, "", label => {
          this.changeMarkers(track, current => [...current, {id: crypto.randomUUID(), label, seconds: markTime}]);
        }, "Name audio marker");
        this.modal = modal;
        modal.open();
      }));
    if (markers.length) {
      menu.addItem(item => item.setTitle("Manage markers…").setIcon("list")
        .setDisabled(!this.editable || this.busy).onClick(() => {
          const modal = new MarkerManager(this.app, markers, marker => {
            this.changeMarkers(track, current => current.filter(candidate => candidate.id !== marker.id));
          });
          this.modal = modal;
          modal.open();
        }));
    }
    menu.addSeparator();
    menu.addItem(item => item.setTitle("Play when selecting a marker").setChecked(this.markerPlayback.get())
      .onClick(() => this.markerPlayback.set(!this.markerPlayback.get())));
    const rect = this.bookmarks.getBoundingClientRect();
    menu.showAtPosition({x: rect.left, y: rect.bottom}, this.bookmarks.ownerDocument);
  }

  private changeMarkers(track: ScoreTrack, update: (markers: AudioMarker[]) => AudioMarker[]): void {
    void this.edit(tracks => {
      const index = this.findTrack(tracks, track);
      const current = tracks[index]!;
      tracks[index] = {...current, markers: update(current.markers ?? [])};
      return index;
    }, true);
  }

  private showSpeeds(): void {
    const menu = new Menu();
    for (const rate of rates) {
      menu.addItem(item => item.setTitle(Math.round(rate * 100) + "%").setChecked(rate === this.rate).onClick(() => {
        this.rate = rate;
        this.applyRate();
      }));
    }
    const rect = this.speed.getBoundingClientRect();
    menu.showAtPosition({x: rect.left, y: rect.bottom}, this.speed.ownerDocument);
  }

  dispose(): void {
    this.disposed = true;
    this.modal?.close();
    this.modal = null;
    this.resetPlayer();
    this.panel.remove();
  }

  private emptyDocument(): ScoreAudioDocument {
    return {version: 1, fingerprint: this.fingerprint, tracks: []};
  }

  private get sidecarPath(): string { return this.scorePath + audioSidecarSuffix; }

  private async load(): Promise<void> {
    let error: unknown;
    try {
      const file = this.app.vault.getAbstractFileByPath(this.sidecarPath);
      if (file) {
        if (!(file instanceof TFile) || file.stat.size > maxAudioSidecarBytes) throw new Error("Cannot read this audio sidecar.");
        const data = parseScoreAudio(await this.app.vault.read(file), this.fingerprint, this.scorePath);
        if (this.disposed) return;
        this.data = data;
      }
      this.editable = true;
    } catch (cause) { error = cause; }
    if (this.disposed) return;
    this.render();
    this.select(this.data.tracks.length ? 0 : -1);
    if (error) this.status.setText(`Audio links were not changed: ${messageOf(error)}`);
  }

  private render(): void {
    const track = this.data.tracks[this.selected];
    this.titleText.setText(track?.label ?? "Add track");
    this.trackTitle.title = track?.label ?? "Add track";
    this.trackTitle.disabled = !this.editable || this.busy;
    if (track) this.trackTitle.setAttribute("aria-haspopup", "menu");
    else this.trackTitle.removeAttribute("aria-haspopup");
    this.updateTransport();
  }

  private updateTransport(): void {
    const available = this.player.hasAttribute("src") && !this.player.error;
    const playing = !this.player.paused && !this.player.ended;
    const duration = Number.isFinite(this.player.duration) ? this.player.duration : 0;
    const current = duration ? this.player.currentTime : 0;
    const action = playing ? "Pause" : "Play";
    if (this.play.getAttribute("aria-label") !== action) setIcon(this.play, playing ? "pause" : "play");
    this.play.setAttribute("aria-label", action);
    this.play.title = action;
    this.play.disabled = !available;
    this.speed.disabled = !available;
    this.bookmarks.disabled = !this.data.tracks[this.selected] || this.busy;
    this.seek.disabled = !available || duration <= 0;
    this.seek.max = String(duration);
    this.seek.value = String(current);
    this.seek.setAttribute("aria-valuetext", formatTime(current) + " / " + formatTime(duration));
    this.time.setText(formatTime(current) + " / " + formatTime(duration));
  }
  private resetPlayer(): void {
    this.player.pause();
    if (this.player.hasAttribute("src")) {
      this.player.removeAttribute("src");
      this.player.load();
    }
  }

  private select(index: number): void {
    this.selected = index;
    this.resetPlayer();
    this.render();
    if (!this.editable) return;
    this.status.setText("");
    const track = this.data.tracks[index];
    if (!track || this.panel.hidden) return;
    const path = resolveAudioPath(this.scorePath, track.path);
    const file = path && this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      this.status.setText("Audio file not found. Sync it, or add its new location and unlink this entry.");
      return;
    }
    this.player.src = this.app.vault.getResourcePath(file);
    this.applyRate();
    this.updateTransport();
  }

  private applyRate(): void {
    try {
      this.player.defaultPlaybackRate = this.rate;
      this.player.playbackRate = this.rate;
    } catch {
      this.rate = 1;
      this.status.setText("This playback speed is not supported on this device.");
    }
    const label = Math.round(this.rate * 100) + "%";
    this.speed.setText(label);
    this.speed.setAttribute("aria-label", "Playback speed: " + label);
  }

  private pick(): void {
    const modal = new TrackPicker(this.app, file => {
      const path = relativeAudioPath(this.scorePath, file.path);
      if (!path) {
        this.status.setText("Cannot link this audio path safely.");
        return;
      }
      void this.edit(tracks => {
        const existing = tracks.findIndex(track => resolveAudioPath(this.scorePath, track.path) === file.path);
        if (existing !== -1) return existing;
        return tracks.push({path, label: file.basename.slice(0, 120).trim() || "Audio track"}) - 1;
      });
    });
    this.modal = modal;
    modal.open();
  }

  private renameTrack(): void {
    const track = this.data.tracks[this.selected];
    if (!track) return;
    const modal = new TrackNameModal(this.app, track.label, label => {
      void this.edit(tracks => {
        const index = this.findTrack(tracks, track);
        tracks[index] = {...tracks[index]!, label};
        return index;
      });
    });
    this.modal = modal;
    modal.open();
  }

  private findTrack(tracks: ScoreTrack[], target: ScoreTrack): number {
    const index = tracks.findIndex(track => track.path === target.path && track.label === target.label);
    if (index < 0) throw new Error("This track changed elsewhere. Reopen the score and try again.");
    return index;
  }

  private async edit(update: (tracks: ScoreTrack[]) => number, keepPlayback = false): Promise<void> {
    if (this.disposed || this.busy || !this.editable) return;
    this.busy = true;
    this.render();
    let selected = this.selected;
    let error: unknown;
    try {
      if (this.score.path !== this.scorePath) throw new Error("The score moved. Reopen it before changing its audio links.");
      const vault = this.app.vault;
      const existing = vault.getAbstractFileByPath(this.sidecarPath);
      const change = (data: ScoreAudioDocument) => {
        this.data = data;
        selected = update(data.tracks);
        return serializeScoreAudio(data, this.scorePath);
      };
      const previous = this.data;
      try {
        if (existing instanceof TFile && existing.stat.size <= maxAudioSidecarBytes) {
          const raw = await vault.process(existing, current => {
            if (this.disposed || this.score.path !== this.scorePath || existing.path !== this.sidecarPath) {
              throw new Error("The score or its links changed location.");
            }
            return change(parseScoreAudio(current, this.fingerprint, this.scorePath));
          });
          this.data = parseScoreAudio(raw, this.fingerprint, this.scorePath);
        } else if (!existing && !previous.tracks.length) {
          await vault.create(this.sidecarPath, change(this.emptyDocument()));
        } else {
          throw new Error("Cannot safely edit this audio sidecar.");
        }
      } catch (cause) { this.data = previous; throw cause; }
    } catch (cause) { error = cause; }
    finally {
      this.busy = false;
      if (!this.disposed) {
        const next = selected >= 0 && selected < this.data.tracks.length ? selected : (this.data.tracks.length ? 0 : -1);
        if (keepPlayback) {
          if (!error) this.selected = next;
          this.render();
        } else {
          this.select(next);
        }
        if (error) this.status.setText(`Could not save audio links: ${messageOf(error)}`);
      }
    }
  }
}

function formatTime(seconds: number): string {
  const n = Math.max(0, Math.floor(seconds));
  return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
}

function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error); }
