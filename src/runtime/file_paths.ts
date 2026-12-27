import type { DraftAttachment } from "./drafts";

/** Display and URI conversion only. Filesystem access is revalidated by Rust. */
export function isAbsoluteFilePath(path: string): boolean {
  if (!path || path.startsWith("\\\\.\\") || /[\u0000-\u001f\u007f]/.test(path))
    return false;
  return (
    path.startsWith("/") ||
    /^[a-z]:[\\/]/i.test(path) ||
    /^\\\\\?\\[a-z]:\\/i.test(path) ||
    /^\\\\(?:\?\\UNC\\)?[^\\/?]+[\\/][^\\/?]+(?:[\\/]|$)/i.test(path)
  );
}

/** Local destinations only. A drive or extended drive is explicit; UNC and
 * device namespaces need a separate supported access boundary. */
export function isLocalAbsoluteFilePath(path: string): boolean {
  return (
    isAbsoluteFilePath(path) &&
    (!/^[\\/]{2}/.test(path) || /^\\\\\?\\[a-z]:\\/i.test(path))
  );
}

/** Decode an explicit local file URI, retaining the actual Windows drive path.
 * Query/fragment interpretation belongs to the caller, never file identity. */
export function localFileUriPath(uri: string): string | null {
  if (typeof uri !== "string") return null;
  try {
    const url = new URL(uri);
    if (
      url.protocol !== "file:" ||
      (url.hostname && url.hostname !== "localhost") ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    )
      return null;
    const decoded = decodeURIComponent(url.pathname);
    const path = /^\/[a-z]:\//i.test(decoded) ? decoded.slice(1) : decoded;
    return isLocalAbsoluteFilePath(path) ? path : null;
  } catch {
    return null;
  }
}

/** Input spelling only; existence, redirection and identity require backend checks. */
export function isLocalProgramPath(path: string): boolean {
  if (!isAbsoluteFilePath(path)) return false;
  if (path.startsWith("/"))
    return !path
      .slice(1)
      .split("/")
      .some((p) => !p || p === "." || p === "..");
  return localDrivePathComponents(path) !== null;
}

/** The native catalogue can include the extended drive prefix. Fold only
 * the drive letter and preserve directory case for case-sensitive folders. */
export function localDrivePathComponents(path: string): string[] | null {
  const drive = /^(?:\\\\\?\\)?([a-z]):[\\/]/i.exec(path);
  if (!drive || (path.startsWith("\\\\?\\") && path.includes("/"))) return null;
  const parts = path.slice(drive[0].length).split(/[\\/]/);
  const valid = parts.every((part) => {
    const stem = part.split(".")[0].toUpperCase();
    return (
      !!part &&
      part !== "." &&
      part !== ".." &&
      part.length <= 255 &&
      !/[.: ]$/.test(part) &&
      !/[:/\\?*"<>|\p{Cc}]/u.test(part) &&
      !/^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])$/.test(stem)
    );
  });
  return valid ? [drive[1].toUpperCase() + ":\\", ...parts] : null;
}

export function fileBasename(path: string): string {
  const windows = /^[a-z]:[\\/]/i.test(path) || path.startsWith("\\\\");
  const separator = windows ? /[\\/]/ : /\//;
  const trimmed = path.replace(windows ? /[\\/]+$/ : /\/+$/, "");
  return trimmed.split(separator).pop() || trimmed || path;
}

/** Compare attachment locations only. Keep the chosen URI for reads and saves.
 * A drive letter is case insensitive. The directory and filename may not be. */
export function attachmentLocationKey(uri: string | undefined) {
  return uri?.replace(
    /^file:\/\/\/([a-z]):\//,
    (_, drive: string) => `file:///${drive.toUpperCase()}:/`,
  );
}

/** Old pickers appended the path directly to file://. A percent sign can
 * be literal in that spelling. Reject any rewriting by the URI parser. */
export function literalPickerPath(uri?: string) {
  if (!uri?.startsWith("file:///") || uri.includes("%")) return;
  const path = localFileUriPath(uri);
  if (path && uri === (path.startsWith("/") ? "file://" : "file:///") + path)
    return path;
}

