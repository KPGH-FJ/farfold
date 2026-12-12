import type { VerifiedFile } from "../runtime/file_delivery";

type View = { source: boolean; readTop: number; sourceTop: number };
// View preferences are bounded to the open conversation and the exact verified revision.
export class InlineReadingPositions {
  private entries = new Map<string, View>();
  key(file: VerifiedFile | undefined) {
    return file
      ? JSON.stringify([file.resolvedPath, file.version, file.sha256])
      : null;
  }
  read(key: string | null) {
    return key ? this.entries.get(key) : undefined;
  }
  update(key: string | null, patch: Partial<View>) {
    if (!key) return;
    const prior = this.entries.get(key) ?? {
      source: false,
      readTop: 0,
      sourceTop: 0,
    };
    this.entries.delete(key);
    this.entries.set(key, { ...prior, ...patch });
    if (this.entries.size > 32)
      this.entries.delete(this.entries.keys().next().value!);
  }
}
