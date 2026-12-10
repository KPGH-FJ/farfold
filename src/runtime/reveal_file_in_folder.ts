import { fileDelivery, type VerifiedFile } from "./file_delivery";
import { FILE_OPEN_STRINGS as S } from "./file_open_strings";

export async function revealFileInFolder(
  file: VerifiedFile,
): Promise<string | void> {
  try {
    await fileDelivery.reveal(file);
  } catch (error) {
    // The file manager reports this only after the native identity check passes.
    if (error === "无法定位文件，请重新检查") return S.revealUnavailable;
    throw error;
  }
}