export function ambiguousPickerPath({
  uri,
  name,
  kind,
  deliveryMode,
  documentText,
}: DraftAttachment) {
  if (
    kind !== "file" ||
    deliveryMode !== undefined ||
    !uri ||
    !/%[0-9a-f]{2}/i.test(uri) ||
    name !== uri.split("/").at(-1)
  )
    return false;
  const path = localFileUriPath(uri);
  // Older queue edits can have a URI-derived name and no delivery mode,
  // but still retain the exact source of the approved document.
  // An encoded directory alone can also identify another file with the
  // same name. A new pick or a verified document source resolves that case.
  return !path || documentText?.local?.source.path !== path;
}

/** Compare only for picking and undo. Never rewrite a saved URI. */
export function pickedAttachmentKey(uri: string | undefined) {
  // The first Windows picker stored "file://" plus the native drive path.
  // Compare only a lossless drive spelling. Never reinterpret a literal "%".
  if (uri && /^file:\/\/[a-z]:[\\/]/i.test(uri) && !uri.includes("%")) {
    const raw = uri.slice("file://".length);
    const drive = raw.replace(/\\/g, "/");
    if (isLocalProgramPath(raw) && localFileUriPath(uri) === drive)
      return attachmentLocationKey(filePathUri(drive));
  }
  const path = literalPickerPath(uri);
  return attachmentLocationKey(path ? filePathUri(path) : uri);
}

export function savedAttachmentKey(item: DraftAttachment) {
  if (ambiguousPickerPath(item)) return;
  if (
    item.documentText &&
    item.documentText.local?.source.path !== localFileUriPath(item.uri ?? "")
  )
    return;
  return pickedAttachmentKey(item.uri);
}

/** RFC 8089 local/drive/explicit UNC form; encode names, never their separators. */
export function filePathUri(raw: string): string {
  if (!isAbsoluteFilePath(raw) || raw.startsWith("\\\\.\\"))
    throw new Error("invalid absolute file path");
  let path = raw
    .replace(/^\\\\\?\\UNC\\/i, "\\\\")
    .replace(/^\\\\\?\\(?=[a-z]:\\)/i, "");
  const drive = /^[a-z]:[\\/]/i.test(path);
  const unc = path.startsWith("\\\\");
  if (drive || unc) path = path.replace(/\\/g, "/");
  const encode = (value: string) =>
    value.split("/").map(encodeURIComponent).join("/");
  if (unc) {
    const slash = path.indexOf("/", 2);
    if (slash < 0) throw new Error("invalid UNC file path");
    const host = path.slice(2, slash);
    if (!/^[a-z0-9._-]+$/i.test(host)) throw new Error("invalid UNC host");
    return `file://${host}${encode(path.slice(slash))}`;
  }
  return drive
    ? `file:///${path.slice(0, 2)}${encode(path.slice(2))}`
    : `file://${encode(path)}`;
}

/** A locator from the native canonical receipt; opening still rechecks the project root. */
export function relativeVerifiedFilePath(
  root: string,
  resolvedPath: string,
): string | null {
  try {
    const [rootHost, ...rootParts] = filePathUri(root).slice(7).split("/");
    const [fileHost, ...fileParts] = filePathUri(resolvedPath)
      .slice(7)
      .split("/");
    if (rootParts.at(-1) === "") rootParts.pop();
    const invalid = (part: string) => !part || part === "." || part === "..";
    if (
      rootHost !== fileHost ||
      rootParts.some(invalid) ||
      fileParts.some(invalid) ||
      fileParts.length <= rootParts.length ||
      !rootParts.every((part, index) => fileParts[index] === part)
    )
      return null;
    const relative = fileParts
      .slice(rootParts.length)
      .map(decodeURIComponent)
      .join("/");
    return isAbsoluteFilePath(relative) || /^[a-z][a-z0-9+.-]*:/i.test(relative)
      ? null
      : relative;
  } catch {
    return null;
  }
}

/** Joining only a protocol-returned relative candidate; backend checks containment. */
export function projectFileUri(root: string, relative: string): string {
  if (
    !relative ||
    isAbsoluteFilePath(relative) ||
    /^[a-z][a-z0-9+.-]*:/i.test(relative) ||
    /[\u0000-\u001f\u007f]/.test(relative)
  )
    throw new Error("invalid relative file path");
  const windows = /^[a-z]:[\\/]/i.test(root) || root.startsWith("\\\\");
  const separator = windows ? /[\\/]/ : /\//;
  if (relative.split(separator).some((part) => part === ".."))
    throw new Error("invalid relative file path");
  return filePathUri(
    `${root.replace(windows ? /[\\/]+$/ : /\/+$/, "")}/${relative}`,
  );
}
