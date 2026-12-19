import { open } from "@tauri-apps/plugin-dialog";

let pickingDirectory = false;

/** Only the action that opened the picker may use its result. */
export async function chooseDirectory(
  defaultPath?: string,
): Promise<string | null> {
  if (pickingDirectory) return null;
  pickingDirectory = true;
  try {
    const path = await open({ directory: true, multiple: false, defaultPath });
    return typeof path === "string" ? path : null;
  } finally {
    pickingDirectory = false;
  }
}
